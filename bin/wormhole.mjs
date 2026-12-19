#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS_PATH, VERSION_HEADER, startProxy } from '../lib/proxy.mjs';
import { SPIRAL_CENTER_ROW, createBanner } from '../lib/spiral.mjs';
import { createLogReader, fitToWidth, followAppLogs, paintApp, prefixFor } from '../lib/watch.mjs';
import {
  APP_LOGS_DIRECTORY,
  CODE_DIRECTORY,
  LOG_FILE,
  PORT_FROM_ENVIRONMENT,
  PROXY_PORT,
  SERVICE_BASE,
  STATE_DIRECTORY,
  appLogFile,
  appNameFor,
  appPath,
  buildAppList,
  codeVersion,
  isAlive,
  isService,
  isValidPort,
  readApps,
  readRoutes,
  removeApp,
  removeRoute,
  saveProxyPort,
  writeApp,
  writeRoute,
} from '../lib/state.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const POLL_MS = 200;
const PROXY_WAIT_ATTEMPTS = 30;
const APP_WAIT_ATTEMPTS = 300;
const LOG_TAIL_LINES = 50;
const WATCH_BACKLOG_LINES = 10;
const APP_LOG_MAX_BYTES = 10 * 1024 * 1024;
const HOOK_START = '# >>> wormhole >>>';
const HOOK_END = '# <<< wormhole <<<';
const HOOKED_TOOLS = ['npm', 'pnpm', 'yarn'];
const HOOK_STAMP_LENGTH = 8;

const color = {
  bold: (text) => {
    return `\x1b[1m${text}\x1b[0m`;
  },
  dim: (text) => {
    return `\x1b[2m${text}\x1b[0m`;
  },
  green: (text) => {
    return `\x1b[32m${text}\x1b[0m`;
  },
  red: (text) => {
    return `\x1b[31m${text}\x1b[0m`;
  },
  yellow: (text) => {
    return `\x1b[33m${text}\x1b[0m`;
  },
  badge: (text) => {
    return `\x1b[42m\x1b[30m ${text} \x1b[0m`;
  },
};

const BANNER_GAP = 4;
const TAGLINE = 'your whole stack, folded into one';
const CONTROL_CENTER_HINT = 'run `wormhole` for the control center';
const LIVE_FPS = 30;
const IDLE_AFTER_MS = 60 * 1000;
const IDLE_FPS = 8;
const BANNER_WARMUP_FRAMES = 40;
const BANNER_INDENT = '  ';
const TRUECOLOR_TERMS = ['truecolor', '24bit'];
const LIVE_REFRESH_MS = 1000;
const ROUTE_NAME_WIDTH = 20;
const ALT_SCREEN_ON = '\x1b[?1049h';
const ALT_SCREEN_OFF = '\x1b[?1049l';
const CURSOR_HIDE = '\x1b[?25l';
const FOCUS_REPORTING_ON = '\x1b[?1004h';
const FOCUS_REPORTING_OFF = '\x1b[?1004l';
const FOCUS_IN = '\x1b[I';
const FOCUS_OUT = '\x1b[O';
const COLOR_RESET = '\x1b[0m';
const CELL_PARTS = /^(\x1b\[[0-9;]*m)?([^\x1b]*)(?:\x1b\[0m)?$/u;
const CURSOR_SHOW = '\x1b[?25h';
const CURSOR_HOME = '\x1b[H';
const CLEAR_LINE_END = '\x1b[K';
const CLEAR_SCREEN_END = '\x1b[J';
const QUIT_KEYS = ['q', 'Q', '\u0003'];
const TOGGLE_LOGS_KEYS = ['l', 'L'];
const LOG_MODE_KEYS = ['\t', '\x1b[Z'];
const UP_KEYS = ['\x1b[A', 'k'];
const DOWN_KEYS = ['\x1b[B', 'j'];
const ENTER_KEYS = ['\r', '\n'];
const RESTART_APP_KEYS = ['r'];
const OPEN_APP_KEYS = ['o'];
const RESTART_PROXY_KEYS = ['R'];
const HELP_KEYS = ['?'];
const ESCAPE_KEYS = ['\x1b'];
const MAX_NUMBERED_APPS = 9;
const FORGET_KEYS = ['x'];
const PORT_KEYS = ['p'];
const BACKSPACE_KEYS = ['\x7f', '\b'];
const MAX_PORT_DIGITS = 5;
const SERVICE_PORT_POLL_MS = 1000;
const FORGET_CONFIRM_MS = 3000;
const MESSAGE_MS = 4000;
const STOP_WAIT_ATTEMPTS = 50;
const START_TIMEOUT_MS = 60 * 1000;
const LIVE_LOG_BACKLOG_LINES = 50;
const LIVE_LOG_BUFFER_LINES = 1000;
const LIVE_LOG_PREFIX_EXTRA = 6;
const FOOTER_KEYS = ['↑↓ select', 'enter start/stop', 'r restart', 'o open', 'x forget', 'p port', 'tab logs', '? help', 'q quit'];
const FOOTER_INDENT = '  ';
const FOOTER_SEPARATOR = ' · ';
const LIVE_TOP_PADDING_ROWS = 2;
const LIVE_MIN_LOG_ROWS = 4;
const LIVE_FALLBACK_ROWS = 40;
const LIVE_FALLBACK_COLUMNS = 120;

const useColorOutput = () => {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
};

const colorModeFor = (useColor) => {
  if (!useColor) {
    return 'none';
  }

  return TRUECOLOR_TERMS.includes(process.env.COLORTERM) ? 'truecolor' : '256';
};

const bannerCaptions = (params) => {
  const { caption, useColor, hint } = params;

  const captions = {
    [SPIRAL_CENTER_ROW - 1]: useColor ? color.bold('w o r m h o l e') : 'w o r m h o l e',
    [SPIRAL_CENTER_ROW]: caption,
    [SPIRAL_CENTER_ROW + 1]: useColor ? color.dim(proxyUrl()) : proxyUrl(),
  };

  if (hint) {
    captions[SPIRAL_CENTER_ROW + 3] = useColor ? color.dim(hint) : hint;
  }

  return captions;
};

const bannerLines = (params) => {
  const {
    banner,
    time,
    delta,
    caption,
    useColor,
    hint,
  } = params;

  return banner.render({
    time,
    delta,
    captions: bannerCaptions({
      caption,
      useColor,
      hint,
    }),
    gap: BANNER_GAP,
    colorMode: colorModeFor(useColor),
  }).map((line) => {
    return `${BANNER_INDENT}${line}`;
  });
};

const printBanner = (caption) => {
  const banner = createBanner();
  let lines = [];

  for (let frame = 0; frame < BANNER_WARMUP_FRAMES; frame++) {
    lines = bannerLines({
      banner,
      time: frame / LIVE_FPS,
      delta: 1 / LIVE_FPS,
      hint: CONTROL_CENTER_HINT,
      caption,
      useColor: useColorOutput(),
    });
  }

  console.log(['', ...lines, ''].join('\n'));
};

const say = (message) => {
  console.log(`${color.dim('wormhole')} ${message}`);
};

const fail = (message) => {
  console.error(`${color.red('wormhole')} ${message}`);
  process.exit(1);
};

const sleep = (milliseconds) => {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
};

const proxyUrl = (base = '/') => {
  return `http://localhost:${PROXY_PORT}${base}`;
};

const probeProxy = () => {
  return new Promise((resolve) => {
    const request = http.get(
      {
        host: '127.0.0.1',
        port: PROXY_PORT,
        path: STATUS_PATH,
      },
      (response) => {
        response.resume();

        resolve({
          state: response.headers[VERSION_HEADER] ? 'proxy' : 'other',
          version: response.headers[VERSION_HEADER],
        });
      },
    );

    request.on('error', () => {
      resolve({ state: 'free' });
    });
  });
};

const runQuietly = (command, args) => {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    return error.stdout?.trim() ?? '';
  }
};

const findPortOwner = () => {
  const pid = runQuietly('lsof', ['-nP', `-iTCP:${PROXY_PORT}`, '-sTCP:LISTEN', '-t']).split('\n')[0];

  if (!pid) {
    return null;
  }

  const command = runQuietly('ps', ['-o', 'command=', '-p', pid]);
  const directoryLine = runQuietly('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).split('\n').find((line) => {
    return line.startsWith('n');
  });

  return {
    pid: Number(pid),
    command,
    directory: directoryLine?.slice(1),
  };
};

