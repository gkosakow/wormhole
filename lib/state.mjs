import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROXY_PORT = Number(process.env.DEVPROXY_PORT ?? 3000);
export const STATE_DIRECTORY = process.env.DEVPROXY_HOME ?? path.join(os.homedir(), '.devproxy');
export const ROUTES_DIRECTORY = path.join(STATE_DIRECTORY, 'routes');
export const LOG_FILE = path.join(STATE_DIRECTORY, 'proxy.log');
export const APP_LOGS_DIRECTORY = path.join(STATE_DIRECTORY, 'logs');
export const CODE_DIRECTORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const LAST_VISITED_FILE = path.join(STATE_DIRECTORY, 'last-visited');
const VERSION_LENGTH = 12;
const AUTH_CALLBACK_PARAMS = ['code', 'error'];

export const codeVersion = () => {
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

export const writeRoute = (route) => {
  const { name, port, base, directory } = route;

  fs.mkdirSync(ROUTES_DIRECTORY, { recursive: true });
  fs.writeFileSync(path.join(ROUTES_DIRECTORY, name), [port, process.pid, base, directory].join('\t'));
};

export const appLogFile = (name) => {
  return path.join(APP_LOGS_DIRECTORY, `${name}.log`);
};

export const removeRoute = (name) => {
  fs.rmSync(path.join(ROUTES_DIRECTORY, name), { force: true });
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
