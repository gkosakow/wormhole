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

const readConfig = () => {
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

export const saveProxyPort = (port) => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify({
    ...readConfig(),
    port,
  }, null, 2)}\n`);
  PROXY_PORT = port;
};
export const readScanFolder = () => {
  return readConfig().scanFolder ?? null;
};

export const saveScanFolder = (folder) => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify({
    ...readConfig(),
    scanFolder: folder,
  }, null, 2)}\n`);
};
export const ROUTES_DIRECTORY = path.join(STATE_DIRECTORY, 'routes');
export const LOG_FILE = path.join(STATE_DIRECTORY, 'proxy.log');
export const APPS_DIRECTORY = path.join(STATE_DIRECTORY, 'apps');
export const APP_LOGS_DIRECTORY = path.join(STATE_DIRECTORY, 'logs');
export const CODE_DIRECTORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const SERVICE_BASE = '-';

const LAST_VISITED_FILE = path.join(STATE_DIRECTORY, 'last-visited');
const VERSION_LENGTH = 12;
const AUTH_CALLBACK_PARAMS = ['code', 'error'];

let knownVersion = null;

export const codeVersion = () => {
  knownVersion ??= hashCode();

  return knownVersion;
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

export const readRoutes = () => {
  fs.mkdirSync(ROUTES_DIRECTORY, { recursive: true });

  const routes = [];

  for (const name of fs.readdirSync(ROUTES_DIRECTORY)) {
    const routeFile = path.join(ROUTES_DIRECTORY, name);
    const [port, pid, base, directory] = fs.readFileSync(routeFile, 'utf8').trim().split('\t');
    const isValid = Boolean(port && pid && base);

    if (!isValid || !isAlive(Number(pid))) {
      fs.rmSync(routeFile, { force: true });
      continue;
    }

    routes.push({
      name,
      port: Number(port),
      pid: Number(pid),
      base,
      directory,
      startedAt: fs.statSync(routeFile).mtimeMs,
    });
  }

  return routes.sort((first, second) => {
    return second.startedAt - first.startedAt;
  });
};

export const isService = (route) => {
  return route.base === SERVICE_BASE;
};

export const readAppRoutes = () => {
  return readRoutes().filter((route) => {
    return !isService(route);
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

  fs.mkdirSync(APPS_DIRECTORY, { recursive: true });
  fs.writeFileSync(path.join(APPS_DIRECTORY, name), directory);
};

export const removeApp = (name) => {
  fs.rmSync(path.join(APPS_DIRECTORY, name), { force: true });
};

export const readApps = () => {
  fs.mkdirSync(APPS_DIRECTORY, { recursive: true });

  return fs.readdirSync(APPS_DIRECTORY).map((name) => {
    return {
      name,
      directory: fs.readFileSync(path.join(APPS_DIRECTORY, name), 'utf8').trim(),
    };
  }).filter((app) => {
    return fs.existsSync(app.directory);
  });
};

const statusFor = (params) => {
  const { route, isStarting } = params;

  if (route) {
    return 'running';
  }

  if (isStarting) {
    return 'starting';
  }

  return 'stopped';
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
    };
  });
};

export const writeRoute = (route) => {
  const { name, port, base, directory } = route;

  fs.mkdirSync(ROUTES_DIRECTORY, { recursive: true });
  fs.writeFileSync(path.join(ROUTES_DIRECTORY, name), [port, process.pid, base, directory].join('\t'));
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