const waitForProxyState = async (wantedState) => {
  for (let attempt = 0; attempt < PROXY_WAIT_ATTEMPTS; attempt++) {
    const { state } = await probeProxy();

    if (state === wantedState) {
      return true;
    }

    await sleep(POLL_MS);
  }

  return false;
};

const stopProxy = async () => {
  const { state } = await probeProxy();

  if (state !== 'proxy') {
    return false;
  }

  const owner = findPortOwner();

  if (owner) {
    process.kill(owner.pid, 'SIGTERM');
  }

  await waitForProxyState('free');

  return true;
};

const moveProxy = async (port) => {
  const wasRunning = await stopProxy();

  saveProxyPort(port);

  if (wasRunning) {
    await launchProxy();
  }
};

const portLockedMessage = () => {
  return `WORMHOLE_PORT is set to ${PROXY_PORT} in this shell, and it overrides the saved port`;
};

const launchProxy = async () => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });

  const log = fs.openSync(LOG_FILE, 'a');
  const proxy = spawn(process.execPath, [SCRIPT_PATH, '__proxy'], {
    detached: true,
    stdio: ['ignore', log, log],
  });

  proxy.unref();

  if (!(await waitForProxyState('proxy'))) {
    fail(`proxy did not start, see ${LOG_FILE}`);
  }
};

const explainPortTaken = () => {
  const owner = findPortOwner();
  const lines = [`port ${PROXY_PORT} is taken by something that is not wormhole.`];

  if (owner) {
    lines.push(`  process  ${owner.pid}  ${owner.command}`);

    if (owner.directory) {
      lines.push(`  folder   ${owner.directory.replace(os.homedir(), '~')}`);
    }

    lines.push('Usually an app started without wormhole (an editor run button, or a terminal opened before install).');
    lines.push(`Stop it, then retry. To force it: kill ${owner.pid}`);
  }

  fail(lines.join('\n'));
};

const ensureProxy = async () => {
  const version = codeVersion();
  const probe = await probeProxy();

  if (probe.state === 'other') {
    explainPortTaken();
  }

  if (probe.state === 'proxy' && probe.version === version) {
    return;
  }

  if (probe.state === 'proxy') {
    await stopProxy();
    await launchProxy();
    printBanner('updated and reopened');
    return;
  }

  await launchProxy();
  printBanner(TAGLINE);
};

const findFreePort = () => {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();

      server.close(() => {
        resolve(port);
      });
    });
  });
};

const probeBase = (port) => {
  return new Promise((resolve) => {
    const request = http.get(
      {
        host: 'localhost',
        port,
        path: '/',
        headers: { accept: 'text/html' },
      },
      (response) => {
        response.resume();

        const location = response.headers.location;
        const isRedirect = response.statusCode >= 300 && response.statusCode < 400 && Boolean(location);

        if (!isRedirect) {
          resolve('/');
          return;
        }

        const base = new URL(location, 'http://localhost').pathname.replace(/\/$/, '');

        resolve(base || '/');
      },
    );

    request.on('error', () => {
      resolve(null);
    });
  });
};

const readDevScript = (directory = '.') => {
  try {
    const packageJson = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));

    return packageJson.scripts?.dev ?? '';
  } catch {
    return '';
  }
};

const runPassthrough = (fallback) => {
  const [command, ...args] = fallback;
  const child = spawn(command, args, { stdio: 'inherit' });

  process.on('SIGINT', () => {});

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
};

const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cjs'];
const OPEN_COMMANDS = {
  darwin: 'open',
  linux: 'xdg-open',
};

