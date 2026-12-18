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
import { SPIRAL_CENTER_ROW, renderSpiral } from '../lib/spiral.mjs';
import { createLogReader, followAppLogs, prefixFor } from '../lib/watch.mjs';
import {
  APP_LOGS_DIRECTORY,
  LOG_FILE,
  PROXY_PORT,
  STATE_DIRECTORY,
  appLogFile,
  codeVersion,
  readRoutes,
  removeRoute,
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
const TAGLINE = 'all your apps, one port';
const LIVE_FPS = 60;
const LIVE_TURNS_PER_SECOND = 0.25;
const LIVE_DIRECTION = -1;
const LIVE_REFRESH_MS = 1000;
const ROUTE_NAME_WIDTH = 20;
const ALT_SCREEN_ON = '\x1b[?1049h';
const ALT_SCREEN_OFF = '\x1b[?1049l';
const CURSOR_HIDE = '\x1b[?25l';
const CURSOR_SHOW = '\x1b[?25h';
const CURSOR_HOME = '\x1b[H';
const CLEAR_LINE_END = '\x1b[K';
const CLEAR_SCREEN_END = '\x1b[J';
const QUIT_KEYS = ['q', 'Q', '\u0003'];
const TOGGLE_LOGS_KEYS = ['l', 'L'];
const NEXT_APP_KEYS = ['\t', '\x1b[C'];
const PREVIOUS_APP_KEYS = ['\x1b[Z', '\x1b[D'];
const LIVE_LOG_BACKLOG_LINES = 50;
const LIVE_LOG_BUFFER_LINES = 1000;
const LIVE_LOG_PREFIX_EXTRA = 6;
const LIVE_FOOTER_ROWS = 1;
const LIVE_FALLBACK_ROWS = 40;
const LIVE_FALLBACK_COLUMNS = 120;
const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;

const useColorOutput = () => {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
};

const bannerLines = (params) => {
  const { rotation, caption, useColor } = params;

  const captions = {
    [SPIRAL_CENTER_ROW - 1]: useColor ? color.bold('w o r m h o l e') : 'w o r m h o l e',
    [SPIRAL_CENTER_ROW]: caption,
    [SPIRAL_CENTER_ROW + 1]: useColor ? color.dim(proxyUrl()) : proxyUrl(),
  };

  return renderSpiral({
    rotation,
    useColor,
  }).map((line, row) => {
    return `  ${line}${' '.repeat(BANNER_GAP)}${captions[row] ?? ''}`;
  });
};

const printBanner = (caption) => {
  const lines = bannerLines({
    rotation: 0,
    caption,
    useColor: useColorOutput(),
  });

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
  } catch {
    return '';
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

const readDevScript = () => {
  try {
    const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));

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

    console.log(`\n  ${color.badge('wormhole ready')}  ${color.bold(color.green(proxyUrl(base)))}  ${color.dim('(use this, not the Local URL above)')}\n`);

    if (sharedWith) {
      console.log(color.yellow(`  ${sharedWith.name} also uses ${base}. This app takes it over until it stops.\n`));
    }

    if (opensBrowser) {
      openBrowser(proxyUrl(base));
    }

    return;
  }
};

const runApp = async (fallback) => {
  const devScript = readDevScript();

  warnIfHookOutdated();

  if (!devScript.startsWith('vite')) {
    if (fallback.length > 0) {
      runPassthrough(fallback);
      return;
    }

    fail('no Vite dev script in ./package.json');
  }

  await ensureProxy();

  const name = path.basename(process.cwd()).replace(/[^\w.-]/g, '-');
  const port = await findFreePort();
  const command = `${devScript.replace(/--port[= ]\d+/g, '').replace(/--strictPort\b/g, '')} --port ${port} --strictPort`;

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

  const forcedColor = process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: '1' } : {};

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
    child.kill(signal);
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

  await announceWhenReady({
    name,
    port,
    opensBrowser: appWantsBrowser(devScript),
  });
};

