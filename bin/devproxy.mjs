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
import { followAppLogs } from '../lib/watch.mjs';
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
const HOOK_START = '# >>> devproxy >>>';
const HOOK_END = '# <<< devproxy <<<';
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

const say = (message) => {
  console.log(`${color.dim('devproxy')} ${message}`);
};

const fail = (message) => {
  console.error(`${color.red('devproxy')} ${message}`);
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
  const lines = [`port ${PROXY_PORT} is taken by something that is not devproxy.`];

  if (owner) {
    lines.push(`  process  ${owner.pid}  ${owner.command}`);

    if (owner.directory) {
      lines.push(`  folder   ${owner.directory.replace(os.homedir(), '~')}`);
    }

    lines.push('Usually an app started without devproxy (an editor run button, or a terminal opened before install).');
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
    say('proxy updated and restarted');
    return;
  }

  await launchProxy();
  say(`started proxy on ${proxyUrl()}`);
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

const announceWhenReady = async (params) => {
  const { name, port } = params;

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

    console.log(`\n  ${color.badge('devproxy ready')}  ${color.bold(color.green(proxyUrl(base)))}  ${color.dim('(use this, not the Local URL above)')}\n`);

    if (sharedWith) {
      console.log(color.yellow(`  ${sharedWith.name} also uses ${base}. This app takes it over until it stops.\n`));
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

  const log = fs.createWriteStream(appLogFile(name), { mode: 0o600 });

  log.on('open', () => {
    fs.chmodSync(appLogFile(name), 0o600);
  });

  const forcedColor = process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: '1' } : {};

  const child = spawn(command, {
    shell: true,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...forcedColor,
      PATH: `${path.resolve('node_modules/.bin')}${path.delimiter}${process.env.PATH}`,
    },
  });

  for (const [source, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    source.on('data', (chunk) => {
      target.write(chunk);
      log.write(chunk);
    });
  }

  const forwardSignal = (signal) => {
    child.kill(signal);
  };

  process.on('SIGINT', () => {});
  process.on('SIGTERM', forwardSignal);
  process.on('SIGHUP', forwardSignal);

  child.on('exit', (code) => {
    removeRoute(name);
    process.exit(code ?? 0);
  });

  await announceWhenReady({
    name,
    port,
  });
};

const formatUptime = (startedAt) => {
  const minutes = Math.floor((Date.now() - startedAt) / (60 * 1000));

  if (minutes < 60) {
    return `${minutes}m`;
  }

  return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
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
    const versionNote = isCurrent ? '' : color.yellow(' (outdated, restarts on next `pnpm dev` or `devproxy restart`)');

    say(`proxy running on ${proxyUrl()}${versionNote}`);
  }

  const routes = readRoutes();

  if (routes.length === 0) {
    say('no apps running');
    return;
  }

  const width = Math.max(...routes.map((route) => {
    return proxyUrl(route.base).length;
  }));

  console.log('');

  for (const route of routes) {
    console.log(`  ${color.green(proxyUrl(route.base).padEnd(width))}  ${route.name.padEnd(20)} ${color.dim(`:${route.port}  up ${formatUptime(route.startedAt)}`)}`);
  }

  console.log('');
};

const stopCommand = async () => {
  const stopped = await stopProxy();

  say(stopped ? 'proxy stopped. Running apps stay up and come back on the next start.' : 'proxy was not running');
};

const restartCommand = async () => {
  await stopProxy();
  await launchProxy();
  say(`proxy restarted on ${proxyUrl()}`);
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
    return `${tool}() {\n  _devproxy_dev ${tool} "$@"\n}`;
  });

  return [
    HOOK_START,
    'devproxy() {',
    `  node "${SCRIPT_PATH}" "$@"`,
    '}',
    '',
    '_devproxy_dev() {',
    '  local tool=$1',
    '  shift',
    '',
    '  if [[ "${DEVPROXY:-1}" != "0" && ( "$*" == "run dev" || ( "$tool" != "npm" && "$*" == "dev" ) ) ]]; then',
    `    DEVPROXY_HOOK=${stamp} devproxy run "$tool" "$@"`,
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
  const loadedStamp = process.env.DEVPROXY_HOOK;

  if (!loadedStamp || loadedStamp === hookStamp()) {
    return;
  }

  const rcFile = shellRcFile().replace(os.homedir(), '~');

  console.log(color.yellow(`\n  This terminal has an outdated devproxy hook. Run \`source ${rcFile}\` or open a new tab.\n`));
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
  say(`open a new terminal (or run ${color.bold(`source ${rcFile.replace(os.homedir(), '~')}`)}), then ${color.bold('pnpm dev')} in any Vite app`);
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
${color.bold('devproxy')}  run every Vite app on ${proxyUrl()}, routed by base path

  ${color.bold('pnpm dev')}            start the app in this folder through devproxy (npm run dev, yarn dev too)
  ${color.bold('devproxy status')}     show the proxy and every running app
  ${color.bold('devproxy restart')}    restart the proxy (running apps keep their routes)
  ${color.bold('devproxy stop')}       stop the proxy and free port ${PROXY_PORT}
  ${color.bold('devproxy watch')}      follow every app's output in one place (or name apps: devproxy watch web admin)
  ${color.bold('devproxy logs')}       follow the proxy log
  ${color.bold('devproxy install')}    add the shell hook to your shell rc file
  ${color.bold('devproxy uninstall')}  remove the shell hook and stop the proxy

  Skip devproxy for one run:  DEVPROXY=0 pnpm dev
  Status page:                ${proxyUrl(STATUS_PATH)}
`;

const commands = {
  run: () => {
    return runApp(process.argv.slice(3));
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

const command = commands[process.argv[2]];

if (!command) {
  console.log(HELP);
  process.exit(process.argv[2] && process.argv[2] !== 'help' ? 1 : 0);
}

command();