const appWantsBrowser = (devScript) => {
  if (/--open\b/.test(devScript)) {
    return true;
  }

  const configFile = VITE_CONFIG_FILES.find((file) => {
    return fs.existsSync(file);
  });

  if (!configFile) {
    return false;
  }

  return /\bopen\s*:\s*(true|['"`])/.test(fs.readFileSync(configFile, 'utf8'));
};

const openBrowser = (url) => {
  const opener = OPEN_COMMANDS[process.platform];

  if (!opener) {
    return;
  }

  spawn(opener, [url], {
    stdio: 'ignore',
    detached: true,
  }).unref();
};

const announceWhenReady = async (params) => {
  const { name, port, opensBrowser } = params;

  for (let attempt = 0; attempt < APP_WAIT_ATTEMPTS; attempt++) {
    const base = await probeBase(port);

    if (!base) {
      await sleep(POLL_MS);
      continue;
    }

    const sharedWith = readRoutes().find((route) => {
      return route.base === base && route.name !== name;
    });

    writeRoute({
      name,
      port,
      base,
      directory: process.cwd(),
    });

    console.log(`\n  ${color.badge('wormhole ready')}  ${color.bold(color.green(proxyUrl(appPath(base))))}`);
    console.log(color.dim(`  use this URL, not Vite's Local one. ${CONTROL_CENTER_HINT}\n`));

    if (sharedWith) {
      console.log(color.yellow(`  ${sharedWith.name} also uses ${base}. This app takes it over until it stops.\n`));
    }

    if (opensBrowser) {
      openBrowser(proxyUrl(appPath(base)));
    }

    return;
  }
};

const descendantPids = () => {
  const children = new Map();

  for (const line of runQuietly('ps', ['-A', '-o', 'pid=,ppid=']).split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);

    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }

  const descendants = [];
  const queue = [process.pid];

  while (queue.length > 0) {
    const pid = queue.shift();

    descendants.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }

  return descendants.slice(1);
};

const listeningPorts = () => {
  const output = runQuietly('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', [process.pid, ...descendantPids()].join(','), '-Fn']);
  const ports = [...output.matchAll(/^n.*:(\d+)$/gm)].map((match) => {
    return Number(match[1]);
  });

  return [...new Set(ports)].sort((first, second) => {
    return first - second;
  });
};

const announceServiceWhenListening = async (name) => {
  for (;;) {
    const [port] = listeningPorts();

    if (port) {
      writeRoute({
        name,
        port,
        base: SERVICE_BASE,
        directory: process.cwd(),
      });

      console.log(`\n  ${color.badge('wormhole')}  ${color.bold(name)} ${color.dim(`is listening on :${port}. ${CONTROL_CENTER_HINT}`)}\n`);
      return;
    }

    await sleep(SERVICE_PORT_POLL_MS);
  }
};

const runWithLog = (params) => {
  const { name, command } = params;

  fs.mkdirSync(APP_LOGS_DIRECTORY, { recursive: true, mode: 0o700 });
  fs.chmodSync(APP_LOGS_DIRECTORY, 0o700);

  const openLog = () => {
    const stream = fs.createWriteStream(appLogFile(name), { mode: 0o600 });

    stream.on('open', () => {
      fs.chmodSync(appLogFile(name), 0o600);
    });

    return stream;
  };

  let log = openLog();
  let logBytes = 0;

  const writeLog = (chunk) => {
    logBytes += chunk.length;

    if (logBytes > APP_LOG_MAX_BYTES) {
      log.end();
      log = openLog();
      logBytes = chunk.length;
    }

    log.write(chunk);
  };

  const forcedColor = process.env.NO_COLOR ? {} : { FORCE_COLOR: '1' };

  const child = spawn(command, {
    shell: true,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...forcedColor,
      BROWSER: 'none',
      PATH: `${path.resolve('node_modules/.bin')}${path.delimiter}${process.env.PATH}`,
    },
  });

  for (const [source, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    source.on('data', (chunk) => {
      target.write(chunk);
      writeLog(chunk);
    });
  }

  const forwardSignal = (signal) => {
    for (const pid of descendantPids()) {
      try {
        process.kill(pid, signal);
      } catch {
        continue;
      }
    }
  };

  process.on('SIGINT', () => {});
  process.on('SIGTERM', forwardSignal);
  process.on('SIGHUP', forwardSignal);

  child.on('close', (code) => {
    removeRoute(name);

    log.end(() => {
      process.exit(code ?? 0);
    });
  });
};

const runApp = async (fallback) => {
  const devScript = readDevScript();

  warnIfHookOutdated();

  if (!devScript) {
    if (fallback.length > 0) {
      runPassthrough(fallback);
      return;
    }

    fail('no dev script in ./package.json');
  }

  const name = appNameFor(process.cwd());
  const isVite = devScript.startsWith('vite');
  const alreadyRunning = readRoutes().find((route) => {
    return route.name === name;
  });

  if (alreadyRunning) {
    fail(`${name} is already running at ${routeUrl(alreadyRunning)} (pid ${alreadyRunning.pid}). Stop that one first.`);
  }

  writeApp({
    name,
    directory: process.cwd(),
  });

  if (!isVite) {
    runWithLog({
      name,
      command: devScript,
    });
    await announceServiceWhenListening(name);
    return;
  }

  await ensureProxy();

  const port = await findFreePort();

  runWithLog({
    name,
    command: `${devScript.replace(/--port[= ]\d+/g, '').replace(/--strictPort\b/g, '')} --port ${port} --strictPort`,
  });

  await announceWhenReady({
    name,
    port,
    opensBrowser: appWantsBrowser(devScript),
  });
};

const startAppInBackground = (directory) => {
  const child = spawn(process.execPath, [SCRIPT_PATH, 'run'], {
    cwd: directory,
    detached: true,
    stdio: 'ignore',
  });

  child.unref();

  return child.pid;
};

const stopAppProcess = (pid) => {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }
};

const waitForExit = async (pid) => {
  for (let attempt = 0; attempt < STOP_WAIT_ATTEMPTS && isAlive(pid); attempt++) {
    await sleep(POLL_MS);
  }
};

const addCommand = () => {
  const directory = path.resolve(process.argv[3] ?? '.');
  const devScript = readDevScript(directory);

  if (!devScript) {
    fail(`${directory} has no dev script in package.json`);
  }

  const name = appNameFor(directory);

  writeApp({
    name,
    directory,
  });

  say(`added ${color.bold(name)}. Start it from ${color.bold('wormhole')} with enter.`);
};

const formatUptime = (startedAt) => {
  const minutes = Math.floor((Date.now() - startedAt) / (60 * 1000));

  if (minutes < 60) {
    return `${minutes}m`;
  }

  return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
};

const routeUrl = (route) => {
  if (isService(route)) {
    return `http://localhost:${route.port}/`;
  }

  return proxyUrl(appPath(route.base));
};

const routeLines = (routes) => {
  const width = Math.max(...routes.map((route) => {
    return routeUrl(route).length;
  }));

  return routes.map((route) => {
    const details = color.dim(`:${route.port}  up ${formatUptime(route.startedAt)}${isService(route) ? '  service' : ''}`);

    return `  ${color.green(routeUrl(route).padEnd(width))}  ${route.name.padEnd(ROUTE_NAME_WIDTH)} ${details}`;
  });
};