const formatUptime = (startedAt) => {
  const minutes = Math.floor((Date.now() - startedAt) / (60 * 1000));

  if (minutes < 60) {
    return `${minutes}m`;
  }

  return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
};

const routeLines = (routes) => {
  const width = Math.max(...routes.map((route) => {
    return proxyUrl(route.base).length;
  }));

  return routes.map((route) => {
    const details = color.dim(`:${route.port}  up ${formatUptime(route.startedAt)}`);

    return `  ${color.green(proxyUrl(route.base).padEnd(width))}  ${route.name.padEnd(ROUTE_NAME_WIDTH)} ${details}`;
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

const stripAnsi = (text) => {
  return text.replace(ANSI_PATTERN, '');
};

const liveCommand = async () => {
  if (!process.stdout.isTTY) {
    console.log(HELP);
    return;
  }

  let rotation = 0;
  let routes = readRoutes();
  let probe = await probeProxy();
  let selectedName = null;
  let showLogs = true;
  const logBuffer = [];

  const readLogs = createLogReader({
    names: [],
    backlogLines: LIVE_LOG_BACKLOG_LINES,
    onLines: (name, lines, colorIndex) => {
      for (const line of lines) {
        logBuffer.push({
          name,
          colorIndex,
          text: stripAnsi(line),
        });
      }

      logBuffer.splice(0, Math.max(0, logBuffer.length - LIVE_LOG_BUFFER_LINES));
    },
  });

  const refresh = async () => {
    routes = readRoutes();
    probe = await probeProxy();
  };

  const appKeyLine = () => {
    const keys = routes.map((route, index) => {
      const label = `${index + 1} ${route.name}`;

      return route.name === selectedName ? color.bold(color.green(label)) : label;
    });
    const allLabel = selectedName === null ? color.bold(color.green('0 all')) : '0 all';

    if (!showLogs) {
      return `  ${color.dim('logs hidden, press l to show')}`;
    }

    return `  ${color.dim('logs:')} ${[allLabel, ...keys].join(color.dim('  ·  '))}`;
  };

  const logLines = (rowCount) => {
    if (rowCount <= 0 || !showLogs) {
      return [];
    }

    const visible = logBuffer.filter((entry) => {
      return selectedName === null || entry.name === selectedName;
    }).slice(-rowCount);

    const width = Math.max(0, ...visible.map((entry) => {
      return entry.name.length;
    }));
    const textWidth = Math.max(0, (process.stdout.columns ?? LIVE_FALLBACK_COLUMNS) - width - LIVE_LOG_PREFIX_EXTRA);

    return visible.map((entry) => {
      const prefix = prefixFor({
        name: entry.name,
        colorIndex: entry.colorIndex,
        width,
      });

      return `  ${prefix} ${entry.text.slice(0, textWidth)}`;
    });
  };

  const draw = () => {
    const runningApps = routes.length > 0 ? routeLines(routes) : [color.dim('  no apps running yet, run pnpm dev in a Vite app')];

    const top = [
      '',
      ...bannerLines({
        rotation,
        caption: TAGLINE,
        useColor: true,
      }),
      '',
      `  ${proxyStateLine(probe)}`,
      '',
      ...runningApps,
      '',
      appKeyLine(),
      '',
    ];
    const footer = color.dim('  q quit  ·  l logs on/off  ·  ← → or tab cycle apps  ·  0-9 pick');
    const logRows = (process.stdout.rows ?? LIVE_FALLBACK_ROWS) - top.length - LIVE_FOOTER_ROWS;
    const logs = logLines(logRows);
    const padding = Array(Math.max(0, logRows - logs.length)).fill('');
    const lines = [...top, ...logs, ...padding, footer];

    process.stdout.write(`${CURSOR_HOME}${lines.join(`${CLEAR_LINE_END}\n`)}${CLEAR_LINE_END}${CLEAR_SCREEN_END}`);
  };

  const quit = () => {
    process.exit(0);
  };

  const cycleApp = (step) => {
    const choices = [null, ...routes.map((route) => {
      return route.name;
    })];
    const current = Math.max(0, choices.indexOf(selectedName));

    selectedName = choices[(current + step + choices.length) % choices.length];
    showLogs = true;
  };

  const handleKey = (key) => {
    if (QUIT_KEYS.includes(key)) {
      quit();
      return;
    }

    if (TOGGLE_LOGS_KEYS.includes(key)) {
      showLogs = !showLogs;
      return;
    }

    if (NEXT_APP_KEYS.includes(key)) {
      cycleApp(1);
      return;
    }

    if (PREVIOUS_APP_KEYS.includes(key)) {
      cycleApp(-1);
      return;
    }

    if (!/^[0-9]$/.test(key)) {
      return;
    }

    const index = Number(key);

    showLogs = true;

    if (index === 0) {
      selectedName = null;
      return;
    }

    selectedName = routes[index - 1]?.name ?? selectedName;
  };

  process.on('exit', () => {
    process.stdout.write(`${CURSOR_SHOW}${ALT_SCREEN_OFF}`);
  });
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('SIGHUP', quit);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (data) => {
      handleKey(data.toString());
    });
  }

  readLogs();
  process.stdout.write(`${ALT_SCREEN_ON}${CURSOR_HIDE}`);
  draw();

  setInterval(() => {
    rotation += (LIVE_DIRECTION * LIVE_TURNS_PER_SECOND * Math.PI * 2) / LIVE_FPS;
    draw();
  }, 1000 / LIVE_FPS);

  setInterval(refresh, LIVE_REFRESH_MS);
  setInterval(readLogs, POLL_MS);
};

const stopCommand = async () => {
  const stopped = await stopProxy();

  say(stopped ? 'proxy stopped. Running apps stay up and come back on the next start.' : 'proxy was not running');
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

const uninstallCommand = async () => {
  const rcFile = shellRcFile();

  if (fs.existsSync(rcFile)) {
    fs.writeFileSync(rcFile, removeHookBlock(fs.readFileSync(rcFile, 'utf8')));
  }

  await stopProxy();

  say(`removed from ${rcFile.replace(os.homedir(), '~')} and stopped the proxy. Open a new terminal to finish.`);
};

const HELP = `
${color.bold('wormhole')}  run every Vite app on ${proxyUrl()}, routed by base path

  ${color.bold('pnpm dev')}            start the app in this folder through wormhole (npm run dev, yarn dev too)
  ${color.bold('wormhole')}            open the live screen: spinning wormhole, running apps and their logs (l toggles logs, tab or arrows cycle apps, q quits)
  ${color.bold('wormhole status')}     show the proxy and every running app
  ${color.bold('wormhole restart')}    restart the proxy (running apps keep their routes)
  ${color.bold('wormhole stop')}       stop the proxy and free port ${PROXY_PORT}
  ${color.bold('wormhole watch')}      follow every app's output in one place (or name apps: wormhole watch web admin)
  ${color.bold('wormhole logs')}       follow the proxy log
  ${color.bold('wormhole install')}    add the shell hook to your shell rc file
  ${color.bold('wormhole uninstall')}  remove the shell hook and stop the proxy

  Skip wormhole for one run:  WORMHOLE=0 pnpm dev
  Status page:                ${proxyUrl(STATUS_PATH)}
`;

const commands = {
  run: () => {
    return runApp(process.argv.slice(3));
  },
  live: liveCommand,
  help: () => {
    console.log(HELP);
  },
  status: showStatus,
  stop: stopCommand,
  restart: restartCommand,
  logs: logsCommand,
  watch: watchCommand,
  install: installCommand,
  uninstall: uninstallCommand,
  __proxy: () => {
    startProxy(codeVersion());
  },
};

const command = commands[process.argv[2] ?? 'live'];

if (!command) {
  console.log(HELP);
  process.exit(1);
}

command();
