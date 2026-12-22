import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATE_DIRECTORY = process.env.WORMHOLE_HOME ?? path.join(os.homedir(), '.wormhole');
export const CONFIG_FILE = path.join(STATE_DIRECTORY, 'config.json');
export const DEFAULT_PORT = 3000;
export const PORT_FROM_ENVIRONMENT = Boolean(process.env.WORMHOLE_PORT);

const MIN_PORT = 1;
const MAX_PORT = 65535;

export const readConfig = () => {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
};

export const isValidPort = (value) => {
  const port = Number(value);

  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT;
};

export let PROXY_PORT = Number(process.env.WORMHOLE_PORT ?? readConfig().port ?? DEFAULT_PORT);

export const writeConfig = (changes) => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify({
    ...readConfig(),
    ...changes,
  }, null, 2)}\n`);
};

export const saveProxyPort = (port) => {
  writeConfig({ port });
  PROXY_PORT = port;
};

export const readScanFolder = () => {
  return readConfig().scanFolder ?? null;
};

export const saveScanFolder = (folder) => {
  writeConfig({ scanFolder: folder });
};

export const ROUTES_DIRECTORY = path.join(STATE_DIRECTORY, 'routes');
export const LOG_FILE = path.join(STATE_DIRECTORY, 'proxy.log');
export const APPS_DIRECTORY = path.join(STATE_DIRECTORY, 'apps');
export const APP_LOGS_DIRECTORY = path.join(STATE_DIRECTORY, 'logs');
export const CRASHES_DIRECTORY = path.join(STATE_DIRECTORY, 'crashes');
export const CODE_DIRECTORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const SERVICE_BASE = '-';
export const PENDING_BASE = '?';

const LAST_VISITED_FILE = path.join(STATE_DIRECTORY, 'last-visited');
const VERSION_LENGTH = 12;
const AUTH_CALLBACK_PARAMS = ['code', 'error'];

let knownVersion = null;

export const codeVersion = () => {
  knownVersion ??= hashCode();

  return knownVersion;
};

export const codeStamp = () => {
  let newest = 0;

  for (const folder of ['bin', 'lib']) {
    const directory = path.join(CODE_DIRECTORY, folder);

    for (const file of fs.readdirSync(directory)) {
      newest = Math.max(newest, fs.statSync(path.join(directory, file)).mtimeMs);
    }
  }

  return newest;
};

const hashCode = () => {
  const hash = crypto.createHash('sha256');

  for (const folder of ['bin', 'lib']) {
    const directory = path.join(CODE_DIRECTORY, folder);

    for (const file of fs.readdirSync(directory).sort()) {
      hash.update(fs.readFileSync(path.join(directory, file)));
    }
  }

  return hash.digest('hex').slice(0, VERSION_LENGTH);
};

export const isAlive = (pid) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

const ownedPids = new Map();

const isWormholeProcess = (pid) => {
  if (!ownedPids.has(pid)) {
    let command = '';

    try {
      command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    } catch {
      command = '';
    }

    ownedPids.set(pid, command.includes('wormhole'));
  }

  return ownedPids.get(pid);
};

const isRouteOwnerAlive = (pid) => {
  if (!isAlive(pid)) {
    ownedPids.delete(pid);
    return false;
  }

  return isWormholeProcess(pid);
};

const folderStamp = (directory) => {
  fs.mkdirSync(directory, { recursive: true });

  return fs.statSync(directory).mtimeMs;
};

const readRouteFiles = () => {
  const entries = [];

  for (const name of fs.readdirSync(ROUTES_DIRECTORY)) {
    if (name.startsWith('.')) {
      continue;
    }

    const routeFile = path.join(ROUTES_DIRECTORY, name);
    let contents;
    let startedAt;

    try {
      contents = fs.readFileSync(routeFile, 'utf8');
      startedAt = fs.statSync(routeFile).mtimeMs;
    } catch {
      continue;
    }

    const [port, pid, base, directory] = contents.trim().split('\t');

    entries.push({
      routeFile,
      isValid: Boolean(port && pid && base),
      route: {
        name,
        port: Number(port),
        pid: Number(pid),
        base,
        directory,
        startedAt,
      },
    });
  }

  return entries.sort((first, second) => {
    return second.route.startedAt - first.route.startedAt;
  });
};

let routeFiles = {
  stamp: null,
  entries: [],
};

export const readRoutes = () => {
  const stamp = folderStamp(ROUTES_DIRECTORY);

  if (stamp !== routeFiles.stamp) {
    routeFiles = {
      stamp,
      entries: readRouteFiles(),
    };
  }

  const routes = [];

  for (const { routeFile, isValid, route } of routeFiles.entries) {
    if (!isValid || !isRouteOwnerAlive(route.pid)) {
      fs.rmSync(routeFile, { force: true });
      continue;
    }

    routes.push(route);
  }

  return routes;
};

export const isService = (route) => {
  return route.base === SERVICE_BASE;
};

export const isPending = (route) => {
  return route.base === PENDING_BASE;
};

export const readAppRoutes = () => {
  return readRoutes().filter((route) => {
    return !isService(route) && !isPending(route);
  });
};

export const appPath = (base) => {
  return base === '/' ? '/' : `${base}/`;
};

export const appNameFor = (directory) => {
  return path.basename(directory).replace(/[^\w.-]/g, '-');
};

export const writeApp = (app) => {
  const { name, directory } = app;

  const temporary = path.join(APPS_DIRECTORY, `.${name}.${process.pid}`);

  fs.mkdirSync(APPS_DIRECTORY, { recursive: true });
  fs.writeFileSync(temporary, directory);
  fs.renameSync(temporary, path.join(APPS_DIRECTORY, name));
};

export const removeApp = (name) => {
  fs.rmSync(path.join(APPS_DIRECTORY, name), { force: true });

  const groups = Object.entries(readConfig().groups ?? {}).map(([groupName, members]) => {
    return [groupName, members.filter((member) => {
      return member !== name;
    })];
  }).filter(([, members]) => {
    return members.length > 0;
  });

  writeConfig({ groups: Object.fromEntries(groups) });
};

export const uniqueAppName = (params) => {
  const { directory, apps } = params;

  const owner = apps.find((app) => {
    return app.directory === directory;
  });

  if (owner) {
    return owner.name;
  }

  const isTaken = (name) => {
    return apps.some((app) => {
      return app.name === name;
    });
  };
  const name = appNameFor(directory);

  if (!isTaken(name)) {
    return name;
  }

  const prefixed = `${appNameFor(path.dirname(directory))}-${name}`;
  let candidate = prefixed;

  for (let suffix = 2; isTaken(candidate); suffix++) {
    candidate = `${prefixed}-${suffix}`;
  }

  return candidate;
};

let appFiles = {
  stamp: null,
  apps: [],
};

export const readApps = () => {
  const stamp = folderStamp(APPS_DIRECTORY);

  if (stamp !== appFiles.stamp) {
    appFiles = {
      stamp,
      apps: fs.readdirSync(APPS_DIRECTORY).filter((name) => {
        return !name.startsWith('.');
      }).map((name) => {
        return {
          name,
          directory: fs.readFileSync(path.join(APPS_DIRECTORY, name), 'utf8').trim(),
        };
      }),
    };
  }

  return appFiles.apps.filter((app) => {
    return fs.existsSync(app.directory);
  });
};

const statusFor = (params) => {
  const { route, isStarting } = params;

  if (route) {
    return isPending(route) ? 'starting' : 'running';
  }

  if (isStarting) {
    return 'starting';
  }

  return 'stopped';
};

export const writeCrash = (params) => {
  const { name, line } = params;

  fs.mkdirSync(CRASHES_DIRECTORY, { recursive: true });
  fs.writeFileSync(path.join(CRASHES_DIRECTORY, name), line);
};

export const clearCrash = (name) => {
  fs.rmSync(path.join(CRASHES_DIRECTORY, name), { force: true });
};

export const readCrash = (name) => {
  try {
    return fs.readFileSync(path.join(CRASHES_DIRECTORY, name), 'utf8');
  } catch {
    return null;
  }
};

export const buildAppList = (params) => {
  const { apps, routes, startingNames } = params;

  const names = [...new Set([
    ...apps.map((app) => {
      return app.name;
    }),
    ...routes.map((route) => {
      return route.name;
    }),
  ])].sort();

  return names.map((name) => {
    const app = apps.find((candidate) => {
      return candidate.name === name;
    });
    const route = routes.find((candidate) => {
      return candidate.name === name;
    });

    return {
      name,
      directory: app?.directory ?? route.directory,
      route,
      status: statusFor({
        route,
        isStarting: startingNames.includes(name),
      }),
      crash: route ? null : readCrash(name),
    };
  });
};

const writeTemporaryRoute = (route) => {
  const { name, port, base, directory } = route;

  const fields = [String(port), base, directory ?? ''];
  const isUnsafe = name !== appNameFor(name) || name.startsWith('.') || fields.some((field) => {
    return /[\t\n\r]/.test(field);
  });

  if (isUnsafe) {
    throw new Error(`refusing to write a route for ${JSON.stringify(name)}`);
  }

  fs.mkdirSync(ROUTES_DIRECTORY, { recursive: true });

  const temporary = path.join(ROUTES_DIRECTORY, `.${name}.${process.pid}`);

  fs.writeFileSync(temporary, [port, process.pid, base, directory].join('\t'));

  return temporary;
};

export const writeRoute = (route) => {
  fs.renameSync(writeTemporaryRoute(route), path.join(ROUTES_DIRECTORY, route.name));
};

export const claimRoute = (route) => {
  const temporary = writeTemporaryRoute(route);

  try {
    fs.linkSync(temporary, path.join(ROUTES_DIRECTORY, route.name));

    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
};

export const appLogFile = (name) => {
  return path.join(APP_LOGS_DIRECTORY, `${name}.log`);
};

export const removeRoute = (name) => {
  const routeFile = path.join(ROUTES_DIRECTORY, name);
  let ownerPid;

  try {
    ownerPid = Number(fs.readFileSync(routeFile, 'utf8').split('\t')[1]);
  } catch {
    return;
  }

  if (ownerPid === process.pid) {
    fs.rmSync(routeFile, { force: true });
  }
};

export const readLastVisited = () => {
  try {
    return fs.readFileSync(LAST_VISITED_FILE, 'utf8').trim();
  } catch {
    return null;
  }
};

export const writeLastVisited = (name) => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.writeFileSync(LAST_VISITED_FILE, name);
};

export const pickRoute = (params) => {
  const { url, routes, lastVisitedName } = params;

  const { pathname, searchParams } = new URL(url, 'http://localhost');

  const byLongestBase = [...routes].sort((first, second) => {
    return second.base.length - first.base.length;
  });

  const match = byLongestBase.find((route) => {
    const isRoot = route.base === '/';
    const isUnderBase = pathname === route.base || pathname.startsWith(`${route.base}/`);

    return !isRoot && isUnderBase;
  });

  if (match) {
    return match;
  }

  const rootApp = routes.find((route) => {
    return route.base === '/';
  });

  const lastVisitedApp = routes.find((route) => {
    return route.name === lastVisitedName;
  });

  const isAuthCallback = pathname === '/' && AUTH_CALLBACK_PARAMS.some((param) => {
    return searchParams.has(param);
  });

  if (isAuthCallback) {
    return lastVisitedApp ?? rootApp ?? routes[0];
  }

  return rootApp ?? lastVisitedApp ?? routes[0];
};