const showStatus = async () => {
  const probe = await probeProxy();

  if (probe.state === 'free') {
    say(`proxy is not running ${color.dim('(starts with the first `pnpm dev`)')}`);
  }

  if (probe.state === 'other') {
    explainPortTaken();
  }

  if (probe.state === 'proxy') {
    const isCurrent = probe.version === codeVersion();
    const versionNote = isCurrent ? '' : color.yellow(' (outdated, restarts on next `pnpm dev` or `wormhole restart`)');

    say(`proxy running on ${proxyUrl()}${versionNote}`);
  }

  const routes = readRoutes();

  if (routes.length === 0) {
    say('no apps running');
    return;
  }

  console.log(['', ...routeLines(routes), ''].join('\n'));
};

const proxyStateLine = (probe) => {
  if (probe.state === 'free') {
    return color.dim('proxy starts with the first `pnpm dev`');
  }

  if (probe.state === 'other') {
    return color.yellow(`port ${PROXY_PORT} is taken by something that is not wormhole (see \`wormhole status\`)`);
  }

  if (probe.version !== codeVersion()) {
    return color.yellow('proxy running an older version, restarts on the next `pnpm dev`');
  }

  return color.green('proxy running');
};

const STATUS_MARKS = {
  running: color.green('●'),
  starting: color.yellow('◌'),
  stopped: color.dim('○'),
};

const HELP_LINES = [
  ['↑ ↓  or  k j', 'select an app'],
  ['1 to 9', 'jump to an app'],
  ['enter', 'start or stop the selected app'],
  ['r', 'restart the selected app'],
  ['o', 'open the selected app in the browser'],
  ['x  then  x', 'forget the selected app (it must be stopped)'],
  ['tab', 'logs for every app, or only the selected one'],
  ['l', 'show or hide logs'],
  ['R', 'restart the proxy'],
  ['p', 'change the proxy port'],
  ['?  or  esc', 'show or hide this help'],
  ['q', 'quit (apps keep running, `wormhole stop` stops them)'],
];

const footerLines = (width) => {
  const lines = [];
  let current = '';

  for (const key of FOOTER_KEYS) {
    const candidate = current ? `${current}${FOOTER_SEPARATOR}${key}` : `${FOOTER_INDENT}${key}`;

    if (current && candidate.length > width) {
      lines.push(current);
      current = `${FOOTER_INDENT}${key}`;
      continue;
    }

    current = candidate;
  }

  return [...lines, current];
};

const liveCommand = async () => {
  if (!process.stdout.isTTY) {
    printHelp();
    return;
  }

  const galaxy = createBanner();
  const liveCaptions = bannerCaptions({
    caption: TAGLINE,
    useColor: true,
  });
  let previousLines = [];
  let previousColumns = 0;
  let previousCells = null;
  let bannerTopRow = -1;
  let isDirty = true;
  let wasShowingMessage = false;
  let isFocused = true;
  let lastActivityAt = Date.now();
  let idleTicks = 0;
  const cellParts = new Map();
  const startedAt = performance.now();
  let lastFrameAt = startedAt;
  let routes = readRoutes();
  let apps = readApps();
  let probe = await probeProxy();
  let selectedIndex = 0;
  let showLogs = true;
  let showHelp = false;
  let logMode = 'all';
  let message = null;
  let pendingForget = null;
  let portInput = null;
  const starting = new Map();
  const logBuffer = [];

  const readLogs = createLogReader({
    names: [],
    backlogLines: LIVE_LOG_BACKLOG_LINES,
    onLines: (name, lines, colorIndex) => {
      isDirty = true;
      lastActivityAt = Date.now();

      for (const line of lines) {
        logBuffer.push({
          name,
          colorIndex,
          text: line,
        });
      }

      logBuffer.splice(0, Math.max(0, logBuffer.length - LIVE_LOG_BUFFER_LINES));
    },
  });

  const appList = () => {
    return buildAppList({
      apps,
      routes,
      startingNames: [...starting.keys()],
    });
  };

  const selectedApp = () => {
    const list = appList();

    selectedIndex = Math.min(selectedIndex, Math.max(0, list.length - 1));

    return list[selectedIndex];
  };

  const flash = (text) => {
    isDirty = true;
    message = {
      text,
      until: Date.now() + MESSAGE_MS,
    };
  };

  const refresh = async () => {
    routes = readRoutes();
    apps = readApps();
    probe = await probeProxy();

    for (const [name, attempt] of starting) {
      const isRunning = routes.some((route) => {
        return route.name === name;
      });
      const hasFailed = !isAlive(attempt.pid) || Date.now() - attempt.startedAt > START_TIMEOUT_MS;

      if (isRunning) {
        starting.delete(name);
        flash(`${name} is up`);
        continue;
      }

      if (hasFailed) {
        starting.delete(name);
        flash(`${name} did not start, check its logs`);
      }
    }

    isDirty = true;
  };

  const startApp = (app) => {
    starting.set(app.name, {
      pid: startAppInBackground(app.directory),
      startedAt: Date.now(),
    });
    flash(`starting ${app.name}...`);
  };

  const stopApp = async (app) => {
    flash(`stopping ${app.name}...`);
    stopAppProcess(app.route.pid);
    await waitForExit(app.route.pid);
    await refresh();
    flash(`${app.name} stopped`);
  };

  const toggleApp = async (app) => {
    if (app.status === 'running') {
      await stopApp(app);
      return;
    }

    if (app.status === 'stopped') {
      startApp(app);
    }
  };

  const restartApp = async (app) => {
    if (app.status !== 'running') {
      startApp(app);
      return;
    }

    await stopApp(app);
    startApp(app);
  };

  const openApp = (app) => {
    if (app.status !== 'running') {
      flash(`${app.name} isn't running`);
      return;
    }

    openBrowser(routeUrl(app.route));
    flash(`opened ${routeUrl(app.route)}`);
  };

  const forgetApp = (app) => {
    if (app.status !== 'stopped') {
      flash(`stop ${app.name} before forgetting it`);
      return;
    }

    const isConfirmed = pendingForget?.name === app.name && Date.now() < pendingForget.until;

    if (!isConfirmed) {
      pendingForget = {
        name: app.name,
        until: Date.now() + FORGET_CONFIRM_MS,
      };
      flash(`press x again to forget ${app.name}`);
      return;
    }

    pendingForget = null;
    removeApp(app.name);
    apps = readApps();
    flash(`forgot ${app.name}. Running pnpm dev in its folder adds it back`);
  };

  const restartProxy = async () => {
    flash('restarting the proxy...');
    await stopProxy();
    await launchProxy();
    await refresh();
    flash('proxy restarted');
  };

  const confirmPort = async () => {
    const port = Number(portInput);

    portInput = null;

    if (!isValidPort(port)) {
      flash('that is not a port number, pick one from 1 to 65535');
      return;
    }

    if (port === PROXY_PORT) {
      return;
    }

    flash(`moving the proxy to ${port}...`);
    await moveProxy(port);
    await refresh();
    flash(`proxy moved to ${proxyUrl()}. Update any OAuth allowed URLs to match`);
  };

  const handlePortKey = async (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      portInput = null;
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      await confirmPort();
      return;
    }

    if (BACKSPACE_KEYS.includes(key)) {
      portInput = portInput.slice(0, -1);
      return;
    }

    if (/^[0-9]$/.test(key) && portInput.length < MAX_PORT_DIGITS) {
      portInput += key;
    }
  };

  const appRows = (list) => {
    if (list.length === 0) {
      return [color.dim('  no apps yet. Run pnpm dev in an app or API, or wormhole add in its folder')];
    }

    const nameWidth = Math.max(...list.map((app) => {
      return app.name.length;
    }));

    return list.map((app, index) => {
      const isSelected = index === selectedIndex;
      const pointer = isSelected ? color.bold('▸') : ' ';
      const number = index < MAX_NUMBERED_APPS ? String(index + 1) : ' ';
      const painted = paintApp(app.name.padEnd(nameWidth), index);
      const name = isSelected ? color.bold(painted) : painted;
      const details = app.route
        ? `${routeUrl(app.route)}  ${color.dim(`:${app.route.port}  up ${formatUptime(app.route.startedAt)}${isService(app.route) ? '  service' : ''}`)}`
        : color.dim(app.status);

      return `  ${pointer} ${color.dim(number)} ${STATUS_MARKS[app.status]} ${name}  ${details}`;
    });
  };

  const statusLine = (hasMessage) => {
    if (portInput !== null) {
      return `  ${color.bold('new port:')} ${portInput}${color.dim('_  enter saves, esc cancels')}`;
    }

    if (hasMessage) {
      return `  ${color.yellow(message.text)}`;
    }

    return '';
  };

  const logTitle = (app) => {
    if (!showLogs) {
      return color.dim('  logs hidden, press l to show');
    }

    if (logMode === 'selected' && app) {
      return `  ${color.dim('logs:')} ${color.bold(app.name)} ${color.dim('(tab for every app)')}`;
    }

    return `  ${color.dim('logs:')} ${color.bold('every app')} ${color.dim('(tab for the selected app)')}`;
  };

  const logLines = (params) => {
    const {
      rowCount,
      app,
      columns,
      list,
    } = params;

    if (rowCount <= 0 || !showLogs) {
      return [];
    }

    const visible = logBuffer.filter((entry) => {
      return logMode === 'all' || entry.name === app?.name;
    }).slice(-rowCount);

    const width = Math.max(0, ...visible.map((entry) => {
      return entry.name.length;
    }));
    const textWidth = Math.max(0, columns - width - LIVE_LOG_PREFIX_EXTRA);

    return visible.map((entry) => {
      const listIndex = list.findIndex((listed) => {
        return listed.name === entry.name;
      });
      const prefix = prefixFor({
        name: entry.name,
        colorIndex: listIndex === -1 ? entry.colorIndex : listIndex,
        width,
      });

      return `  ${prefix} ${fitToWidth(entry.text, textWidth)}`;
    });
  };

  const helpRows = () => {
    return HELP_LINES.map(([keys, action]) => {
      return `  ${color.bold(keys.padEnd(14))} ${action}`;
    });
  };

  const nextBannerCells = () => {
    const now = performance.now();
    const frameDelta = (now - lastFrameAt) / 1000;

    lastFrameAt = now;

    return galaxy.renderCells({
      time: (now - startedAt) / 1000,
      delta: frameDelta,
      captions: liveCaptions,
      gap: BANNER_GAP,
      colorMode: colorModeFor(true),
    });
  };

  const draw = () => {
    isDirty = false;

    const list = appList();
    const app = selectedApp();
    const columns = process.stdout.columns ?? LIVE_FALLBACK_COLUMNS;
    const hasMessage = message && Date.now() < message.until;
    const cells = nextBannerCells();

    wasShowingMessage = Boolean(hasMessage);
    previousCells = cells;

    const rows = process.stdout.rows ?? LIVE_FALLBACK_ROWS;
    const banner = [
      ...Array(LIVE_TOP_PADDING_ROWS).fill(''),
      ...cells.map((row) => {
        return `${BANNER_INDENT}${row.join('')}`;
      }),
    ];
    const compactHeader = ['', `  ${color.bold('w o r m h o l e')}  ${color.dim(`${TAGLINE}  ·  ${proxyUrl()}`)}`];
    const details = [
      '',
      `  ${proxyStateLine(probe)}`,
      '',
      ...appRows(list),
      '',
      statusLine(hasMessage),
      showHelp ? `  ${color.bold('keys')}` : logTitle(app),
      '',
    ];
    const footer = footerLines(columns - 1).map((line) => {
      return color.dim(line);
    });
    const fitsBanner = rows - banner.length - details.length - footer.length >= LIVE_MIN_LOG_ROWS;
    const top = [...(fitsBanner ? banner : compactHeader), ...details];

    bannerTopRow = fitsBanner ? LIVE_TOP_PADDING_ROWS + 1 : -1;
    const bodyRows = rows - top.length - footer.length;
    const body = showHelp
      ? helpRows().slice(0, Math.max(0, bodyRows))
      : logLines({
        rowCount: bodyRows,
        app,
        columns,
        list,
      });
    const padding = Array(Math.max(0, bodyRows - body.length)).fill('');
    const lines = [...top, ...body, ...padding, ...footer].slice(-rows).map((line) => {
      return fitToWidth(line, columns - 1);
    });

    const isNewLayout = lines.length !== previousLines.length || columns !== previousColumns;

    if (isNewLayout) {
      process.stdout.write(`${CURSOR_HOME}${lines.join(`${CLEAR_LINE_END}\n`)}${CLEAR_LINE_END}${CLEAR_SCREEN_END}`);
    } else {
      const changed = lines.map((line, index) => {
        return line === previousLines[index] ? '' : `\x1b[${index + 1};1H${line}${CLEAR_LINE_END}`;
      });

      process.stdout.write(changed.join(''));
    }

    previousLines = lines;
    previousColumns = columns;
  };

  const patchBanner = () => {
    const cells = nextBannerCells();
    const lastColumn = (process.stdout.columns ?? LIVE_FALLBACK_COLUMNS) - 1 - BANNER_INDENT.length;
    let patch = '';
    let currentColor = null;

    cells.forEach((row, rowIndex) => {
      let isInRun = false;

      row.forEach((cell, column) => {
        const isSame = cell === previousCells[rowIndex][column];

        if (isSame || column >= lastColumn || cell === '') {
          isInRun = false;
          return;
        }

        if (!isInRun) {
          patch += `\x1b[${bannerTopRow + rowIndex};${BANNER_INDENT.length + column + 1}H`;
        }

        if (!cellParts.has(cell)) {
          const [, prefix = '', text] = cell.match(CELL_PARTS) ?? [];

          cellParts.set(cell, {
            prefix,
            text: text ?? cell,
          });
        }

        const parts = cellParts.get(cell);
        const isVisible = parts.text.trim() !== '';

        if (isVisible && parts.prefix !== currentColor) {
          patch += parts.prefix || COLOR_RESET;
          currentColor = parts.prefix;
        }

        patch += parts.text;
        isInRun = true;
      });
    });

    previousCells = cells;

    if (patch) {
      process.stdout.write(`${patch}${COLOR_RESET}`);
    }
  };

  const tick = () => {
    if (!isFocused) {
      return;
    }

    const isShowingMessage = Boolean(message && Date.now() < message.until);
    const needsFullDraw = isDirty || isShowingMessage !== wasShowingMessage;

    if (needsFullDraw) {
      draw();
      return;
    }

    const isIdle = Date.now() - lastActivityAt > IDLE_AFTER_MS;

    idleTicks = (idleTicks + 1) % Math.round(LIVE_FPS / IDLE_FPS);

    if (isIdle && idleTicks !== 0) {
      return;
    }

    if (bannerTopRow > 0) {
      patchBanner();
    }
  };

  const quit = () => {
    process.exit(0);
  };

  const moveSelection = (step) => {
    const count = appList().length;

    if (count === 0) {
      return;
    }

    selectedIndex = (selectedIndex + step + count) % count;
  };

  const handleKey = async (key) => {
    const app = selectedApp();

    if (portInput !== null) {
      await handlePortKey(key);
      return;
    }

    if (PORT_KEYS.includes(key)) {
      if (PORT_FROM_ENVIRONMENT) {
        flash(portLockedMessage());
        return;
      }

      portInput = '';
      return;
    }

    if (QUIT_KEYS.includes(key)) {
      quit();
      return;
    }

    if (HELP_KEYS.includes(key)) {
      showHelp = !showHelp;
      return;
    }

    if (ESCAPE_KEYS.includes(key)) {
      showHelp = false;
      return;
    }

    if (TOGGLE_LOGS_KEYS.includes(key)) {
      showLogs = !showLogs;
      return;
    }

    if (LOG_MODE_KEYS.includes(key)) {
      logMode = logMode === 'all' ? 'selected' : 'all';
      showLogs = true;
      return;
    }

    if (UP_KEYS.includes(key)) {
      moveSelection(-1);
      return;
    }

    if (DOWN_KEYS.includes(key)) {
      moveSelection(1);
      return;
    }

    if (/^[1-9]$/.test(key)) {
      selectedIndex = Math.min(Number(key) - 1, Math.max(0, appList().length - 1));
      return;
    }

    if (RESTART_PROXY_KEYS.includes(key)) {
      await restartProxy();
      return;
    }

    if (!app) {
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      await toggleApp(app);
      return;
    }

    if (RESTART_APP_KEYS.includes(key)) {
      await restartApp(app);
      return;
    }

    if (OPEN_APP_KEYS.includes(key)) {
      openApp(app);
      return;
    }

    if (FORGET_KEYS.includes(key)) {
      forgetApp(app);
    }
  };

  process.on('exit', () => {
    process.stdout.write(`${FOCUS_REPORTING_OFF}${CURSOR_SHOW}${ALT_SCREEN_OFF}`);
  });
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('SIGHUP', quit);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (data) => {
      const input = data.toString();

      if (input.includes(FOCUS_OUT)) {
        isFocused = false;
      }

      if (input.includes(FOCUS_IN)) {
        isFocused = true;
        isDirty = true;
        lastActivityAt = Date.now();
      }

      const keys = input.replaceAll(FOCUS_IN, '').replaceAll(FOCUS_OUT, '');

      if (!keys) {
        return;
      }

      lastActivityAt = Date.now();

      handleKey(keys).then(() => {
        isDirty = true;
      });
    });
  }

  readLogs();
  process.stdout.write(`${ALT_SCREEN_ON}${CURSOR_HIDE}${FOCUS_REPORTING_ON}`);
  draw();

  process.stdout.on('resize', () => {
    isDirty = true;
  });
  setInterval(tick, 1000 / LIVE_FPS);

  setInterval(refresh, LIVE_REFRESH_MS);
  setInterval(readLogs, POLL_MS);
};

const stopCommand = async () => {
  const routes = readRoutes();

  for (const route of routes) {
    stopAppProcess(route.pid);
  }

  for (const route of routes) {
    await waitForExit(route.pid);
  }

  const stopped = await stopProxy();
  const appWord = routes.length === 1 ? 'app' : 'apps';
  const appNote = routes.length > 0 ? `stopped ${routes.length} ${appWord}, ` : '';

  say(`${appNote}${stopped ? 'proxy stopped' : 'proxy was not running'}`);
};

const restartCommand = async () => {
  await stopProxy();
  await launchProxy();
  printBanner('reopened');
};

const logsCommand = () => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.appendFileSync(LOG_FILE, '');

  spawn('tail', ['-n', String(LOG_TAIL_LINES), '-f', LOG_FILE], { stdio: 'inherit' });
};

const watchCommand = () => {
  followAppLogs({
    names: process.argv.slice(3),
    backlogLines: WATCH_BACKLOG_LINES,
    pollMs: POLL_MS,
  });
};

const hookBody = (stamp) => {
  const toolFunctions = HOOKED_TOOLS.map((tool) => {
    return `${tool}() {\n  _wormhole_dev ${tool} "$@"\n}`;
  });

  return [
    HOOK_START,
    'wormhole() {',
    `  node "${SCRIPT_PATH}" "$@"`,
    '}',
    '',
    '_wormhole_dev() {',
    '  local tool=$1',
    '  shift',
    '',
    '  if [[ "${WORMHOLE:-1}" != "0" && ( "$*" == "run dev" || ( "$tool" != "npm" && "$*" == "dev" ) ) ]]; then',
    `    WORMHOLE_HOOK=${stamp} wormhole run "$tool" "$@"`,
    '    return',
    '  fi',
    '',
    '  command "$tool" "$@"',
    '}',
    '',
    ...toolFunctions.join('\n\n').split('\n'),
    HOOK_END,
  ].join('\n');
};

const hookStamp = () => {
  return crypto.createHash('sha256').update(hookBody('')).digest('hex').slice(0, HOOK_STAMP_LENGTH);
};

const shellHook = () => {
  return hookBody(hookStamp());
};

const warnIfHookOutdated = () => {
  const loadedStamp = process.env.WORMHOLE_HOOK;

  if (!loadedStamp || loadedStamp === hookStamp()) {
    return;
  }

  const rcFile = shellRcFile().replace(os.homedir(), '~');

  console.log(color.yellow(`\n  This terminal has an outdated wormhole hook. Run \`exec ${shellName()}\` or open a new tab.\n`));
};

const shellName = () => {
  return path.basename(process.env.SHELL ?? 'zsh');
};

const shellRcFile = () => {
  const shell = path.basename(process.env.SHELL ?? 'zsh');

  if (shell === 'bash') {
    return path.join(os.homedir(), '.bashrc');
  }

  return path.join(os.homedir(), '.zshrc');
};

const removeHookBlock = (text) => {
  const start = text.indexOf(HOOK_START);
  const end = text.indexOf(HOOK_END);

  if (start === -1 || end === -1) {
    return text;
  }

  return `${text.slice(0, start).trimEnd()}\n${text.slice(end + HOOK_END.length).replace(/^\n/, '')}`;
};

const installCommand = () => {
  const rcFile = shellRcFile();
  const current = fs.existsSync(rcFile) ? fs.readFileSync(rcFile, 'utf8') : '';
  const updated = `${removeHookBlock(current).trimEnd()}\n\n${shellHook()}\n`;

  fs.writeFileSync(rcFile, updated);

  say(`installed into ${rcFile.replace(os.homedir(), '~')}`);
  say(`run ${color.bold(`exec ${shellName()}`)} (or open a new terminal), then ${color.bold('pnpm dev')} in any Vite app`);
};

const portCommand = async () => {
  const value = process.argv[3];

  if (!value) {
    console.log(PROXY_PORT);
    return;
  }

  if (!isValidPort(value)) {
    fail(`${value} is not a port number. Pick one from 1 to 65535.`);
  }

  if (PORT_FROM_ENVIRONMENT) {
    fail(`${portLockedMessage()}. Unset it first.`);
  }

  await moveProxy(Number(value));
  say(`proxy port is now ${PROXY_PORT}. Open terminals pick it up on their next pnpm dev. Update any OAuth allowed URLs to ${proxyUrl()}`);
};

const forgetCommand = () => {
  const name = process.argv[3];

  if (!name) {
    fail('usage: wormhole forget <app>');
  }

  const isKnown = readApps().some((app) => {
    return app.name === name;
  });

  if (!isKnown) {
    fail(`no app named ${name}. See the list in wormhole.`);
  }

  removeApp(name);
  say(`forgot ${color.bold(name)}`);
};

const readRepository = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(CODE_DIRECTORY, 'package.json'), 'utf8')).repository;
  } catch {
    return null;
  }
};

const updateFromNpm = () => {
  const repository = readRepository();

  if (!repository) {
    fail('this copy has no repository to update from. Reinstall wormhole.');
  }

  try {
    execFileSync('npm', ['install', '--global', repository], { stdio: 'inherit' });
  } catch {
    fail(`npm install --global ${repository} failed. Run it yourself to see why.`);
  }

  execFileSync('wormhole', ['install'], { stdio: 'inherit' });
};

const updateFromGit = () => {
  const folder = CODE_DIRECTORY.replace(os.homedir(), '~');
  const localChanges = runQuietly('git', ['-C', CODE_DIRECTORY, 'status', '--porcelain']);

  if (localChanges) {
    fail(`${folder} has local changes, so it can't be updated safely. Commit or discard them, then run wormhole update again.`);
  }

  try {
    execFileSync('git', ['-C', CODE_DIRECTORY, 'pull', '--ff-only', '--no-rebase'], { stdio: 'inherit' });
  } catch {
    fail(`git pull failed in ${folder}. Fix it there, then run wormhole update again.`);
  }

  execFileSync(process.execPath, [SCRIPT_PATH, 'install'], { stdio: 'inherit' });
};

const updateCommand = () => {
  const isGitCheckout = fs.existsSync(path.join(CODE_DIRECTORY, '.git'));

  if (isGitCheckout) {
    updateFromGit();
    return;
  }

  updateFromNpm();
};

const uninstallCommand = async () => {
  const rcFile = shellRcFile();

  if (fs.existsSync(rcFile)) {
    fs.writeFileSync(rcFile, removeHookBlock(fs.readFileSync(rcFile, 'utf8')));
  }

  await stopProxy();

  say(`removed from ${rcFile.replace(os.homedir(), '~')} and stopped the proxy. Open a new terminal to finish.`);
};

const LINK_DIRECTORY = path.join(os.homedir(), '.local', 'bin');
const LINK_PATH = path.join(LINK_DIRECTORY, 'wormhole');
const HELP_FLAGS = ['-h', '--help'];
const VERSION_FLAGS = ['-v', '--version'];
const USAGE_COLUMN = 24;

const readVersion = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(CODE_DIRECTORY, 'package.json'), 'utf8')).version;
  } catch {
    return 'unknown';
  }
};

const isOurLink = () => {
  try {
    return fs.lstatSync(LINK_PATH).isSymbolicLink() && fs.realpathSync(LINK_PATH) === SCRIPT_PATH;
  } catch {
    return false;
  }
};

const linkIntoPath = () => {
  fs.mkdirSync(LINK_DIRECTORY, { recursive: true });

  if (fs.existsSync(LINK_PATH) && !isOurLink()) {
    say(color.yellow(`${LINK_PATH.replace(os.homedir(), '~')} already exists and isn't wormhole, so it was left alone`));
    return;
  }

  fs.rmSync(LINK_PATH, { force: true });
  fs.symlinkSync(SCRIPT_PATH, LINK_PATH);

  const isOnPath = (process.env.PATH ?? '').split(path.delimiter).includes(LINK_DIRECTORY);

  if (!isOnPath) {
    say(color.yellow(`add ${LINK_DIRECTORY.replace(os.homedir(), '~')} to PATH so scripts and other shells can run wormhole`));
  }
};

const unlinkFromPath = () => {
  if (isOurLink()) {
    fs.rmSync(LINK_PATH, { force: true });
  }
};

const COMMANDS = [
  {
    name: '',
    usage: '',
    summary: 'Open the control center: start, stop and open apps, read their logs',
    details: 'Press ? inside for every key. Needs an interactive terminal.',
    run: liveCommand,
  },
  {
    name: 'add',
    usage: 'add [folder]',
    summary: 'Register an app or service so the control center can start it',
    details: 'The folder defaults to the current one. It needs a dev script in package.json. Vite apps get a path on the proxy, anything else runs as a service on its own port. Running pnpm dev in the folder registers it too.',
    run: addCommand,
  },
  {
    name: 'forget',
    usage: 'forget <app>',
    summary: 'Unregister an app',
    details: 'Removes the app from the control center list. Its folder is left alone.',
    run: forgetCommand,
  },
  {
    name: 'port',
    usage: 'port [number]',
    summary: 'Show or change the proxy port',
    details: 'Saves the port in ~/.wormhole/config.json and moves a running proxy to it. Running apps keep their routes. WORMHOLE_PORT overrides the saved port.',
    run: portCommand,
  },
  {
    name: 'status',
    usage: 'status',
    summary: 'List running apps and their URLs',
    details: 'Also shows whether the proxy is running and up to date.',
    run: showStatus,
  },
  {
    name: 'stop',
    usage: 'stop',
    summary: 'Stop every app and the proxy',
    details: 'Apps started in terminal tabs stop too.',
    run: stopCommand,
  },
  {
    name: 'restart',
    usage: 'restart',
    summary: 'Restart the proxy',
    details: 'Running apps keep their routes.',
    run: restartCommand,
  },
  {
    name: 'watch',
    usage: 'watch [app...]',
    summary: 'Follow app output in this terminal',
    details: 'Shows every app by default, or only the apps named. Each line is labeled with its app.',
    run: watchCommand,
  },
  {
    name: 'logs',
    usage: 'logs',
    summary: "Follow the proxy's own log",
    details: `The log lives at ${LOG_FILE.replace(os.homedir(), '~')}.`,
    run: logsCommand,
  },
  {
    name: 'update',
    usage: 'update',
    summary: 'Pull the latest version and refresh the shell hook',
    details: 'Runs git pull for a cloned copy, or reinstalls from GitHub for an npm-installed one. Run exec zsh afterwards in open terminals.',
    run: updateCommand,
  },
  {
    name: 'install',
    usage: 'install',
    summary: 'Add the shell hook and put wormhole on PATH',
    details: `Writes a marked block into your shell rc file and links ${LINK_PATH.replace(os.homedir(), '~')}. Safe to run again.`,
    run: () => {
      installCommand();
      linkIntoPath();
    },
  },
  {
    name: 'uninstall',
    usage: 'uninstall',
    summary: 'Remove the shell hook and stop the proxy',
    details: 'Also removes the PATH link. Registered apps and logs stay in ~/.wormhole.',
    run: async () => {
      unlinkFromPath();
      await uninstallCommand();
    },
  },
  {
    name: 'help',
    usage: 'help [command]',
    summary: 'Show help for wormhole or one command',
    details: 'Same as wormhole --help or wormhole <command> --help.',
    run: () => {
      printHelp(process.argv[3]);
    },
  },
];

const HIDDEN_COMMANDS = {
  run: () => {
    return runApp(process.argv.slice(3));
  },
  __proxy: () => {
    startProxy(codeVersion());
  },
};

const helpRow = (left, right) => {
  return `  ${color.bold(left.padEnd(USAGE_COLUMN))}${right}`;
};

const generalHelp = () => {
  const commandRows = COMMANDS.map((entry) => {
    return helpRow(entry.usage || '(no command)', entry.summary);
  });

  return [
    '',
    `${color.bold('wormhole')} ${color.dim(readVersion())}`,
    'Run every Vite app on one port, each at its own path.',
    '',
    color.bold('Usage'),
    '  wormhole [command] [options]',
    '',
    color.bold('Commands'),
    ...commandRows,
    '',
    color.bold('Options'),
    helpRow('-h, --help', 'Show help. Works after a command too: wormhole add --help'),
    helpRow('-v, --version', 'Show the version'),
    '',
    color.bold('In an app folder'),
    helpRow('pnpm dev', 'Start the app through wormhole (npm run dev and yarn dev too)'),
    helpRow('WORMHOLE=0 pnpm dev', 'Start it without wormhole'),
    '',
    color.bold('Environment'),
    helpRow('WORMHOLE_PORT', `Proxy port for this shell, over the saved one (now ${PROXY_PORT})`),
    helpRow('WORMHOLE_HOME', `Apps, routes and logs (default ~/.wormhole)`),
    '',
  ].join('\n');
};

const commandHelp = (entry) => {
  return [
    '',
    color.bold('Usage'),
    `  wormhole ${entry.usage}`.trimEnd(),
    '',
    entry.summary,
    color.dim(entry.details),
    '',
  ].join('\n');
};

const findCommand = (name) => {
  return COMMANDS.find((entry) => {
    return entry.name === name;
  });
};

const failUnknown = (name) => {
  console.error(`${color.red('wormhole')} unknown command '${name}'. Run ${color.bold('wormhole --help')} to see every command.`);
  process.exit(1);
};

const printHelp = (name) => {
  if (!name) {
    console.log(generalHelp());
    return;
  }

  const entry = findCommand(name);

  if (!entry) {
    failUnknown(name);
  }

  console.log(commandHelp(entry));
};

const [commandName = '', ...commandArgs] = process.argv.slice(2);

if (HELP_FLAGS.includes(commandName)) {
  printHelp();
  process.exit(0);
}

if (VERSION_FLAGS.includes(commandName)) {
  console.log(readVersion());
  process.exit(0);
}

if (HIDDEN_COMMANDS[commandName]) {
  HIDDEN_COMMANDS[commandName]();
} else {
  const entry = findCommand(commandName);

  if (!entry) {
    failUnknown(commandName);
  }

  const wantsHelp = commandArgs.some((argument) => {
    return HELP_FLAGS.includes(argument);
  });

  if (wantsHelp) {
    console.log(commandHelp(entry));
    process.exit(0);
  }

  entry.run();
}
