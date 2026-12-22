#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { STATUS_PATH, VERSION_HEADER, startProxy } from '../lib/proxy.mjs';
import { clashFor, describeFolder, devScriptName, isViteScript, nvmNodeBin, nvmrcVersion, readDevScript, readScript, readViteBase, scanFolders } from '../lib/scan.mjs';
import { SHARE_PORT, isMessageFor, readAgents, readInbox, savePeer, updateInboxMessage, writeOutbox, answerBorrowRequest, readBorrowStatus, askThroughFiles, askToBorrow, backgroundPid, canReach, pingShare, readBorrowEnded, readBorrowRequests, readShareClients, saveBorrowEnded, saveBorrowStatus, createPairingCode, normalizeCode, readSavedCode, saveCodeFor, readBorrowCode, readShareCode, saveShareCode, browseShares, isExplicitAddress, shareAddresses, listShare, parseShareAddress, readBorrowAddress, readBorrowFrom, readLastBorrow, saveBorrow, relayPort, resolveShare, saveLastBorrow, shareName, startBackground, startShare, stopBackground } from '../lib/share.mjs';
import { SPIRAL_CENTER_ROW, createBanner } from '../lib/spiral.mjs';
import { buildGroupRows, deleteGroup, groupAction, logNamesFor, readFoldedGroups, readGroups, renameGroup, saveGroup, toggleFold } from '../lib/groups.mjs';
import { cachedBranch, readRepo } from '../lib/git.mjs';
import { appRgb, createLogReader, fitToWidth, followAppLogs, padToWidth, paintApp, prefixFor, wrapToWidth } from '../lib/watch.mjs';
import {
  APP_LOGS_DIRECTORY,
  CODE_DIRECTORY,
  LOG_FILE,
  PENDING_BASE,
  PORT_FROM_ENVIRONMENT,
  PROXY_PORT,
  SERVICE_BASE,
  STATE_DIRECTORY,
  appLogFile,
  appPath,
  buildAppList,
  claimRoute,
  clearCrash,
  codeStamp,
  codeVersion,
  isAlive,
  isPending,
  isService,
  isValidPort,
  readAppRoutes,
  readApps,
  readCrash,
  readRoutes,
  readScanFolder,
  removeApp,
  removeRoute,
  saveProxyPort,
  saveScanFolder,
  uniqueAppName,
  writeApp,
  writeCrash,
  writeRoute,
} from '../lib/state.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const POLL_MS = 200;
const PROXY_WAIT_ATTEMPTS = 30;
const APP_WAIT_ATTEMPTS = 300;
const LOG_TAIL_LINES = 50;
const FAILURE_LOG_LINES = 20;
const MINIMUM_NODE_MAJOR = 20;
const SIGNAL_EXIT_CODE = 128;
const CRASH_SEARCH_LINES = 40;
const CRASH_LINE_LENGTH = 120;
const CRASH_ROW_LENGTH = 60;
const GIT_BRANCH_ROW_LENGTH = 28;
const ERROR_PATTERN = /error|failed|exception|cannot|not found|EADDRINUSE|ERR!/i;
const WATCH_BACKLOG_LINES = 10;
const APP_LOG_MAX_BYTES = 10 * 1024 * 1024;
const HOOK_START = '# >>> wormhole >>>';
const HOOK_END = '# <<< wormhole <<<';
const HOOKED_TOOLS = ['npm', 'pnpm', 'yarn'];
const HOOK_STAMP_LENGTH = 8;

const TRUECOLOR_TERMS = ['truecolor', '24bit'];
const SUPPORTS_TRUECOLOR = TRUECOLOR_TERMS.includes(process.env.COLORTERM);
const RESET = '\x1b[0m';

const SWATCHES = {
  accent: {
    rgb: [201, 184, 255],
    index: 183,
  },
  muted: {
    rgb: [138, 143, 176],
    index: 103,
  },
  border: {
    rgb: [61, 63, 102],
    index: 60,
  },
  faint: {
    rgb: [92, 96, 132],
    index: 60,
  },
  live: {
    rgb: [143, 227, 184],
    index: 115,
  },
  error: {
    rgb: [255, 143, 163],
    index: 211,
  },
  warn: {
    rgb: [245, 210, 107],
    index: 221,
  },
  link: {
    rgb: [169, 188, 255],
    index: 147,
  },
  appPillBackground: {
    rgb: [58, 47, 94],
    index: 60,
  },
  appPillText: {
    rgb: [224, 212, 255],
    index: 189,
  },
  servicePillBackground: {
    rgb: [40, 51, 82],
    index: 237,
  },
  servicePillText: {
    rgb: [184, 198, 234],
    index: 153,
  },
  chipBackground: {
    rgb: [45, 43, 74],
    index: 236,
  },
  selectedBackground: {
    rgb: [42, 40, 72],
    index: 236,
  },
};

const ansiFor = (params) => {
  const { swatch, layer } = params;

  const { rgb, index } = SWATCHES[swatch];

  return SUPPORTS_TRUECOLOR ? `\x1b[${layer};2;${rgb.join(';')}m` : `\x1b[${layer};5;${index}m`;
};

const paint = (swatch, text) => {
  return `${ansiFor({
    swatch,
    layer: 38,
  })}${text}${RESET}`;
};

const pill = (params) => {
  const { background, foreground, text } = params;

  return `${ansiFor({
    swatch: background,
    layer: 48,
  })}${ansiFor({
    swatch: foreground,
    layer: 38,
  })}${text}${RESET}`;
};

const color = {
  bold: (text) => {
    return `\x1b[1m${text}${RESET}`;
  },
  dim: (text) => {
    return paint('muted', text);
  },
  green: (text) => {
    return paint('live', text);
  },
  red: (text) => {
    return paint('error', text);
  },
  yellow: (text) => {
    return paint('warn', text);
  },
  accent: (text) => {
    return paint('accent', text);
  },
  faint: (text) => {
    return paint('faint', text);
  },
  blue: (text) => {
    return paint('link', text);
  },
  border: (text) => {
    return paint('border', text);
  },
  chip: (text) => {
    return pill({
      background: 'chipBackground',
      foreground: 'accent',
      text,
    });
  },
  appPill: (text) => {
    return pill({
      background: 'appPillBackground',
      foreground: 'appPillText',
      text: ` ${text} `,
    });
  },
  servicePill: (text) => {
    return pill({
      background: 'servicePillBackground',
      foreground: 'servicePillText',
      text: ` ${text} `,
    });
  },
  badge: (text) => {
    return pill({
      background: 'appPillBackground',
      foreground: 'appPillText',
      text: ` ${text} `,
    });
  },
  selected: (text) => {
    const background = ansiFor({
      swatch: 'selectedBackground',
      layer: 48,
    });

    return `${background}${text.replaceAll(RESET, `${RESET}${background}`)}${RESET}`;
  },
};

const PLAIN_OUTPUT = !process.stdout.isTTY || Boolean(process.env.NO_COLOR);

if (PLAIN_OUTPUT) {
  for (const name of Object.keys(color)) {
    color[name] = (text) => {
      return text;
    };
  }
}

const ANSI_ESCAPES = /\x1b\[[0-9;?]*[A-Za-z]/g;

const plainText = (text) => {
  return text.replace(ANSI_ESCAPES, '');
};

const BANNER_GAP = 4;
const TAGLINE = 'your whole stack, folded into one';
const CONTROL_CENTER_HINT = process.env.WORMHOLE_DETACHED === '1' ? '' : 'run `wormhole` for the control center';
const LIVE_FPS = 30;
const MAX_BANNER_STEP_SECONDS = 0.25;
const TYPEWRITER_SECONDS = 1.6;
const DORMANT_LIGHT = 0.35;
const DORMANT_SPEED = 0.5;
const IGNITE_SECONDS = 1.5;
const RED_GLOW_STRENGTH = 0.5;
const RED_GLOW_SECONDS = 3.5;
const DORMANT_ORBIT_RGB = [118, 118, 128];
const ORBIT_GRAY_STEPS = 10;
const TYPEWRITER_CURSOR = '▍';
const BANNER_WARMUP_FRAMES = 40;
const BANNER_INDENT = '  ';
const LIVE_REFRESH_MS = 1000;
const LIVE_LOG_POLL_MS = 500;
const MINUTE_MS = 60 * 1000;
const PROBE_EVERY_REFRESHES = 3;
const MAX_PATCH_BRIDGE = 3;
const ALT_SCREEN_ON = '\x1b[?1049h\x1b[?1007l';
const ALT_SCREEN_OFF = '\x1b[?1007h\x1b[?1049l';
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
const KEY_PATTERN = /\x1b\[[0-9;?]*[~A-Za-z]|\x1bO[A-Za-z]|[\s\S]/g;
const LOG_LINE_BACK_KEYS = ['\x1b[D'];
const LOG_LINE_FORWARD_KEYS = ['\x1b[C'];
const LOG_PAGE_BACK_KEYS = ['\x1b[1;2D', '\x1b[5~'];
const LOG_PAGE_FORWARD_KEYS = ['\x1b[1;2C', '\x1b[6~'];
const CLEAR_LOGS_KEYS = ['c'];
const LOG_LIVE_KEYS = ['\x1b[F', '\x1b[4~', 'g', 'G'];
const UP_ARROW_KEYS = ['\x1b[A'];
const DOWN_ARROW_KEYS = ['\x1b[B'];
const UP_KEYS = [...UP_ARROW_KEYS, 'k'];
const DOWN_KEYS = [...DOWN_ARROW_KEYS, 'j'];
const ENTER_KEYS = ['\r', '\n'];
const RESTART_APP_KEYS = ['r'];
const OPEN_APP_KEYS = ['o'];
const RESTART_PROXY_KEYS = ['u'];
const TOGGLE_PROXY_KEYS = ['w'];
const HELP_KEYS = ['?'];
const ESCAPE_KEYS = ['\x1b'];
const FORGET_KEYS = ['x'];
const PORT_KEYS = ['p'];
const SCAN_KEYS = ['a'];
const PICK_KEYS = [' '];
const PICK_ALL_KEYS = ['a', 'A'];
const EDIT_GROUP_KEYS = ['e'];
const NEW_GROUP_KEYS = ['n'];
const BACKSPACE_KEYS = ['\x7f', '\b'];
const MAX_PORT_DIGITS = 5;
const SHARE_KEYS = ['s'];
const INVITE_KEYS = ['i'];
const BORROW_KEYS = ['b'];
const BORROW_PORT_OFFSET = Number(process.env.WORMHOLE_BORROW_OFFSET ?? 0);
const BORROWED_DIRECTORY_PREFIX = '/borrowed from ';
const BORROW_SETTLE_MS = 3000;
const MESSAGE_INDENT = 4;
const BORROW_CHECK_MS = 2000;
const BORROW_MAX_MISSES = 2;
const SERVICE_PORT_POLL_MS = 1000;
const FORGET_CONFIRM_MS = 3000;
const MESSAGE_MS = 4000;
const STOP_WAIT_ATTEMPTS = 50;
const START_TIMEOUT_MS = 60 * 1000;
const SERVICE_SETTLE_MS = 1500;
const SERVICE_FAST_POLL_MS = 2 * 60 * 1000;
const SERVICE_SLOW_POLL_MS = 10 * 1000;
const DETACHED_ENVIRONMENT = 'WORMHOLE_DETACHED';
const LIVE_LOG_BACKLOG_LINES = 50;
const LIVE_LOG_BUFFER_LINES = 1000;
const LIVE_LOG_PREFIX_EXTRA = 6;
const LIVE_LOG_ENTRY_MAX_ROWS = 5;
const FOOTER_KEYS = [['enter', 'start/stop'], ['o', 'open'], ['r', 'restart'], ['a', 'add'], ['n', 'new group'], ['tab', 'logs'], ['?', 'more'], ['q', 'quit']];
const SCAN_FOOTER_KEYS = [['space enter', 'pick'], ['a', 'all'], ['↓ to the end', 'confirm'], ['esc', 'cancel']];
const FOLDER_FOOTER_KEYS = [['enter', 'scan'], ['tab', 'complete'], ['esc', 'cancel']];
const PORT_FOOTER_KEYS = [['enter', 'save'], ['esc', 'cancel']];
const BORROW_FOOTER_KEYS = [['↑ ↓', 'pick nearby'], ['enter', 'next'], ['esc', 'cancel']];
const BORROW_WAITING_FOOTER_KEYS = [['esc', 'stop waiting']];
const APPROVAL_FOOTER_KEYS = [['↑ ↓', 'choose'], ['enter', 'answer'], ['esc', 'deny']];
const BORROW_PICKER_FOOTER_KEYS = [['space enter', 'pick'], ['a', 'all'], ['↓ to the end', 'confirm'], ['esc', 'cancel']];
const GROUP_PICKER_FOOTER_KEYS = [['space enter', 'pick'], ['↓ to the end', 'confirm'], ['n', 'rename'], ['esc', 'cancel']];
const GROUP_NAME_FOOTER_KEYS = [['enter', 'next'], ['esc', 'cancel']];
const PILL_WIDTH = 9;
const FOOTER_INDENT = '  ';
const FOOTER_SEPARATOR = '   ';
const LIVE_TOP_PADDING_ROWS = 2;
const LIVE_MIN_LOG_ROWS = 4;
const STACK_CHROME_ROWS = 4;
const MIN_STACK_ROWS = 3;
const LIVE_FALLBACK_ROWS = 40;
const SCAN_HEADER_ROWS = 3;
const DONE_ROW_LINES = 2;
const COMMON_CODE_FOLDERS = ['Documents/Code', 'Code', 'code', 'dev', 'projects', 'src', 'repos'];
const TAB_KEYS = ['\t'];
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
  const {
    caption,
    useColor,
    hint,
    showUrl = true,
  } = params;

  const captions = {
    [SPIRAL_CENTER_ROW - 1]: useColor ? color.bold('w o r m h o l e') : 'w o r m h o l e',
    [SPIRAL_CENTER_ROW]: caption,
  };

  if (showUrl) {
    captions[SPIRAL_CENTER_ROW + 1] = useColor ? color.dim(proxyUrl()) : proxyUrl();
  }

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
  if (process.env[DETACHED_ENVIRONMENT] === '1') {
    console.log(`${color.dim('wormhole')} proxy ${caption === TAGLINE ? 'started' : caption}`);
    return;
  }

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

let isFullScreen = false;

const fail = (message) => {
  if (isFullScreen) {
    isFullScreen = false;
    process.stdout.write(`${FOCUS_REPORTING_OFF}${CURSOR_SHOW}${ALT_SCREEN_OFF}`);
  }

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

  if (await waitForProxyState('proxy')) {
    return;
  }

  const probe = await probeProxy();

  if (probe.state === 'other') {
    throw new Error(`port ${PROXY_PORT} is used by another program, so the proxy could not start`);
  }

  throw new Error(`proxy did not start, see ${LOG_FILE}`);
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

const shellQuote = (argument) => {
  return `'${argument.replaceAll("'", "'\\''")}'`;
};

const extraDevArgs = (fallback) => {
  const [, ...args] = fallback;
  const afterDev = args[0] === 'run' ? args.slice(2) : args.slice(1);
  const extras = afterDev[0] === '--' ? afterDev.slice(1) : afterDev;

  return extras.map(shellQuote).join(' ');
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

    const holder = pathHolder({
      name,
      base,
    });

    if (holder) {
      writeRoute({
        name,
        port,
        base: SERVICE_BASE,
        directory: process.cwd(),
      });
      console.log(color.yellow(`\n  ${base} is taken by ${holder.name}, so ${name} runs on its own at http://localhost:${port}/\n`));
      return;
    }

    writeRoute({
      name,
      port,
      base,
      directory: process.cwd(),
    });

    console.log(`\n  ${color.badge('wormhole ready')}  ${color.bold(color.green(proxyUrl(appPath(base))))}`);
    console.log(color.dim(`  use this URL, not Vite's Local one. ${CONTROL_CENTER_HINT}\n`));

    if (opensBrowser) {
      openBrowser(proxyUrl(appPath(base)));
    }

    return;
  }

  console.error(color.yellow(`\n  wormhole: ${name} did not answer on :${port} within ${START_TIMEOUT_MS / 1000}s. It is still running. Stop it with enter or wormhole stop ${name}.\n`));
};

const descendantPids = (root = process.pid) => {
  const children = new Map();

  for (const line of runQuietly('ps', ['-A', '-o', 'pid=,ppid=']).split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);

    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }

  const descendants = [];
  const queue = [root];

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
  const startedAt = Date.now();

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

    const isSlowPoll = Date.now() - startedAt > SERVICE_FAST_POLL_MS;

    await sleep(isSlowPoll ? SERVICE_SLOW_POLL_MS : SERVICE_PORT_POLL_MS);
  }
};

const binFolders = (directory) => {
  const folders = [path.join(directory, 'node_modules', '.bin')];
  const parent = path.dirname(directory);

  return parent === directory ? folders : [...folders, ...binFolders(parent)];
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

  const isDetached = process.env[DETACHED_ENVIRONMENT] === '1';
  let log = isDetached ? null : openLog();
  let logBytes = 0;

  const writeLog = (chunk) => {
    logBytes += chunk.length;

    if (logBytes > APP_LOG_MAX_BYTES) {
      logBytes = chunk.length;

      if (isDetached) {
        fs.ftruncateSync(process.stdout.fd, 0);
        return;
      }

      log.end();
      log = openLog();
    }

    log?.write(chunk);
  };

  const forcedColor = process.env.NO_COLOR ? {} : { FORCE_COLOR: '1' };

  const child = spawn(command, {
    shell: true,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...forcedColor,
      BROWSER: 'none',
      PATH: [...binFolders(process.cwd()), nvmNodeBin(process.cwd()), process.env.PATH].filter(Boolean).join(path.delimiter),
    },
  });

  for (const [source, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    source.on('data', (chunk) => {
      target.write(chunk);
      writeLog(chunk);
    });
  }

  const forwardSignal = (signal) => {
    for (const pid of [child.pid, ...descendantPids(child.pid)]) {
      try {
        process.kill(pid, signal);
      } catch {
        continue;
      }
    }
  };

  let isStopping = false;

  const stop = (signal) => {
    isStopping = true;
    forwardSignal(signal);
  };

  process.on('SIGINT', () => {
    isStopping = true;
  });
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);

  const finish = (code) => {
    const isCrash = !isStopping && code > 0 && code < SIGNAL_EXIT_CODE;

    if (isCrash) {
      reportCrash(name);
    }

    process.exit(code ?? 0);
  };

  child.on('close', (code) => {
    removeRoute(name);

    if (!log) {
      finish(code);
      return;
    }

    log.end(() => {
      finish(code);
    });
  });
};

const crashLine = (name) => {
  const lines = lastLogLines({
    name,
    count: CRASH_SEARCH_LINES,
  }).split('\n').map((line) => {
    return line.trim();
  }).filter(Boolean);
  const errorLine = lines.findLast((line) => {
    return ERROR_PATTERN.test(line);
  });

  return (errorLine ?? lines.at(-1) ?? 'exited with an error').slice(0, CRASH_LINE_LENGTH);
};

const reportCrash = (name) => {
  writeCrash({
    name,
    line: crashLine(name),
  });
};

const pathHolder = (params) => {
  const { name, base } = params;

  return readAppRoutes().find((route) => {
    return route.base === base && route.name !== name;
  });
};

const requestedScript = (fallback) => {
  const [, ...args] = fallback;

  return args[0] === 'run' ? args[1] : args[0];
};

const runApp = async (fallback) => {
  const scriptName = devScriptName();
  const devScript = readDevScript();
  const isOtherScript = fallback.length > 0 && requestedScript(fallback) !== scriptName;

  warnIfHookOutdated();

  if (!devScript || isOtherScript) {
    if (fallback.length > 0) {
      runPassthrough(fallback);
      return;
    }

    fail('no dev or start script in ./package.json');
  }

  const name = uniqueAppName({
    directory: process.cwd(),
    apps: readApps(),
  });
  const expectedBase = isViteScript(devScript) ? readViteBase(process.cwd()) : null;
  const holder = expectedBase ? pathHolder({
    name,
    base: expectedBase,
  }) : null;
  const isVite = isViteScript(devScript) && !holder;
  const extras = extraDevArgs(fallback);
  const scriptWithArgs = extras ? `${devScript} ${extras}` : devScript;
  const predev = readScript(`pre${scriptName}`);
  const devCommand = predev ? `${predev} && ${scriptWithArgs}` : scriptWithArgs;

  readRoutes();

  const isClaimed = claimRoute({
    name,
    port: 0,
    base: isVite ? PENDING_BASE : SERVICE_BASE,
    directory: process.cwd(),
  });

  if (!isClaimed) {
    const existing = readRoutes().find((route) => {
      return route.name === name;
    });
    const where = existing && !isPending(existing) && existing.port ? ` at ${routeUrl(existing)}` : '';

    fail(`${name} is already running${where} (pid ${existing?.pid}). Stop that one first.`);
  }

  writeApp({
    name,
    directory: process.cwd(),
  });
  clearCrash(name);

  if (holder) {
    console.log(color.yellow(`\n  ${expectedBase} is taken by ${holder.name}, so ${name} runs on its own port\n`));
  }

  if (!isVite) {
    runWithLog({
      name,
      command: devCommand,
    });
    await announceServiceWhenListening(name);
    return;
  }

  await ensureProxy();

  const port = await findFreePort();

  runWithLog({
    name,
    command: `${devCommand.replace(/'?--port'?[= ]'?\d+'?/g, '').replace(/'?--strictPort'?/g, '')} --port ${port} --strictPort`,
  });

  await announceWhenReady({
    name,
    port,
    opensBrowser: appWantsBrowser(devCommand),
  });
};

const startAppInBackground = (params) => {
  const { name, directory } = params;

  fs.mkdirSync(APP_LOGS_DIRECTORY, {
    recursive: true,
    mode: 0o700,
  });

  const log = fs.openSync(appLogFile(name), 'w', 0o600);

  fs.closeSync(log);

  const appendLog = fs.openSync(appLogFile(name), 'a');
  const child = spawn(process.execPath, [SCRIPT_PATH, 'run'], {
    cwd: directory,
    detached: true,
    stdio: ['ignore', appendLog, appendLog],
    env: {
      ...process.env,
      [DETACHED_ENVIRONMENT]: '1',
    },
  });

  fs.closeSync(appendLog);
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
    fail(`${directory} has no dev or start script in package.json`);
  }

  const name = uniqueAppName({
    directory,
    apps: readApps(),
  });

  writeApp({
    name,
    directory,
  });

  say(`added ${color.bold(name)}. Start it from ${color.bold('wormhole')} with enter.`);
};

const formatUptime = (startedAt) => {
  const minutes = Math.floor((Date.now() - startedAt) / (60 * 1000));

  if (minutes < 1) {
    return '<1m';
  }

  if (minutes < 60) {
    return `${minutes}m`;
  }

  return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
};

const routeUrl = (route) => {
  if (isService(route) || isPending(route)) {
    return `http://localhost:${route.port}/`;
  }

  return proxyUrl(appPath(route.base));
};

const isRouteUp = (route) => {
  return Boolean(route) && !isPending(route) && (route.port > 0 || isService(route));
};

const runningMessage = (params) => {
  const { name, route } = params;

  if (route.port > 0) {
    return `${name} is running at ${routeUrl(route)}`;
  }

  return `${name} is running (no port)`;
};

const PROXY_STATE_NAMES = {
  proxy: 'live',
  free: 'off',
  other: 'port-taken',
};

const statusJson = (params) => {
  const { probe, list } = params;

  return {
    proxy: {
      state: PROXY_STATE_NAMES[probe.state],
      url: proxyUrl(),
      isOutdated: probe.state === 'proxy' && probe.version !== codeVersion(),
    },
    apps: list.map((app) => {
      const isLive = app.status === 'running' && app.route?.port > 0;

      return {
        name: app.name,
        kind: kindFor(app),
        status: app.crash ? 'crashed' : app.status,
        error: app.crash,
        url: isLive ? routeUrl(app.route) : null,
        port: app.route?.port || null,
        pid: app.route?.pid ?? null,
        directory: app.directory,
        branch: cachedBranch(app.directory),
      };
    }),
    groups: readGroups().map((group) => {
      return {
        name: group.name,
        apps: group.apps,
        running: list.filter((app) => {
          return group.apps.includes(app.name) && app.status === 'running';
        }).length,
      };
    }),
  };
};

const showStatus = async () => {
  const probe = await probeProxy();
  const list = buildAppList({
    apps: readApps(),
    routes: readRoutes(),
    startingNames: [],
  });

  if (commandArgs.includes('--json')) {
    console.log(JSON.stringify(statusJson({
      probe,
      list,
    }), null, 2));
    return;
  }

  const runningCount = list.filter((listed) => {
    return listed.status === 'running';
  }).length;
  const rows = list.length > 0 ? stackRows({
    rows: buildGroupRows({
      list,
      groups: readGroups(),
      folded: [],
    }),
    list,
    selectedIndex: -1,
  }) : [`  ${color.dim('no apps yet. Add one with wormhole add <folder> or wormhole scan')}`];
  const text = ['', `  ${proxyStateLine({
    probe,
    runningCount,
    total: list.length,
  })}`, '', `  ${color.bold('stack')}`, ...rows, ''].join('\n');

  console.log(PLAIN_OUTPUT ? plainText(text) : text);
};

const findApp = (name) => {
  const app = readApps().find((candidate) => {
    return candidate.name === name;
  });

  if (!app) {
    fail(`no app named ${name}. See wormhole status, or add it with wormhole add <folder>`);
  }

  return app;
};

const lastLogLines = (params) => {
  const { name, count } = params;

  try {
    return plainText(fs.readFileSync(appLogFile(name), 'utf8')).trimEnd().split('\n').slice(-count).join('\n');
  } catch {
    return '';
  }
};

const waitUntilUp = async (params) => {
  const { name, pid } = params;

  const startedAt = Date.now();
  const deadline = startedAt + START_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const route = readRoutes().find((candidate) => {
      return candidate.name === name;
    });
    const isUnsettledService = route?.port === 0 && Date.now() - startedAt < SERVICE_SETTLE_MS;

    if (isRouteUp(route) && !isUnsettledService) {
      return route;
    }

    if (!isAlive(pid)) {
      return null;
    }

    await sleep(POLL_MS);
  }

  return undefined;
};

const startOne = async (name) => {
  const app = findApp(name);
  const running = readRoutes().find((route) => {
    return route.name === name;
  });

  if (isRouteUp(running)) {
    say(`${name} is already running${running.port > 0 ? ` at ${routeUrl(running)}` : ''}`);
    return;
  }

  if (running) {
    fail(`${name} is already starting (pid ${running.pid})`);
  }

  const pid = startAppInBackground({
    name,
    directory: app.directory,
  });
  const route = await waitUntilUp({
    name,
    pid,
  });

  if (route) {
    say(runningMessage({
      name,
      route,
    }));
    return;
  }

  if (route === null) {
    console.error(lastLogLines({
      name,
      count: FAILURE_LOG_LINES,
    }));
    fail(`${name} did not start. The lines above are the end of its log`);
  }

  fail(`${name} is still starting after ${START_TIMEOUT_MS / 1000}s. Check wormhole logs ${name}, or stop it with wormhole stop ${name}`);
};

const findGroup = (name) => {
  const isApp = readApps().some((app) => {
    return app.name === name;
  });

  if (isApp) {
    return undefined;
  }

  return readGroups().find((group) => {
    return group.name === name;
  });
};

const groupMembers = (group) => {
  const apps = readApps();

  return group.apps.map((name) => {
    return apps.find((app) => {
      return app.name === name;
    });
  }).filter(Boolean);
};

const startGroup = async (group) => {
  const routes = readRoutes();
  const waits = groupMembers(group).map((app) => {
    const running = routes.find((route) => {
      return route.name === app.name;
    });

    if (isRouteUp(running)) {
      return Promise.resolve({
        name: app.name,
        route: running,
      });
    }

    const pid = running?.pid ?? startAppInBackground({
      name: app.name,
      directory: app.directory,
    });

    return waitUntilUp({
      name: app.name,
      pid,
    }).then((route) => {
      return {
        name: app.name,
        route,
      };
    });
  });
  const results = await Promise.all(waits);
  const failed = [];

  for (const { name, route } of results) {
    if (route) {
      say(runningMessage({
        name,
        route,
      }));
      continue;
    }

    failed.push(name);
  }

  if (failed.length > 0) {
    fail(`${group.name}: ${failed.join(', ')} did not start. See wormhole logs <app>`);
  }

  say(`${color.bold(group.name)} is up (${results.length} apps)`);
};

const stopGroupRoutes = async (group) => {
  const routes = readRoutes().filter((route) => {
    return group.apps.includes(route.name);
  });

  for (const route of routes) {
    stopAppProcess(route.pid);
  }

  for (const route of routes) {
    await waitForExit(route.pid);
  }

  return routes;
};

const stopGroup = async (group) => {
  const stopped = await stopGroupRoutes(group);

  if (stopped.length === 0) {
    say(`${group.name}: nothing running`);
    return;
  }

  say(`stopped ${color.bold(group.name)}: ${stopped.map((route) => {
    return route.name;
  }).join(', ')}`);
};

const startCommand = async () => {
  const [name] = commandArgs;

  if (!name) {
    fail('which app or group? Usage: wormhole start <app|group>');
  }

  const group = findGroup(name);

  if (group) {
    await startGroup(group);
    return;
  }

  await startOne(name);
};

const printGroup = (group) => {
  console.log(`  ${color.bold(group.name)}  ${group.apps.join(', ')}`);
};

const groupCommand = () => {
  const [name, ...rest] = commandArgs;
  const groups = readGroups();

  if (name === undefined) {
    if (groups.length === 0) {
      say('no groups yet. Make one with wormhole group <name> <app...>');
      return;
    }

    groups.forEach(printGroup);
    return;
  }

  const existing = groups.find((group) => {
    return group.name === name;
  });

  if (rest.includes('--delete')) {
    if (!existing) {
      fail(`no group named ${name}`);
    }

    deleteGroup(name);
    say(`deleted group ${color.bold(name)}. Its apps stay`);
    return;
  }

  const isBadName = !name.trim() || name.startsWith('-');

  if (isBadName) {
    fail('a group name must not be empty or start with -');
  }

  if (rest.length === 0) {
    if (!existing) {
      fail(`no group named ${name}. Make it with wormhole group ${name} <app...>`);
    }

    printGroup(existing);
    return;
  }

  const appNames = readApps().map((app) => {
    return app.name;
  });
  const unknown = rest.filter((app) => {
    return !appNames.includes(app);
  });

  if (unknown.length > 0) {
    fail(`no app named ${unknown.join(', ')}. See wormhole status`);
  }

  saveGroup({
    name,
    apps: rest,
    appNames,
  });
  say(`${existing ? 'updated' : 'made'} group ${color.bold(name)}: ${rest.join(', ')}`);
};

const kindPill = (kind) => {
  if (kind === 'service') {
    return color.servicePill('service');
  }

  return `${color.appPill('app')}${' '.repeat(PILL_WIDTH - 'app'.length - 2)}`;
};

const describedFolders = new Map();

const describe = (app) => {
  if (!describedFolders.has(app.directory)) {
    describedFolders.set(app.directory, describeFolder(app.directory));
  }

  return describedFolders.get(app.directory);
};

const whereFor = (app) => {
  if (app.route && isService(app.route)) {
    return app.route.port ? `:${app.route.port}` : '';
  }

  if (app.route && !isPending(app.route)) {
    return app.route.base;
  }

  const found = describe(app);

  if (found?.kind === 'service') {
    return found.port ? `:${found.port}` : '';
  }

  return found?.base ?? '';
};

const kindFor = (app) => {
  if (app.route && !isService(app.route)) {
    return 'app';
  }

  if (app.route && describe(app)?.kind !== 'app') {
    return 'service';
  }

  return describe(app)?.kind ?? 'app';
};

const groupHeader = (row) => {
  const fold = color.accent(row.isFolded ? '▸' : '▾');
  const isUp = row.runningCount > 0;
  const mark = isUp ? color.green(GROUP_MARKS.up) : color.faint(GROUP_MARKS.stopped);
  const appWord = row.members.length === 1 ? 'app' : 'apps';
  const summary = isUp ? color.green(`${row.runningCount}/${row.members.length} up`) : color.dim(`stopped  ·  ${row.members.length} ${appWord}`);

  return `${fold} ${mark} ${color.bold(row.name)}  ${summary}`;
};

const isBorrowedRoute = (route) => {
  return Boolean(route?.directory?.startsWith(BORROWED_DIRECTORY_PREFIX));
};

const borrowedFromFor = (app) => {
  return isBorrowedRoute(app.route) ? app.route.directory.slice(BORROWED_DIRECTORY_PREFIX.length) : null;
};

const gitBranchFor = (app) => {
  const borrowedFrom = borrowedFromFor(app);

  if (borrowedFrom) {
    return `↪ ${borrowedFrom}`;
  }

  const gitBranch = cachedBranch(app.directory) ?? '';

  return gitBranch.length > GIT_BRANCH_ROW_LENGTH ? `${gitBranch.slice(0, GIT_BRANCH_ROW_LENGTH - 1)}…` : gitBranch;
};

const appRowText = (params) => {
  const {
    app,
    colorIndex,
    isSelected,
    nameWidth,
    whereWidth,
    gitBranchWidth,
  } = params;

  const paddedName = app.name.padEnd(nameWidth);
  const isStopped = app.status === 'stopped';
  const name = isSelected ? color.bold(paddedName) : paddedName;
  const isCrashed = isStopped && Boolean(app.crash);
  const stoppedMark = isCrashed ? color.red(STATUS_MARKS.crashed) : color.faint(STATUS_MARKS.stopped);
  const borrowedFrom = borrowedFromFor(app);
  const isDownThere = Boolean(borrowedFrom) && readBorrowStatus()[app.name] === 'down';
  const runningMark = isDownThere ? color.faint(STATUS_MARKS.stopped) : paintApp(STATUS_MARKS[app.status], colorIndex);
  const mark = isStopped ? stoppedMark : runningMark;
  const where = whereFor(app).padEnd(whereWidth);
  const isLiveApp = app.status === 'running' && kindFor(app) === 'app';
  const paintedWhere = isLiveApp ? color.blue(where) : color.dim(where);
  const state = {
    running: color.dim(`up ${formatUptime(app.route?.startedAt)}`),
    starting: color.yellow('starting…'),
    stopped: isCrashed ? color.red(`crashed: ${app.crash.slice(0, CRASH_ROW_LENGTH)}`) : color.dim('stopped'),
  }[app.status];
  const shownState = isDownThere ? color.yellow(`stopped on ${borrowedFrom}'s side`) : state;

  const paintBranch = borrowedFromFor(app) ? color.accent : color.faint;
  const gitBranch = gitBranchWidth > 0 ? `${paintBranch(gitBranchFor(app).padEnd(gitBranchWidth))}  ` : '';

  return `${mark} ${isStopped ? color.dim(name) : name}  ${kindPill(kindFor(app))}  ${paintedWhere}  ${gitBranch}${shownState}`;
};

const stackRows = (params) => {
  const { rows, list, selectedIndex } = params;

  if (rows.length === 0) {
    return [`  ${color.dim('empty  ·  press')} ${color.chip(' a ')} ${color.dim('to add apps and services')}`];
  }

  const appsShown = rows.filter((row) => {
    return row.kind === 'app';
  }).map((row) => {
    return row.app;
  });
  const nameWidth = Math.max(0, ...appsShown.map((app) => {
    return app.name.length;
  }));
  const whereWidth = Math.max(0, ...appsShown.map((app) => {
    return whereFor(app).length;
  }));
  const gitBranchWidth = Math.max(0, ...appsShown.map((app) => {
    return gitBranchFor(app).length;
  }));
  const hasNested = rows.some((row) => {
    return row.kind === 'app' && row.groupName !== null;
  });
  const flatNameWidth = hasNested ? nameWidth + TREE_BRANCH_WIDTH : nameWidth;

  return rows.map((row, index) => {
    const isSelected = index === selectedIndex;
    const pointer = isSelected ? color.accent('▸') : ' ';
    const number = String(index + 1).padStart(String(rows.length).length);
    const lead = `  ${pointer} ${color.dim(number)} `;

    if (row.kind === 'group') {
      return `${lead}${groupHeader(row)}`;
    }

    const branch = row.groupName === null ? '' : `  ${color.faint(row.isLast ? '└' : '├')} `;

    return `${lead}${branch}${appRowText({
      app: row.app,
      colorIndex: list.findIndex((listed) => {
        return listed.name === row.app.name;
      }),
      isSelected,
      nameWidth: row.groupName === null ? flatNameWidth : nameWidth,
      whereWidth,
      gitBranchWidth,
    })}`;
  });
};

const shownProxyUrl = () => {
  return proxyUrl().replace(/\/$/, '');
};

const shareStateLines = () => {
  const lines = [];

  if (backgroundPid('share')) {
    lines.push(`${color.accent('◉ sharing')}  ${color.dim('as')} ${shareName()}  ${color.dim('on')} ${shareAddresses().join(', ')}  ${color.dim('code')} ${color.bold(readShareCode())}`);

    for (const client of readShareClients()) {
      const what = client.apps.length > 0 ? client.apps.join(', ') : color.dim('connected, nothing borrowed');

      lines.push(`  ${color.accent('↳')} ${client.name}  ${color.dim('borrowing')} ${what}`);
    }
  }

  if (backgroundPid('borrow')) {
    lines.push(`${color.accent('↪ borrowing')}  ${color.dim('from')} ${readBorrowFrom()}`);
  }

  const allowedWaiting = readInbox().filter((message) => {
    return message.status === 'allowed' && !message.isDelivered;
  }).length;

  if (allowedWaiting > 0) {
    lines.push(`${color.accent('✉')} ${allowedWaiting} ${allowedWaiting === 1 ? 'message' : 'messages'} ${color.dim('allowed, waiting for your agent to check messages')}`);
  }

  return lines;
};

const proxyStateText = (params) => {
  const { probe, runningCount, total } = params;

  const separator = '  ';
  const counts = runningCount > 0 ? `${color.green(String(runningCount))}/${total} running` : color.dim('nothing running');

  if (probe.state === 'free') {
    return `${color.dim('○ off')}  ${color.dim('press')} ${color.chip(' w ')} ${color.dim('to start')}${separator}${counts}`;
  }

  if (probe.state === 'other') {
    return `${color.red(`✕ port ${PROXY_PORT} is used by another program`)}${separator}${color.dim('press')} ${color.chip(' p ')} ${color.dim('to pick another')}`;
  }

  if (probe.version !== codeVersion()) {
    return `${color.yellow('◐ live, update ready')}  ${color.blue(shownProxyUrl())}${separator}${color.dim('press')} ${color.chip(' u ')} ${color.dim('to apply')}`;
  }

  return `${color.green('● live')}  ${color.blue(shownProxyUrl())}${separator}${counts}`;
};

const proxyStateLine = (params) => {
  return [proxyStateText(params), ...shareStateLines()].join('  ');
};

const TREE_BRANCH_WIDTH = 4;

const GROUP_MARKS = {
  up: '◆',
  stopped: '◇',
};

const STATUS_MARKS = {
  running: '●',
  starting: '◌',
  stopped: '○',
  crashed: '✕',
};

const HELP_LINES = [
  ['↑ ↓  or  k j', 'select an app'],
  ['1 to 9', 'jump to an app'],
  ['enter', 'start or stop the selected app, or every app in a group'],
  ['r', 'restart the selected app or group'],
  ['o', 'open the selected app in the browser'],
  ['x  then  x', 'forget the selected app (it must be stopped) or group'],
  ['space', 'fold or unfold the selected group'],
  ['e', 'pick the apps in the selected group'],
  ['n', 'make a new group'],
  ['a', 'find apps and services in a folder and pick some to add'],
  ['tab', 'logs for every app, or only the selected one'],
  ['←  →', 'scroll logs one line back or forward'],
  ['shift ←  →', 'scroll logs half a screen'],
  ['g  or  esc', 'jump logs back to live'],
  ['c', 'clear the logs pane (log files keep everything)'],
  ['l', 'show or hide logs'],
  ['w', 'stop or start the proxy'],
  ['u', 'restart the proxy (applies updates)'],
  ['p', 'change the proxy port'],
  ['s', 'share your running apps with people on this network, or stop'],
  ['b', "pick which of a teammate's running apps to borrow"],
  ['i', 'copy an invite for a teammate while sharing'],
  ['enter on ↪', 'give back one borrowed app'],
  ['?  or  esc', 'show or hide this help'],
  ['q', 'quit (apps keep running, `wormhole stop` stops them)'],
];

const BOX_INDENT = '  ';
const BOX_INSIDE_MARGIN = 1;
const BOX_EDGE_EXTRA = 9;

const boxBorder = (text) => {
  return color.border(text);
};

const boxWidthFor = (columns) => {
  return columns - 1 - BOX_INDENT.length;
};

const plainWidth = (text) => {
  return text.replace(/\x1b\[[0-9;]*m/g, '').length;
};

const boxTop = (params) => {
  const { title, rightTitle = '', width } = params;

  const label = padToWidth(` ${title.trim()} `, width - 3).trimEnd();
  const labelWidth = plainWidth(label);
  const right = rightTitle ? ` ${rightTitle} ` : '';
  const rightRoom = width - 3 - labelWidth - 2;
  const fittedRight = plainWidth(right) <= rightRoom ? right : '';
  const fill = Math.max(0, width - 4 - labelWidth - plainWidth(fittedRight));

  return `${BOX_INDENT}${boxBorder('╭─')}${label}${boxBorder('─'.repeat(fill))}${fittedRight}${boxBorder('─╮')}`;
};

const boxRow = (params) => {
  const { line, width } = params;

  const content = line.replace(/^ {1,2}/, '');
  const inside = width - 2 - BOX_INSIDE_MARGIN * 2;
  const margin = ' '.repeat(BOX_INSIDE_MARGIN);

  return `${BOX_INDENT}${boxBorder('│')}${margin}${padToWidth(content, inside)}${margin}${boxBorder('│')}`;
};

const boxBottom = (width, hint = '') => {
  const label = hint ? ` ${hint} ` : '';
  const fits = plainWidth(label) <= width - 4;
  const shown = fits ? label : '';

  return `${BOX_INDENT}${boxBorder(`╰${'─'.repeat(width - 3 - plainWidth(shown))}`)}${shown}${boxBorder('─╯')}`;
};

const collapsedBar = (params) => {
  const { title, hint, width } = params;

  const label = ` ${title.trim()} `;
  const right = ` ${hint} `;
  const fill = Math.max(1, width - 4 - plainWidth(label) - plainWidth(right));

  return `${BOX_INDENT}${boxBorder('──')}${label}${boxBorder('─'.repeat(fill))}${right}${boxBorder('──')}`;
};

const boxed = (params) => {
  const {
    title,
    rightTitle,
    lines,
    width,
  } = params;

  const fitsInEdge = !rightTitle || plainWidth(title) + plainWidth(rightTitle) + BOX_EDGE_EXTRA <= width;
  const insideLines = fitsInEdge ? lines : [` ${rightTitle}`, ...lines];

  return [
    boxTop({
      title,
      rightTitle: fitsInEdge ? rightTitle : '',
      width,
    }),
    ...insideLines.map((line) => {
      return boxRow({
        line,
        width,
      });
    }),
  ];
};

const windowRows = (params) => {
  const { lines, room, focus } = params;

  const fits = lines.length <= Math.max(MIN_STACK_ROWS, room);

  if (fits) {
    return lines;
  }

  const shown = Math.max(1, Math.max(MIN_STACK_ROWS, room) - 2);
  const start = Math.min(Math.max(0, focus - Math.floor(shown / 2)), lines.length - shown);
  const above = start;
  const below = lines.length - start - shown;

  return [
    color.faint(above > 0 ? `   ↑ ${above} more` : ''),
    ...lines.slice(start, start + shown),
    color.faint(below > 0 ? `   ↓ ${below} more` : ''),
  ];
};

const footerLines = (params) => {
  const { keys, width } = params;

  const lines = [];
  let current = '';
  let currentWidth = 0;

  for (const [key, label] of keys) {
    const painted = `${color.chip(` ${key} `)} ${color.dim(label)}`;
    const plainWidth = key.length + label.length + 3;
    const separatorWidth = current ? FOOTER_SEPARATOR.length : FOOTER_INDENT.length;

    if (current && currentWidth + separatorWidth + plainWidth > width) {
      lines.push(current);
      current = `${FOOTER_INDENT}${painted}`;
      currentWidth = FOOTER_INDENT.length + plainWidth;
      continue;
    }

    current = current ? `${current}${FOOTER_SEPARATOR}${painted}` : `${FOOTER_INDENT}${painted}`;
    currentWidth += separatorWidth + plainWidth;
  }

  return [...lines, current];
};

const pickerStep = (params) => {
  const { key, cursor, count } = params;

  if (ESCAPE_KEYS.includes(key) || QUIT_KEYS.includes(key)) {
    return {
      cursor,
      action: 'cancel',
    };
  }

  if (UP_KEYS.includes(key)) {
    return {
      cursor: Math.max(0, cursor - 1),
      action: null,
    };
  }

  if (DOWN_KEYS.includes(key)) {
    return {
      cursor: Math.min(count, cursor + 1),
      action: null,
    };
  }

  const isPress = ENTER_KEYS.includes(key) || PICK_KEYS.includes(key);

  if (isPress && cursor === count) {
    return {
      cursor,
      action: 'done',
    };
  }

  if (isPress) {
    return {
      cursor,
      action: 'toggle',
    };
  }

  return {
    cursor,
    action: null,
  };
};

const pickerWindow = (params) => {
  const { height, cursor, count } = params;

  const listHeight = Math.max(1, height - SCAN_HEADER_ROWS - DONE_ROW_LINES);
  const focus = Math.min(cursor, count - 1);
  const first = Math.min(Math.max(0, focus - Math.floor(listHeight / 2)), Math.max(0, count - listHeight));

  return {
    first,
    listHeight,
  };
};

const doneRow = (isSelected) => {
  return ['', isSelected ? `  ${color.accent('▸')} ${color.bold(color.accent('→ confirm'))}` : `    ${color.dim('→ confirm')}`];
};

const fitPickerRows = (params) => {
  const { rows, height } = params;

  if (rows.length <= height) {
    return rows;
  }

  return rows.filter((row) => {
    return row !== '';
  }).slice(-Math.max(1, height));
};

const createScanPicker = (params) => {
  const { roots, apps } = params;

  const addedDirectories = new Set(apps.map((app) => {
    return app.directory;
  }));
  const added = apps.map((app) => {
    return describeFolder(app.directory);
  }).filter(Boolean);
  const choices = scanFolders(roots).filter((found) => {
    return !addedDirectories.has(found.directory);
  });
  const picked = new Set();
  let cursor = 0;

  const chosen = () => {
    return choices.filter((found) => {
      return picked.has(found.directory);
    });
  };

  const detailFor = (found) => {
    if (found.kind === 'app') {
      return found.base ? appPath(found.base) : 'base set in code';
    }

    return found.port ? `:${found.port}` : 'port found on start';
  };

  const rows = (height) => {
    const nameWidth = Math.max(0, ...choices.map((found) => {
      return found.name.length;
    }));
    const { first, listHeight } = pickerWindow({
      height,
      cursor,
      count: choices.length,
    });
    const where = roots.map((root) => {
      return root.replace(os.homedir(), '~');
    }).join(', ');
    const header = [
      '',
      `  ${color.dim('in')} ${where}  ${color.faint('·')}  ${color.green(String(picked.size))} ${color.dim(`picked, ${added.length} already added`)}`,
      '',
    ];
    const others = [...added, ...chosen()];

    const list = choices.slice(first, first + listHeight).map((found, offset) => {
      const index = first + offset;
      const pointer = index === cursor ? color.accent('▸') : ' ';
      const box = picked.has(found.directory) ? color.green('[x]') : color.dim('[ ]');
      const clash = clashFor({
        found,
        others,
      });
      const warning = clash ? `  ${color.yellow(`! ${clash}`)}` : '';

      return `  ${pointer} ${box} ${found.name.padEnd(nameWidth)}  ${kindPill(found.kind)}  ${color.dim(detailFor(found))}${warning}`;
    });
    const done = doneRow(cursor === choices.length);

    return fitPickerRows({
      rows: [...header, ...list, ...done],
      height,
    });
  };

  const handleKey = (key) => {
    const step = pickerStep({
      key,
      cursor,
      count: choices.length,
    });

    cursor = step.cursor;

    if (step.action === 'cancel') {
      return 'cancel';
    }

    if (step.action === 'done') {
      return 'add';
    }

    const current = choices[cursor];

    if (step.action === 'toggle' && current) {
      if (picked.has(current.directory)) {
        picked.delete(current.directory);
      } else {
        picked.add(current.directory);
      }
    }

    if (PICK_ALL_KEYS.includes(key)) {
      const pickEverything = picked.size < choices.length;

      picked.clear();

      if (pickEverything) {
        for (const found of choices) {
          picked.add(found.directory);
        }
      }
    }

    return null;
  };

  const addChosen = () => {
    const toAdd = chosen();

    for (const found of toAdd) {
      writeApp({
        name: found.name,
        directory: found.directory,
      });
    }

    return toAdd;
  };

  return {
    isEmpty: choices.length === 0,
    rows,
    handleKey,
    addChosen,
  };
};

const createGroupPicker = (params) => {
  const { name, members, apps } = params;

  const picked = new Set(members);
  let cursor = 0;
  let currentName = name;

  const rows = (height) => {
    const nameWidth = Math.max(0, ...apps.map((app) => {
      return app.name.length;
    }));
    const { first, listHeight } = pickerWindow({
      height,
      cursor,
      count: apps.length,
    });
    const header = [
      '',
      `  ${color.dim('apps in')} ${color.bold(currentName)}  ${color.faint('·')}  ${color.green(String(picked.size))} ${color.dim('picked')}`,
      '',
    ];
    const list = apps.slice(first, first + listHeight).map((app, offset) => {
      const index = first + offset;
      const pointer = index === cursor ? color.accent('▸') : ' ';
      const box = picked.has(app.name) ? color.green('[x]') : color.dim('[ ]');

      return `  ${pointer} ${box} ${app.name.padEnd(nameWidth)}  ${kindPill(kindFor(app))}  ${color.dim(whereFor(app))}`;
    });
    const done = doneRow(cursor === apps.length);

    return fitPickerRows({
      rows: [...header, ...list, ...done],
      height,
    });
  };

  const handleKey = (key) => {
    if (NEW_GROUP_KEYS.includes(key)) {
      return 'rename';
    }

    const step = pickerStep({
      key,
      cursor,
      count: apps.length,
    });

    cursor = step.cursor;

    if (step.action === 'cancel') {
      return 'cancel';
    }

    if (step.action === 'done') {
      return 'save';
    }

    const current = apps[cursor];

    if (step.action === 'toggle' && current) {
      if (picked.has(current.name)) {
        picked.delete(current.name);
      } else {
        picked.add(current.name);
      }
    }

    return null;
  };

  return {
    rows,
    handleKey,
    picked: () => {
      return apps.map((app) => {
        return app.name;
      }).filter((appName) => {
        return picked.has(appName);
      });
    },
    name: () => {
      return currentName;
    },
    rename: (newName) => {
      currentName = newName;
    },
  };
};

const createBorrowPicker = (params) => {
  const { share, address, code, borrowedNames, localRoutes } = params;

  const items = share.routes.map((route) => {
    const isApp = route.base !== SERVICE_BASE;
    const clash = localRoutes.find((local) => {
      const isSameSpot = isApp ? local.base === route.base : local.port === route.port;

      return !isBorrowedRoute(local) && (local.name === route.name || isSameSpot);
    });

    return {
      name: route.name,
      kind: isApp ? 'app' : 'service',
      where: isApp ? route.base : `:${route.port}`,
      clash: clash?.name ?? null,
    };
  });
  const picked = new Set(borrowedNames.filter((name) => {
    return items.some((item) => {
      return item.name === name;
    });
  }));
  let cursor = 0;

  const rows = (height) => {
    const nameWidth = Math.max(0, ...items.map((item) => {
      return item.name.length;
    }));
    const whereWidth = Math.max(0, ...items.map((item) => {
      return item.where.length;
    }));
    const { first, listHeight } = pickerWindow({
      height,
      cursor,
      count: items.length,
    });
    const header = [
      '',
      `  ${color.dim('borrow from')} ${color.bold(share.name)}  ${color.faint('·')}  ${color.green(String(picked.size))} ${color.dim('picked')}`,
      '',
    ];
    const list = items.slice(first, first + listHeight).map((item, offset) => {
      const index = first + offset;
      const pointer = index === cursor ? color.accent('▸') : ' ';
      const where = color.dim(item.where.padEnd(whereWidth));

      const isPicked = picked.has(item.name);
      const box = isPicked ? color.green('[x]') : color.dim('[ ]');
      const clashNote = isPicked ? color.yellow(`stops your ${item.clash}`) : color.dim(`yours is running (${item.clash})`);
      const note = item.clash ? `  ${clashNote}` : '';

      return `  ${pointer} ${box} ${item.name.padEnd(nameWidth)}  ${kindPill(item.kind)}  ${where}${note}`;
    });
    const done = doneRow(cursor === items.length);

    return fitPickerRows({
      rows: [...header, ...list, ...done],
      height,
    });
  };

  const toggle = (item) => {
    if (picked.has(item.name)) {
      picked.delete(item.name);
      return;
    }

    picked.add(item.name);
  };

  const toggleAll = () => {
    const available = items.filter((item) => {
      return !item.clash;
    });
    const isAllPicked = available.every((item) => {
      return picked.has(item.name);
    });

    for (const item of available) {
      if (isAllPicked) {
        picked.delete(item.name);
      } else {
        picked.add(item.name);
      }
    }
  };

  const handleKey = (key) => {
    const step = pickerStep({
      key,
      cursor,
      count: items.length,
    });

    cursor = step.cursor;

    if (step.action === 'cancel') {
      return 'cancel';
    }

    if (step.action === 'done') {
      return 'save';
    }

    if (step.action === 'toggle' && items[cursor]) {
      toggle(items[cursor]);
    }

    if (PICK_ALL_KEYS.includes(key)) {
      toggleAll();
    }

    return null;
  };

  return {
    rows,
    handleKey,
    shareName: share.name,
    address,
    code,
    picked: () => {
      return items.filter((item) => {
        return picked.has(item.name);
      }).map((item) => {
        return item.name;
      });
    },
    stopsYours: () => {
      return items.filter((item) => {
        return picked.has(item.name) && item.clash;
      }).map((item) => {
        return item.clash;
      });
    },
  };
};

const isFolder = (folder) => {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

const expandHome = (folder) => {
  return path.resolve(folder.replace(/^~(?=$|\/)/, os.homedir()));
};

const shortenHome = (folder) => {
  return folder.startsWith(os.homedir()) ? `~${folder.slice(os.homedir().length)}` : folder;
};

const guessScanFolder = (apps) => {
  const saved = readScanFolder();

  if (saved && isFolder(saved)) {
    return saved;
  }

  const parentCounts = new Map();

  for (const app of apps) {
    const parent = path.dirname(app.directory);

    parentCounts.set(parent, (parentCounts.get(parent) ?? 0) + 1);
  }

  const [busiestParent] = [...parentCounts].sort((first, second) => {
    return second[1] - first[1];
  })[0] ?? [];

  if (busiestParent) {
    return busiestParent;
  }

  const common = COMMON_CODE_FOLDERS.map((folder) => {
    return path.join(os.homedir(), folder);
  }).find(isFolder);

  return common ?? process.cwd();
};

const completeFolder = (input) => {
  const typed = expandHome(input);
  const parent = input.endsWith('/') ? typed : path.dirname(typed);
  const prefix = input.endsWith('/') ? '' : path.basename(typed);
  let names = [];

  try {
    names = fs.readdirSync(parent, { withFileTypes: true }).filter((entry) => {
      return entry.isDirectory() && entry.name.startsWith(prefix) && !entry.name.startsWith('.');
    }).map((entry) => {
      return entry.name;
    });
  } catch {
    return input;
  }

  if (names.length === 0) {
    return input;
  }

  let shared = names[0];

  for (const name of names) {
    while (!name.startsWith(shared)) {
      shared = shared.slice(0, -1);
    }
  }

  const completed = path.join(parent, shared);

  return `${shortenHome(completed)}${names.length === 1 ? '/' : ''}`;
};

const scanCommand = () => {
  const root = path.resolve(process.argv[3] ?? '.');
  const picker = createScanPicker({
    roots: [root],
    apps: readApps(),
  });

  if (picker.isEmpty) {
    say(`nothing new to add in ${root.replace(os.homedir(), '~')}`);
    return;
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(picker.rows(Number.MAX_SAFE_INTEGER).slice(SCAN_HEADER_ROWS).join('\n'));
    say('add one with wormhole add <folder>, or run wormhole scan in a terminal to pick');
    return;
  }

  const render = () => {
    const height = process.stdout.rows ?? LIVE_FALLBACK_ROWS;
    const columns = process.stdout.columns ?? LIVE_FALLBACK_COLUMNS;
    const footer = ['', ...footerLines({
      keys: SCAN_FOOTER_KEYS,
      width: columns - 1,
    })];
    const lines = ['', `  ${color.bold('add apps and services')}`, ...picker.rows(height - footer.length - 2), ...footer].map((line) => {
      return fitToWidth(line, columns - 1);
    });

    process.stdout.write(`${CURSOR_HOME}${lines.join(`${CLEAR_LINE_END}\n`)}${CLEAR_LINE_END}${CLEAR_SCREEN_END}`);
  };

  const finish = (added) => {
    process.stdout.write(`${CURSOR_SHOW}${ALT_SCREEN_OFF}`);

    if (added.length > 0) {
      say(`added ${added.map((found) => {
        return color.bold(found.name);
      }).join(', ')}. Start them from ${color.bold('wormhole')} with enter.`);
    }

    process.exit(0);
  };

  process.stdout.write(`${ALT_SCREEN_ON}${CURSOR_HIDE}`);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.on('resize', render);
  process.stdin.on('data', (data) => {
    const action = picker.handleKey(data.toString());

    if (action === 'cancel') {
      finish([]);
    }

    if (action === 'add') {
      finish(picker.addChosen());
    }

    render();
  });
  render();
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
    showUrl: false,
  });
  let previousLines = [];
  let previousColumns = 0;
  let previousFrame = null;
  let previousFitsBanner = false;
  let patchCache = new Map();
  const bannerColorMode = colorModeFor(true) === 'none' ? 'none' : '256';
  let bannerTopRow = -1;
  let isDirty = true;
  let wasShowingMessage = false;
  let isFocused = true;
  const cellParts = new Map();
  let lastFrameAt = performance.now();
  let bannerSeconds = 0;
  let orbiters = [];
  let lastSnapshot = '';
  let galaxySeconds = 0;
  let liveness = null;
  let routes = readRoutes();
  let apps = readApps();
  let groups = readGroups();
  let folded = readFoldedGroups();
  let probe = await probeProxy();
  let selectedIndex = 0;
  let showLogs = true;
  let showHelp = false;
  let logMode = 'all';
  let message = null;
  let pendingForget = null;
  let portInput = null;
  let borrowInput = null;
  let borrowPicker = null;
  let borrowWaiting = null;
  let borrowAttempt = 0;
  let approvalRequest = null;
  const startedCodeStamp = codeStamp();
  let isOutdated = false;
  let nearbyNames = null;
  let nearbyAddresses = new Map();
  let nearbyChecking = 0;
  let scanPicker = null;
  let scanFolderInput = null;
  let groupPicker = null;
  let groupOriginalName = null;
  let groupNameInput = null;
  const starting = new Map();
  const logBuffer = [];
  let keyQueue = Promise.resolve();
  let logSequence = 0;
  let logAnchor = null;
  let logRows = 1;
  let logTextWidth = 0;

  const readLogs = createLogReader({
    names: [],
    backlogLines: LIVE_LOG_BACKLOG_LINES,
    onLines: (name, lines, colorIndex) => {
      isDirty = true;

      for (const line of lines) {
        logSequence += 1;
        logBuffer.push({
          name,
          colorIndex,
          text: line,
          sequence: logSequence,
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

  const treeRows = () => {
    return buildGroupRows({
      list: appList(),
      groups,
      folded,
    });
  };

  const selectedRow = () => {
    const rows = treeRows();

    selectedIndex = Math.min(selectedIndex, Math.max(0, rows.length - 1));

    return rows[selectedIndex];
  };

  const selectedApp = () => {
    return selectedRow()?.app;
  };

  const logTarget = () => {
    const row = selectedRow();
    const names = logNamesFor(row);

    if (!names) {
      return null;
    }

    return {
      names,
      label: row.kind === 'group' ? row.name : row.app.name,
    };
  };

  const flash = (text, tone = 'info') => {
    isDirty = true;
    message = {
      text,
      tone,
      until: Date.now() + MESSAGE_MS,
    };
  };

  const refresh = async (params = {}) => {
    const { shouldProbe = true } = params;
    const routeCount = routes.length;

    routes = readRoutes();
    apps = readApps();
    groups = readGroups();
    folded = readFoldedGroups();

    if (shouldProbe || routes.length !== routeCount) {
      probe = await probeProxy();
    }

    for (const [name, attempt] of starting) {
      const route = routes.find((candidate) => {
        return candidate.name === name;
      });
      const isUp = isRouteUp(route);

      if (isUp) {
        starting.delete(name);
        flash(`${name} is up`, 'ok');
        continue;
      }

      if (!isAlive(attempt.pid)) {
        starting.delete(name);
        flash(`${name} did not start, its logs say why`, 'warn');
        continue;
      }

      if (Date.now() - attempt.startedAt > START_TIMEOUT_MS) {
        starting.delete(name);
        flash(`${name} is still starting after a minute, check its logs`, 'warn');
      }
    }

    const gitBranches = apps.map((app) => {
      return cachedBranch(app.directory);
    });
    const snapshot = JSON.stringify([routes, apps, gitBranches, groups, folded, probe.state, probe.version, [...starting.keys()], Math.floor(Date.now() / MINUTE_MS), readBorrowStatus(), readShareClients(), readInbox().map((message) => {
      return `${message.id}:${message.status}:${message.isDelivered ? 1 : 0}`;
    })]);

    if (snapshot !== lastSnapshot) {
      lastSnapshot = snapshot;
      isDirty = true;
    }

    pollBorrowRequests();
    pollBorrowEnded();

    if (!isOutdated && codeStamp() !== startedCodeStamp) {
      isOutdated = true;
      isDirty = true;
    }
  };

  const reloadControlCenter = async () => {
    await restartProxy();

    if (typeof process.execve !== 'function') {
      flash('wormhole was updated. Quit with q and run wormhole again', 'warn');
      return;
    }

    process.stdout.write(`${FOCUS_REPORTING_OFF}${CURSOR_SHOW}${ALT_SCREEN_OFF}`);
    process.stdin.setRawMode?.(false);
    process.execve(process.execPath, [process.execPath, ...process.argv.slice(1)], process.env);
  };

  const startApp = (app) => {
    starting.set(app.name, {
      pid: startAppInBackground({
        name: app.name,
        directory: app.directory,
      }),
      startedAt: Date.now(),
    });
    flash(`starting ${app.name}...`);
  };

  const stopApp = async (app) => {
    const pid = app.route?.pid ?? starting.get(app.name)?.pid;

    if (!pid) {
      return;
    }

    starting.delete(app.name);
    flash(`stopping ${app.name}...`);
    stopAppProcess(pid);
    await waitForExit(pid);
    await refresh();

    if (isAlive(pid)) {
      flash(`${app.name} is still shutting down`, 'warn');
      return;
    }

    flash(`${app.name} stopped`, 'ok');
  };

  const toggleApp = async (app) => {
    if (borrowedFromFor(app)) {
      await giveBackApp(app);
      return;
    }

    if (app.status === 'stopped') {
      startApp(app);
      return;
    }

    await stopApp(app);
  };

  const restartApp = async (app) => {
    if (app.status === 'stopped') {
      startApp(app);
      return;
    }

    await stopApp(app);
    startApp(app);
  };

  const openApp = (app) => {
    if (app.status !== 'running') {
      flash(`${app.name} isn't running`, 'warn');
      return;
    }

    if (!app.route.port) {
      flash(`${app.name} isn't listening on a port yet`, 'warn');
      return;
    }

    openBrowser(routeUrl(app.route));
    flash(`opened ${routeUrl(app.route)}`, 'ok');
  };

  const forgetApp = (app) => {
    if (app.status !== 'stopped') {
      flash(`stop ${app.name} before forgetting it`, 'warn');
      return;
    }

    const isConfirmed = pendingForget?.name === app.name && Date.now() < pendingForget.until;

    if (!isConfirmed) {
      pendingForget = {
        name: app.name,
        until: Date.now() + FORGET_CONFIRM_MS,
      };
      flash(`press x again to forget ${app.name}`, 'warn');
      return;
    }

    pendingForget = null;
    removeApp(app.name);
    apps = readApps();
    flash(`forgot ${app.name}. Running pnpm dev in its folder adds it back`, 'ok');
  };

  const toggleGroup = async (row) => {
    if (groupAction(row) === 'stop') {
      for (const member of row.members) {
        if (member.status !== 'stopped') {
          await stopApp(member);
        }
      }

      flash(`${row.name} stopped`, 'ok');
      return;
    }

    const stopped = row.members.filter((member) => {
      return member.status === 'stopped';
    });

    for (const member of stopped) {
      startApp(member);
    }

    flash(`starting ${row.name} (${stopped.length} ${stopped.length === 1 ? 'app' : 'apps'})...`);
  };

  const restartGroup = async (row) => {
    for (const member of row.members) {
      if (member.status !== 'stopped') {
        await stopApp(member);
      }
    }

    for (const member of row.members) {
      startApp(member);
    }

    flash(`restarting ${row.name}...`);
  };

  const openGroup = (row) => {
    const firstApp = row.members.find((member) => {
      return member.status === 'running' && kindFor(member) === 'app';
    });

    if (!firstApp) {
      flash(`no app in ${row.name} is running`, 'warn');
      return;
    }

    openApp(firstApp);
  };

  const forgetGroup = (row) => {
    const confirmKey = `group:${row.name}`;
    const isConfirmed = pendingForget?.name === confirmKey && Date.now() < pendingForget.until;

    if (!isConfirmed) {
      pendingForget = {
        name: confirmKey,
        until: Date.now() + FORGET_CONFIRM_MS,
      };
      flash(`press x again to forget group ${row.name}`, 'warn');
      return;
    }

    pendingForget = null;
    deleteGroup(row.name);
    groups = readGroups();
    folded = readFoldedGroups();
    flash(`forgot group ${row.name}. Its apps stay`, 'ok');
  };

  const foldRow = (row) => {
    toggleFold(row.name);
    folded = readFoldedGroups();
    isDirty = true;
  };

  const handleGroupKey = async (params) => {
    const { key, row } = params;

    if (PICK_KEYS.includes(key)) {
      foldRow(row);
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      await toggleGroup(row);
      return;
    }

    if (RESTART_APP_KEYS.includes(key)) {
      await restartGroup(row);
      return;
    }

    if (OPEN_APP_KEYS.includes(key)) {
      openGroup(row);
      return;
    }

    if (FORGET_KEYS.includes(key)) {
      forgetGroup(row);
    }
  };

  const toggleProxy = async () => {
    if (probe.state === 'other') {
      flash(`port ${PROXY_PORT} is used by another program. Press p to pick another`, 'warn');
      return;
    }

    if (probe.state === 'proxy') {
      flash('stopping the proxy...');
      await stopProxy();
      await refresh();
      flash(`proxy stopped. Apps keep running, but ${shownProxyUrl()} is down until w or the next app start`, 'ok');
      return;
    }

    flash('starting the proxy...');
    await launchProxy();
    await refresh();
    flash('proxy started', 'ok');
  };

  const restartProxy = async () => {
    flash('restarting the proxy...');
    await stopProxy();
    await launchProxy();
    await refresh();
    flash('proxy restarted', 'ok');
  };

  const confirmPort = async () => {
    const port = Number(portInput);

    portInput = null;

    if (!isValidPort(port)) {
      flash('that is not a port number, pick one from 1 to 65535', 'warn');
      return;
    }

    if (port === PROXY_PORT) {
      return;
    }

    flash(`moving the proxy to ${port}...`);
    await moveProxy(port);
    await refresh();
    flash(`proxy moved to ${proxyUrl()}. Update any OAuth allowed URLs to match`, 'ok');
  };

  const toggleShare = () => {
    if (backgroundPid('share')) {
      stopBackground('share');
      flash('stopped sharing', 'ok');
      return;
    }

    const code = createPairingCode();

    saveShareCode(code);
    startBackground({
      kind: 'share',
      scriptPath: SCRIPT_PATH,
      args: ['--code', code],
    });
    flash('sharing. Teammates press b, pick you and type the code from the status box', 'ok');
  };

  const checkNearby = async (name) => {
    const address = await resolveShare(name);

    if (!address || !(await canReach(address))) {
      return null;
    }

    const found = await dns.lookup(address.host, { family: 4 });

    return found.address;
  };

  const openBorrow = () => {
    borrowInput = readLastBorrow();
    nearbyNames = null;

    nearbyAddresses = new Map();

    browseShares().then((names) => {
      const others = names.filter((name) => {
        return name !== shareName();
      });

      nearbyNames = [];
      nearbyChecking = others.length;
      isDirty = true;

      for (const name of others) {
        checkNearby(name).then((ip) => {
          if (ip) {
            nearbyNames.push(name);
            nearbyAddresses.set(name, ip);
          }
        }).catch(() => {
          return null;
        }).finally(() => {
          nearbyChecking -= 1;
          isDirty = true;
        });
      }
    });
  };

  const borrowedNames = () => {
    return routes.filter(isBorrowedRoute).map((route) => {
      return route.name;
    });
  };

  const findBorrowAddress = async (target) => {
    if (isExplicitAddress(target) || await isHostname(target)) {
      return parseShareAddress(target);
    }

    return resolveShare(target);
  };

  const openBorrowPicker = (params) => {
    const { share, address, code } = params;

    if (share.routes.length === 0) {
      flash(`${share.name} has nothing running to borrow`, 'warn');
      return;
    }

    message = null;
    borrowPicker = createBorrowPicker({
      share,
      address,
      code,
      borrowedNames: borrowedNames(),
      localRoutes: routes,
    });
    isDirty = true;
  };

  const setBorrowWaiting = (waiting) => {
    borrowWaiting = waiting;
    isDirty = true;
  };

  const startBorrowFlow = async (target) => {
    borrowAttempt += 1;

    const attempt = borrowAttempt;
    const isCurrent = () => {
      return attempt === borrowAttempt && borrowWaiting !== null;
    };

    setBorrowWaiting({
      target,
      text: `looking for ${target}...`,
    });

    const address = await findBorrowAddress(target);

    if (!isCurrent()) {
      return;
    }

    if (!address) {
      setBorrowWaiting(null);
      flash(`could not find ${target}. Are they sharing (s)?`, 'warn');
      return;
    }

    saveLastBorrow(target);

    const savedKey = readSavedCode(target);

    if (savedKey) {
      setBorrowWaiting({
        target,
        text: `checking in with ${target}...`,
      });

      const share = await listShare({
        address,
        code: savedKey,
      }).catch(() => {
        return null;
      });

      if (!isCurrent()) {
        return;
      }

      if (share) {
        setBorrowWaiting(null);
        openBorrowPicker({
          share,
          address,
          code: savedKey,
        });
        return;
      }

      saveCodeFor({
        target,
        code: '',
      });
    }

    setBorrowWaiting({
      target,
      text: `waiting for ${target} to let you in. They see a prompt in their wormhole`,
    });

    let key = null;
    let problem = null;

    try {
      key = await askToBorrow({
        address,
        name: shareName(),
      });
    } catch (error) {
      problem = error.code === 'ECONNREFUSED' ? `${target} is not sharing right now` : error.message.replace(address.host, target);
    }

    if (!isCurrent()) {
      return;
    }

    if (!key) {
      setBorrowWaiting(null);
      flash(problem, 'warn');
      return;
    }

    saveCodeFor({
      target,
      code: key,
    });

    const share = await listShare({
      address,
      code: key,
    }).catch(() => {
      return null;
    });

    if (share) {
      savePeer({
        name: share.name,
        address,
        key,
      });
    }

    if (!isCurrent()) {
      return;
    }

    setBorrowWaiting(null);

    if (!share) {
      flash(`could not reach ${target}. Are they sharing (s)?`, 'warn');
      return;
    }

    openBorrowPicker({
      share,
      address,
      code: key,
    });
  };

  const confirmBorrow = () => {
    const target = borrowInput.trim() || (nearbyNames?.length === 1 ? nearbyNames[0] : '');

    borrowInput = null;

    if (!target) {
      flash('type a name from the nearby list, or an address like 10.0.10.12', 'warn');
      return;
    }

    startBorrowFlow(target).catch((error) => {
      setBorrowWaiting(null);
      flash(error.message, 'warn');
    });
  };

  const handleBorrowWaitingKey = (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      setBorrowWaiting(null);
      flash('stopped waiting');
    }
  };

  const borrowWaitingRows = () => {
    return [
      '',
      `    ${color.dim('from')}  ${borrowWaiting.target}`,
      '',
      `    ${color.accent('◌')} ${borrowWaiting.text}`,
    ];
  };

  const cleanAddress = (address) => {
    return String(address ?? '').replace(/^::ffff:/, '');
  };

  const pendingApprovals = () => {
    const borrowRequests = backgroundPid('share') ? readBorrowRequests().map((request) => {
      return {
        ...request,
        kind: 'borrow',
      };
    }) : [];
    const messages = readInbox().filter((message) => {
      return message.status === 'pending';
    }).map((message) => {
      return {
        ...message,
        kind: 'message',
        name: message.from,
      };
    });

    return [...borrowRequests, ...messages];
  };

  const pollBorrowRequests = () => {
    const pending = pendingApprovals();

    if (approvalRequest && !pending.some((request) => {
      return request.id === approvalRequest.id;
    })) {
      approvalRequest = null;
      isDirty = true;
    }

    if (!approvalRequest && pending.length > 0) {
      approvalRequest = {
        ...pending[0],
        targets: pending[0].kind === 'message' ? messageTargets(pending[0]) : [],
        cursor: 0,
      };
      isDirty = true;
    }
  };

  const messageTargets = (message) => {
    const agents = readAgents().sort((first, second) => {
      const firstMatches = Boolean(message.repo) && first.repo === message.repo;
      const secondMatches = Boolean(message.repo) && second.repo === message.repo;

      return Number(secondMatches) - Number(firstMatches) || first.folder.localeCompare(second.folder);
    });

    if (agents.length > 0) {
      return agents;
    }

    return [null];
  };

  const approvalOptionCount = () => {
    return approvalRequest.kind === 'message' ? approvalRequest.targets.length + 1 : 2;
  };

  const isDenyChoice = () => {
    return approvalRequest.cursor === approvalOptionCount() - 1;
  };

  const answerMessage = (isAllowed) => {
    const { id, from, targets, cursor } = approvalRequest;
    const target = isAllowed ? targets[cursor] : null;

    updateInboxMessage({
      id,
      changes: {
        status: isAllowed ? 'allowed' : 'denied',
        agentPid: target?.pid ?? null,
      },
    });

    if (!isAllowed) {
      writeOutbox({
        to: from,
        inReplyTo: id,
        isDenied: true,
      });
    }

    const where = target ? `your agent in ${path.basename(target.folder)}` : 'the next agent you open in that repo';

    flash(isAllowed ? `passed ${from}'s message to ${where}. It sees it next time it checks messages` : `declined ${from}'s message`, isAllowed ? 'ok' : 'info');
  };

  const answerApproval = (isAllowed) => {
    if (approvalRequest.kind === 'message') {
      answerMessage(isAllowed);
      approvalRequest = null;
      return;
    }

    answerBorrowRequest({
      id: approvalRequest.id,
      isAllowed,
    });
    flash(isAllowed ? `let ${approvalRequest.name} in` : `turned ${approvalRequest.name} away`, isAllowed ? 'ok' : 'info');
    approvalRequest = null;
  };

  const handleApprovalKey = (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      answerApproval(false);
      return;
    }

    const count = approvalOptionCount();

    if (UP_KEYS.includes(key)) {
      approvalRequest.cursor = (approvalRequest.cursor - 1 + count) % count;
      return;
    }

    if (DOWN_KEYS.includes(key)) {
      approvalRequest.cursor = (approvalRequest.cursor + 1) % count;
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      answerApproval(!isDenyChoice());
    }
  };

  const approvalChoice = (params) => {
    const { label, index } = params;

    return approvalRequest.cursor === index ? `  ${color.accent('▸')} ${color.bold(color.accent(label))}` : `    ${color.dim(label)}`;
  };

  const messageApprovalRows = (params) => {
    const { columns, height } = params;

    const textWidth = Math.max(1, columns - MESSAGE_INDENT * 2);
    const textRows = approvalRequest.text.split('\n').flatMap((line) => {
      return wrapToWidth({
        text: line,
        width: textWidth,
        maxRows: Infinity,
      });
    });
    const about = approvalRequest.repo ? color.dim(`  about ${approvalRequest.repo}`) : '';
    const header = ['', `    ${color.accent('✉')} ${color.bold(approvalRequest.from)}${color.dim("'s agent")} ${color.dim(`(${cleanAddress(approvalRequest.address)})`)} says:${about}`, ''];
    const { repo, targets } = approvalRequest;
    const folderWidth = Math.max(0, ...targets.map((target) => {
      return target ? path.basename(target.folder).length : 0;
    }));
    const targetChoices = targets.map((target, index) => {
      if (!target) {
        return approvalChoice({
          label: `allow, for the next agent I open${repo ? ` in ${repo}` : ''}`,
          index,
        });
      }

      const isSameRepo = Boolean(repo) && target.repo === repo;
      const branch = cachedBranch(target.folder) ?? '';
      const lead = index === 0 ? 'allow, pass to' : '              ';

      return approvalChoice({
        label: `${lead}  ${path.basename(target.folder).padEnd(folderWidth)}  ${branch}${isSameRepo ? '   same repo' : ''}`,
        index,
      });
    });
    const footer = [
      '',
      ...targetChoices,
      approvalChoice({
        label: 'deny',
        index: targets.length,
      }),
    ];
    const room = Math.max(1, height - header.length - footer.length - 1);
    const shown = textRows.slice(0, room);
    const hiddenCount = textRows.length - shown.length;
    const hiddenNote = hiddenCount > 0 ? [`    ${color.yellow(`+${hiddenCount} more lines don't fit. Make the terminal taller to read it all before allowing`)}`] : [];

    return [...header, ...shown.map((row) => {
      return `    ${row}`;
    }), ...hiddenNote, ...footer];
  };

  const approvalRows = (params) => {
    if (approvalRequest.kind === 'message') {
      return messageApprovalRows(params);
    }

    return [
      '',
      `    ${color.bold(approvalRequest.name)} ${color.dim(`(${cleanAddress(approvalRequest.address)})`)} wants to connect: borrow your running apps and message your agent`,
      '',
      approvalChoice({
        label: 'allow',
        index: 0,
      }),
      approvalChoice({
        label: 'deny',
        index: 1,
      }),
      '',
      `    ${color.dim('once allowed, they can reach your running apps and send messages you approve one by one, until you stop sharing')}`,
    ];
  };

  const pollBorrowEnded = () => {
    const ended = readBorrowEnded();

    if (ended) {
      flash(ended.reason, 'warn');
    }
  };

  const applyBorrow = async (params) => {
    const { address, code, fromName, names } = params;

    const runningPid = backgroundPid('borrow');

    if (runningPid) {
      stopBackground('borrow');
      await waitForExit(runningPid);
    }

    if (names.length === 0) {
      await refresh();
      flash(runningPid ? `gave back ${fromName}'s apps` : 'nothing picked', 'ok');
      return;
    }

    const addressText = `${address.host}:${address.port}`;

    saveBorrow({
      address: addressText,
      fromName,
      code,
    });
    startBackground({
      kind: 'borrow',
      scriptPath: SCRIPT_PATH,
      args: [addressText, ...names, '--code', code],
    });
    flash(`borrowing ${names.length} from ${fromName}...`);
    await sleep(BORROW_SETTLE_MS);
    await refresh();

    if (!backgroundPid('borrow')) {
      flash(`could not borrow from ${fromName}. See ~/.wormhole/borrow.log`, 'warn');
      return;
    }

    flash(`borrowing ${names.join(', ')} from ${fromName}`, 'ok');
  };

  const handleBorrowPickerKey = async (key) => {
    const action = borrowPicker.handleKey(key);

    if (action === 'cancel') {
      borrowPicker = null;
      return;
    }

    if (action === 'save') {
      const { address, code, shareName: fromName } = borrowPicker;
      const names = borrowPicker.picked();
      const toStop = borrowPicker.stopsYours();

      borrowPicker = null;

      for (const name of toStop) {
        const yours = appList().find((listed) => {
          return listed.name === name;
        });

        if (yours) {
          await stopApp(yours);
        }
      }

      await applyBorrow({
        address,
        code,
        fromName,
        names,
      });
    }
  };

  const giveBackApp = async (app) => {
    const remaining = borrowedNames().filter((name) => {
      return name !== app.name;
    });
    const savedAddress = readBorrowAddress();

    if (remaining.length > 0 && !savedAddress) {
      flash('press b to change what you borrow', 'warn');
      return;
    }

    await applyBorrow({
      address: savedAddress ? parseShareAddress(savedAddress) : null,
      code: readBorrowCode(),
      fromName: borrowedFromFor(app),
      names: remaining,
    });
  };

  const borrowRows = () => {
    const rows = ['', `    ${color.dim('from')}  ${borrowInput}${color.accent(TYPEWRITER_CURSOR)}`, '', `    ${color.dim('nearby on this wifi')}`];

    const isLooking = nearbyNames === null || (nearbyNames.length === 0 && nearbyChecking > 0);

    if (isLooking) {
      rows.push(`      ${color.dim('looking...')}`);
    } else if (nearbyNames.length === 0) {
      rows.push(`      ${color.dim('nobody is sharing here. On the VPN, type their address (they see it when they press s)')}`);
    }

    const nameWidth = Math.max(0, ...(nearbyNames ?? []).map((name) => {
      return name.length;
    }));

    for (const name of nearbyNames ?? []) {
      const isPicked = name === borrowInput;
      const paddedName = name.padEnd(nameWidth);
      const address = color.dim(nearbyAddresses.get(name) ?? '');

      rows.push(isPicked ? `    ${color.accent('❯')} ${color.bold(paddedName)}  ${address}` : `      ${paddedName}  ${address}`);
    }

    rows.push('', `    ${color.dim('you')}  ${shareName()}  ${color.dim(shareAddresses().join(', ') || 'not on a network')}`);

    return rows;
  };

  const handleBorrowKey = async (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      borrowInput = null;
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      await confirmBorrow();
      return;
    }

    const step = DOWN_ARROW_KEYS.includes(key) || TAB_KEYS.includes(key) ? 1 : (UP_ARROW_KEYS.includes(key) ? -1 : 0);

    if (step !== 0 && nearbyNames?.length > 0) {
      const index = nearbyNames.indexOf(borrowInput);
      const nextIndex = index === -1 && step === -1 ? nearbyNames.length - 1 : index + step;

      borrowInput = nearbyNames[(nextIndex + nearbyNames.length) % nearbyNames.length];
      return;
    }

    if (BACKSPACE_KEYS.includes(key)) {
      borrowInput = borrowInput.slice(0, -1);
      return;
    }

    const isTyped = !key.startsWith('\x1b') && !/[\x00-\x1f\x7f]/.test(key);

    if (isTyped) {
      borrowInput += key;
    }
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

  const appRows = (params) => {
    const { list, width } = params;

    const inside = width - 2 - BOX_INSIDE_MARGIN * 2;

    return stackRows({
      rows: treeRows(),
      list,
      selectedIndex,
    }).map((row, index) => {
      return index === selectedIndex ? color.selected(padToWidth(row.replace(/^ {1,2}/, ''), inside)) : row;
    });
  };



  const statusLine = (hasMessage) => {
    if (portInput !== null) {
      return `  ${color.bold('new port')} ${portInput}${color.accent('_')}`;
    }

    if (!hasMessage) {
      return '';
    }

    if (message.tone === 'ok') {
      return `  ${color.green('✓')} ${message.text}`;
    }

    if (message.tone === 'warn') {
      return `  ${color.yellow(`! ${message.text}`)}`;
    }

    return `  ${color.dim(message.text)}`;
  };

  const logTitle = () => {
    const back = logsBack();

    if (showLogs && back > 0) {
      return `${color.bold(color.accent('logs'))} ${color.yellow(`[paused, ${back} lines back]`)}`;
    }

    if (!showLogs) {
      return `${color.bold(color.accent('logs'))} ${color.dim('[hidden]')}`;
    }

    const target = logTarget();

    if (logMode === 'selected' && target) {
      return `${color.bold(color.accent('logs'))} ${color.dim(`[${target.label}]`)}`;
    }

    return `${color.bold(color.accent('logs'))} ${color.dim('[all]')}`;
  };

  const statusHint = () => {
    const isSharing = Boolean(backgroundPid('share'));
    const keys = [
      isOutdated ? 'u: reload' : '',
      probe.state === 'proxy' ? 'w: stop' : 'w: start',
      isSharing ? 's: stop sharing' : 's: share',
      isSharing ? 'i: copy invite' : '',
      backgroundPid('borrow') ? 'b: change' : 'b: borrow',
    ].filter(Boolean);

    return color.faint(keys.join('   '));
  };

  const copyInvite = () => {
    if (!backgroundPid('share')) {
      flash('press s to share first', 'warn');
      return;
    }

    const invite = `wormhole borrow ${shareAddresses()[0] ?? shareName()} --code ${readShareCode()}`;

    try {
      execFileSync('pbcopy', {
        input: invite,
      });
      flash(`copied: ${invite}`, 'ok');
    } catch {
      flash(`send them: ${invite}`, 'ok');
    }
  };

  const logHint = () => {
    const hasBody = scanPicker || scanFolderInput !== null || borrowInput !== null || borrowWaiting !== null || approvalRequest || borrowPicker || groupPicker || groupNameInput !== null || showHelp;

    if (hasBody) {
      return '';
    }

    if (!showLogs) {
      return color.faint('l: show');
    }

    if (logsBack() > 0) {
      return color.faint('→: newer   g: live   c: clear');
    }

    const oneLabel = selectedRow()?.kind === 'group' ? 'this group' : 'one app';

    return color.faint(`tab: ${logMode === 'all' ? oneLabel : 'all'}   ← →: scroll   c: clear`);
  };

  const shownLogs = (params) => {
    const { list } = params;

    const stackNames = new Set(list.map((listed) => {
      return listed.name;
    }));

    const targetNames = logTarget()?.names ?? [];

    return logBuffer.filter((entry) => {
      const isShown = logMode === 'all' || targetNames.includes(entry.name);

      return isShown && stackNames.has(entry.name);
    });
  };

  const anchorIndex = (entries) => {
    if (logAnchor === null) {
      return entries.length - 1;
    }

    return entries.findLastIndex((entry) => {
      return entry.sequence <= logAnchor;
    });
  };

  const wrapEntry = (entry) => {
    return wrapToWidth({
      text: entry.text,
      width: logTextWidth,
      maxRows: LIVE_LOG_ENTRY_MAX_ROWS,
    });
  };

  const firstFullAnchor = (entries) => {
    let rowTotal = 0;

    return entries.findIndex((entry) => {
      rowTotal += wrapEntry(entry).length;

      return rowTotal >= logRows;
    });
  };

  const scrollLogs = (params) => {
    const { direction, isPage } = params;

    const entries = shownLogs({
      list: appList(),
    });
    const lowestAnchor = firstFullAnchor(entries);

    if (lowestAnchor === -1 || lowestAnchor === entries.length - 1) {
      logAnchor = null;
      return;
    }

    const step = isPage ? Math.max(1, Math.floor(logRows / 2)) : 1;
    const target = anchorIndex(entries) + direction * step;

    if (target >= entries.length - 1) {
      logAnchor = null;
      return;
    }

    logAnchor = entries[Math.max(lowestAnchor, target)].sequence;
    showLogs = true;
  };

  const logsBack = () => {
    if (logAnchor === null) {
      return 0;
    }

    const entries = shownLogs({
      list: appList(),
    });

    return entries.length - 1 - anchorIndex(entries);
  };

  const logLines = (params) => {
    const {
      rowCount,
      columns,
      list,
    } = params;

    if (rowCount <= 0 || !showLogs) {
      return [];
    }

    logRows = rowCount;

    const selectedBorrowed = logMode === 'selected' ? selectedApp() : null;
    const borrowedFrom = selectedBorrowed ? borrowedFromFor(selectedBorrowed) : null;

    if (borrowedFrom) {
      return ['', `  ${color.dim(`${selectedBorrowed.name} runs on ${borrowedFrom}'s machine, so its logs are there.`)}`];
    }

    const entries = shownLogs({
      list,
    });
    const end = anchorIndex(entries) + 1;
    const candidates = entries.slice(Math.max(0, end - rowCount), end);

    const width = Math.max(0, ...candidates.map((entry) => {
      return entry.name.length;
    }));
    logTextWidth = Math.max(0, columns - width - LIVE_LOG_PREFIX_EXTRA);
    const continuation = `  ${' '.repeat(width)} ${color.dim('│')}`;
    const rows = [];

    for (const entry of candidates.toReversed()) {
      if (rows.length >= rowCount) {
        break;
      }

      const listIndex = list.findIndex((listed) => {
        return listed.name === entry.name;
      });
      const prefix = prefixFor({
        name: entry.name,
        colorIndex: listIndex === -1 ? entry.colorIndex : listIndex,
        width,
      });
      const wrapped = wrapEntry(entry).map((row, index) => {
        return `${index === 0 ? `  ${prefix}` : continuation} ${row}`;
      });

      rows.unshift(...wrapped);
    }

    return rows.slice(-rowCount);
  };

  const bodyTitle = (app) => {
    if (groupNameInput !== null) {
      return `  ${color.bold(color.accent('group name'))}`;
    }

    if (groupPicker) {
      return `  ${color.bold(color.accent('edit group'))} ${color.bold(groupPicker.name())}`;
    }

    if (scanPicker) {
      return `  ${color.bold(color.accent('add apps and services'))}  ${color.dim('2/2')}`;
    }

    if (scanFolderInput !== null) {
      return `  ${color.bold(color.accent('add apps and services'))}  ${color.dim('1/2')}`;
    }

    if (borrowInput !== null) {
      return `  ${color.bold(color.accent("borrow a teammate's stack"))}  ${color.dim('1/3')}`;
    }

    if (approvalRequest) {
      return `  ${color.bold(color.accent(approvalRequest.kind === 'message' ? 'message for your agent' : 'connect request'))}`;
    }

    if (borrowWaiting !== null) {
      return `  ${color.bold(color.accent("borrow a teammate's stack"))}  ${color.dim('2/3')}`;
    }

    if (borrowPicker) {
      return `  ${color.bold(color.accent("borrow a teammate's stack"))}  ${color.dim('3/3')}`;
    }

    if (showHelp) {
      return `  ${color.bold(color.accent('keys'))}`;
    }

    return logTitle();
  };

  const helpRows = () => {
    return HELP_LINES.map(([keys, action]) => {
      return `  ${color.bold(keys.padEnd(14))} ${action}`;
    });
  };

  const typedCaptions = () => {
    const typed = Math.floor((bannerSeconds / TYPEWRITER_SECONDS) * TAGLINE.length);

    if (typed >= TAGLINE.length) {
      return liveCaptions;
    }

    const shown = `${TAGLINE.slice(0, typed)}${color.accent(TYPEWRITER_CURSOR)}`;

    return {
      ...liveCaptions,
      [SPIRAL_CENTER_ROW]: `${shown}${' '.repeat(TAGLINE.length - typed - 1)}`,
    };
  };

  const nextBannerFrame = () => {
    const now = performance.now();
    const frameDelta = Math.min((now - lastFrameAt) / 1000, MAX_BANNER_STEP_SECONDS);

    lastFrameAt = now;
    bannerSeconds += frameDelta;

    const isLive = probe.state === 'proxy';
    const step = frameDelta / IGNITE_SECONDS;

    liveness ??= isLive ? 1 : 0;
    liveness = isLive ? Math.min(1, liveness + step) : Math.max(0, liveness - step);

    const eased = liveness * liveness * (3 - 2 * liveness);
    const redPulse = Math.sin((Math.PI * bannerSeconds) / RED_GLOW_SECONDS) ** 2;

    galaxySeconds += frameDelta * (DORMANT_SPEED + (1 - DORMANT_SPEED) * eased);

    const grayness = Math.round((1 - eased) * ORBIT_GRAY_STEPS) / ORBIT_GRAY_STEPS;
    const shownOrbiters = grayness === 0 ? orbiters : orbiters.map((orbiter) => {
      return {
        ...orbiter,
        rgb: orbiter.rgb.map((value, channel) => {
          return Math.round(value + (DORMANT_ORBIT_RGB[channel] - value) * grayness);
        }),
      };
    });

    return galaxy.renderFrame({
      time: bannerSeconds,
      galaxyTime: galaxySeconds,
      light: DORMANT_LIGHT + (1 - DORMANT_LIGHT) * eased,
      glow: probe.state === 'other' ? redPulse * RED_GLOW_STRENGTH * (1 - eased) : 0,
      delta: frameDelta,
      captions: typedCaptions(),
      orbiters: shownOrbiters,
      gap: BANNER_GAP,
      width: boxWidthFor(process.stdout.columns ?? LIVE_FALLBACK_COLUMNS),
      colorMode: bannerColorMode,
    });
  };

  const partsOf = (cell) => {
    if (!cellParts.has(cell)) {
      const [, prefix = '', text] = cell.match(CELL_PARTS) ?? [];

      cellParts.set(cell, {
        prefix,
        text: text ?? cell,
        isVisible: (text ?? cell).trim() !== '',
      });
    }

    return cellParts.get(cell);
  };

  const createPatchWriter = () => {
    const lastColumn = (process.stdout.columns ?? LIVE_FALLBACK_COLUMNS) - 1 - BANNER_INDENT.length;
    let text = '';
    let currentColor = null;
    let nextIndex = -1;
    const written = new Set();

    const canBridge = (params) => {
      const { index, columns, source } = params;

      const isSameRow = Math.floor(nextIndex / columns) === Math.floor(index / columns);
      const gap = index - nextIndex;

      const isRowStart = nextIndex % columns === 0;

      if (!source || nextIndex < 0 || isRowStart || !isSameRow || gap <= 0 || gap > MAX_PATCH_BRIDGE) {
        return false;
      }

      for (let between = nextIndex; between < index; between++) {
        const parts = source[between] === '' ? null : partsOf(source[between]);

        if (!parts || (parts.isVisible && parts.prefix !== currentColor)) {
          return false;
        }
      }

      return true;
    };

    const add = (index, cell, columns, source) => {
      const column = index % columns;

      if (column >= lastColumn || cell === '') {
        return false;
      }

      if (canBridge({
        index,
        columns,
        source,
      })) {
        for (let between = nextIndex; between < index; between++) {
          text += partsOf(source[between]).text;
          written.add(between);
        }

        nextIndex = index;
      }

      if (index !== nextIndex || column === 0) {
        text += `\x1b[${bannerTopRow + Math.floor(index / columns)};${BANNER_INDENT.length + column + 1}H`;
      }

      const parts = partsOf(cell);

      if (parts.isVisible && parts.prefix !== currentColor) {
        text += parts.prefix || COLOR_RESET;
        currentColor = parts.prefix;
      }

      text += parts.text;
      written.add(index);
      nextIndex = index + 1;

      return true;
    };

    const finish = () => {
      return text ? `${text}${COLOR_RESET}` : '';
    };

    return {
      add,
      finish,
      written,
    };
  };

  const basePatch = (params) => {
    const { from, to, columns } = params;

    const writer = createPatchWriter();

    for (let index = 0; index < to.length; index++) {
      if (to[index] !== from[index]) {
        writer.add(index, to[index], columns, to);
      }
    }

    return {
      bytes: Buffer.from(writer.finish()),
      touched: writer.written,
    };
  };

  const cachedBasePatch = (frame) => {
    const canCache = frame.isStable && previousFrame.isStable;
    const cached = canCache ? patchCache.get(previousFrame.base)?.get(frame.base) : null;

    if (cached) {
      return cached;
    }

    const patch = basePatch({
      from: previousFrame.base,
      to: frame.base,
      columns: frame.columns,
    });

    if (canCache) {
      if (!patchCache.has(previousFrame.base)) {
        patchCache.set(previousFrame.base, new Map());
      }

      patchCache.get(previousFrame.base).set(frame.base, patch);
    }

    return patch;
  };

  const applyBannerFrame = (frame) => {
    const isSameBase = frame.base === previousFrame.base;
    const patch = isSameBase ? null : cachedBasePatch(frame);
    const touched = patch?.touched;
    const writer = createPatchWriter();

    for (const index of previousFrame.overlay.keys()) {
      if (!frame.overlay.has(index) && !touched?.has(index)) {
        writer.add(index, frame.base[index], frame.columns);
      }
    }

    for (const [index, cell] of frame.overlay) {
      if (previousFrame.overlay.get(index) !== cell || touched?.has(index)) {
        writer.add(index, cell, frame.columns);
      }
    }

    const overlayText = writer.finish();

    process.stdout.cork();

    if (patch?.bytes.length) {
      process.stdout.write(patch.bytes);
    }

    if (overlayText) {
      process.stdout.write(overlayText);
    }

    process.stdout.uncork();

    previousFrame = frame;
  };

  const frameRows = (frame) => {
    return Array.from({ length: frame.base.length / frame.columns }, (unused, row) => {
      let line = '';

      for (let column = 0; column < frame.columns; column++) {
        const index = row * frame.columns + column;

        line += frame.overlay.get(index) ?? frame.base[index];
      }

      return line;
    });
  };

  const footerKeys = () => {
    if (groupNameInput !== null) {
      return GROUP_NAME_FOOTER_KEYS;
    }

    if (groupPicker) {
      return GROUP_PICKER_FOOTER_KEYS;
    }

    if (scanPicker) {
      return SCAN_FOOTER_KEYS;
    }

    if (scanFolderInput !== null) {
      return FOLDER_FOOTER_KEYS;
    }

    if (portInput !== null) {
      return PORT_FOOTER_KEYS;
    }

    if (borrowInput !== null) {
      return BORROW_FOOTER_KEYS;
    }

    if (approvalRequest) {
      return APPROVAL_FOOTER_KEYS;
    }

    if (borrowWaiting !== null) {
      return BORROW_WAITING_FOOTER_KEYS;
    }

    if (borrowPicker) {
      return BORROW_PICKER_FOOTER_KEYS;
    }

    const row = selectedRow();

    if (row?.kind === 'group') {
      return [['enter', groupAction(row) === 'stop' ? 'stop group' : 'start group'], ['space', 'fold'], ['r', 'restart group'], ['e', 'edit group'], ['x x', 'forget'], ['?', 'more'], ['q', 'quit']];
    }

    return FOOTER_KEYS;
  };

  const bodyFor = (params) => {
    const {
      bodyRows,
      app,
      columns,
      list,
    } = params;

    if (groupNameInput !== null) {
      return ['', `    ${color.dim('group name')}  ${groupNameInput}${color.accent(TYPEWRITER_CURSOR)}`];
    }

    if (groupPicker) {
      return groupPicker.rows(Math.max(0, bodyRows)).slice(0, Math.max(0, bodyRows));
    }

    if (scanPicker) {
      return scanPicker.rows(Math.max(0, bodyRows)).slice(0, Math.max(0, bodyRows));
    }

    if (scanFolderInput !== null) {
      return ['', `    ${color.dim('repos folder')}  ${scanFolderInput}${color.accent(TYPEWRITER_CURSOR)}`];
    }

    if (borrowInput !== null) {
      return borrowRows().slice(0, Math.max(0, bodyRows));
    }

    if (approvalRequest) {
      return approvalRows({
        columns,
        height: Math.max(0, bodyRows),
      }).slice(0, Math.max(0, bodyRows));
    }

    if (borrowWaiting !== null) {
      return borrowWaitingRows().slice(0, Math.max(0, bodyRows));
    }

    if (borrowPicker) {
      return borrowPicker.rows(Math.max(0, bodyRows)).slice(0, Math.max(0, bodyRows));
    }

    if (showHelp) {
      return helpRows().slice(0, Math.max(0, bodyRows));
    }

    return logLines({
      rowCount: bodyRows,
      columns,
      list,
    });
  };

  const draw = () => {
    isDirty = false;

    const list = appList();
    const app = selectedApp();
    const columns = process.stdout.columns ?? LIVE_FALLBACK_COLUMNS;

    orbiters = list.flatMap((listed, index) => {
      return listed.status === 'running' ? [{
        name: listed.name,
        rgb: appRgb(index),
      }] : [];
    });
    const hasMessage = message && Date.now() < message.until;
    const frame = nextBannerFrame();

    wasShowingMessage = Boolean(hasMessage);

    const rows = process.stdout.rows ?? LIVE_FALLBACK_ROWS;
    const boxWidth = boxWidthFor(columns);
    const banner = [
      ...Array(LIVE_TOP_PADDING_ROWS).fill(''),
      ...frameRows(frame).map((row) => {
        return `${BANNER_INDENT}${row}`;
      }),
    ];
    const compactHeader = ['', `  ${color.bold('w o r m h o l e')}  ${color.dim(TAGLINE)}`];
    const footer = [statusLine(hasMessage), ...footerLines({
      keys: footerKeys(),
      width: columns - 1,
    })];
    const isCollapsed = !showLogs && !scanPicker && scanFolderInput === null && borrowInput === null && borrowWaiting === null && !approvalRequest && !borrowPicker && !groupPicker && groupNameInput === null && !showHelp;
    const logRoom = isCollapsed ? 0 : LIVE_MIN_LOG_ROWS;
    const updateLines = isOutdated ? [color.yellow('◐ wormhole was updated, press u to reload')] : [];
    const statusLines = [...updateLines, proxyStateText({
      probe,
      runningCount: list.filter((listed) => {
        return listed.status === 'running';
      }).length,
      total: list.length,
    }), ...shareStateLines()];
    const statusBoxRows = statusLines.length + 2;
    const stackRoom = rows - footer.length - compactHeader.length - STACK_CHROME_ROWS - statusBoxRows - logRoom;
    const bodyTop = boxTop({
      title: bodyTitle(app),
      width: boxWidth,
    });
    const details = [
      '',
      ...boxed({
        title: color.bold(color.accent('status')),
        lines: statusLines,
        width: boxWidth,
      }),
      boxBottom(boxWidth, statusHint()),
      ...boxed({
        title: color.bold(color.accent('stack')),
        lines: windowRows({
          lines: appRows({
            list,
            width: boxWidth,
          }),
          room: stackRoom,
          focus: selectedIndex,
        }),
        width: boxWidth,
      }),
      boxBottom(boxWidth),
      ...(isCollapsed ? [] : [bodyTop]),
    ];
    const fitsBanner = rows - banner.length - details.length - footer.length - 1 >= logRoom;
    const top = [...(fitsBanner ? banner : compactHeader), ...details];

    bannerTopRow = fitsBanner ? LIVE_TOP_PADDING_ROWS + 1 : -1;
    const bodyRows = rows - top.length - footer.length - 1;
    const body = bodyFor({
      bodyRows,
      app,
      columns: columns - BOX_INDENT.length * 2 - 2,
      list,
    });
    const padding = Array(Math.max(0, bodyRows - body.length)).fill('');
    const boxedBody = [...body, ...padding].map((line) => {
      return boxRow({
        line,
        width: boxWidth,
      });
    });
    const collapsed = [...padding, collapsedBar({
      title: bodyTitle(app),
      hint: logHint(),
      width: boxWidth,
    })];
    const middle = isCollapsed ? collapsed : [...boxedBody, boxBottom(boxWidth, logHint())];
    const lines = [...top, ...middle, ...footer].slice(-rows).map((line) => {
      return fitToWidth(line, columns - 1);
    });

    const isNewLayout = lines.length !== previousLines.length || columns !== previousColumns;
    const canPatchBanner = !isNewLayout && fitsBanner && previousFitsBanner && previousFrame && previousFrame.columns === frame.columns;

    if (isNewLayout) {
      patchCache = new Map();
      process.stdout.write(`${CURSOR_HOME}${lines.join(`${CLEAR_LINE_END}\n`)}${CLEAR_LINE_END}${CLEAR_SCREEN_END}`);
    } else {
      const changed = lines.map((line, index) => {
        const isBannerLine = canPatchBanner && index >= LIVE_TOP_PADDING_ROWS && index < banner.length;

        if (isBannerLine || line === previousLines[index]) {
          return '';
        }

        return `\x1b[${index + 1};1H${line}${CLEAR_LINE_END}`;
      });

      process.stdout.write(changed.join(''));
    }

    if (canPatchBanner) {
      applyBannerFrame(frame);
    }

    previousFrame = frame;
    previousFitsBanner = fitsBanner;
    previousLines = lines;
    previousColumns = columns;
  };

  const patchBanner = () => {
    applyBannerFrame(nextBannerFrame());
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

    if (bannerTopRow > 0) {
      patchBanner();
    }
  };

  const quit = () => {
    process.exit(0);
  };

  const moveSelection = (step) => {
    const count = treeRows().length;

    if (count === 0) {
      return;
    }

    selectedIndex = (selectedIndex + step + count) % count;

    if (logMode === 'selected') {
      logAnchor = null;
    }
  };

  const openScan = () => {
    scanFolderInput = shortenHome(guessScanFolder(apps));
  };

  const runScan = () => {
    const folder = expandHome(scanFolderInput.trim() || '.');

    if (!isFolder(folder)) {
      flash(`${shortenHome(folder)} is not a folder`, 'warn');
      return;
    }

    const picker = createScanPicker({
      roots: [folder],
      apps,
    });

    scanFolderInput = null;
    saveScanFolder(folder);

    if (picker.isEmpty) {
      flash(`nothing new in ${shortenHome(folder)}. Press a to try another folder`, 'warn');
      return;
    }

    scanPicker = picker;
  };

  const handleScanFolderKey = (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      scanFolderInput = null;
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      runScan();
      return;
    }

    if (TAB_KEYS.includes(key)) {
      scanFolderInput = completeFolder(scanFolderInput);
      return;
    }

    if (BACKSPACE_KEYS.includes(key)) {
      scanFolderInput = scanFolderInput.slice(0, -1);
      return;
    }

    const isTyped = !key.startsWith('\x1b') && !/[\x00-\x1f\x7f]/.test(key);

    if (isTyped) {
      scanFolderInput += key;
    }
  };

  const appNames = () => {
    return apps.map((app) => {
      return app.name;
    });
  };

  const openGroupPicker = (params) => {
    const { name, members, isExisting } = params;

    groupOriginalName = isExisting ? name : null;
    groupPicker = createGroupPicker({
      name,
      members,
      apps: appList(),
    });
  };

  const nameProblem = (name) => {
    if (!name) {
      return 'type a name for the group';
    }

    if (appNames().includes(name)) {
      return `${name} is an app name, pick another`;
    }

    const isOwnName = name === groupPicker?.name() || name === groupOriginalName;
    const isOtherGroup = !isOwnName && groups.some((group) => {
      return group.name === name;
    });

    if (isOtherGroup) {
      return `there is already a group named ${name}`;
    }

    return null;
  };

  const confirmGroupName = () => {
    const name = groupNameInput.trim();
    const problem = nameProblem(name);

    if (problem) {
      flash(problem, 'warn');
      return;
    }

    groupNameInput = null;

    if (groupPicker) {
      groupPicker.rename(name);
      return;
    }

    openGroupPicker({
      name,
      members: [],
      isExisting: false,
    });
  };

  const handleGroupNameKey = (key) => {
    if (ESCAPE_KEYS.includes(key)) {
      groupNameInput = null;
      return;
    }

    if (ENTER_KEYS.includes(key)) {
      confirmGroupName();
      return;
    }

    if (BACKSPACE_KEYS.includes(key)) {
      groupNameInput = groupNameInput.slice(0, -1);
      return;
    }

    const isTyped = !key.startsWith('\x1b') && !/[\x00-\x1f\x7f]/.test(key);

    if (isTyped) {
      groupNameInput += key;
    }
  };

  const saveGroupPicker = () => {
    const name = groupPicker.name();
    const picked = groupPicker.picked();

    if (groupOriginalName && groupOriginalName !== name) {
      renameGroup({
        from: groupOriginalName,
        to: name,
        appNames: appNames(),
      });
    }

    saveGroup({
      name,
      apps: picked,
      appNames: appNames(),
    });
    groupPicker = null;
    groupOriginalName = null;
    groups = readGroups();
    folded = readFoldedGroups();

    if (picked.length === 0) {
      flash(`deleted group ${name}`, 'ok');
      return;
    }

    selectedIndex = Math.max(0, treeRows().findIndex((row) => {
      return row.kind === 'group' && row.name === name;
    }));
    flash(`${name}: ${picked.length} ${picked.length === 1 ? 'app' : 'apps'}. Press enter to start them`, 'ok');
  };

  const handleGroupPickerKey = (key) => {
    const action = groupPicker.handleKey(key);

    if (action === 'cancel') {
      groupPicker = null;
      groupOriginalName = null;
      return;
    }

    if (action === 'rename') {
      groupNameInput = groupPicker.name();
      return;
    }

    if (action === 'save') {
      saveGroupPicker();
    }
  };

  const handleScanKey = (key) => {
    const action = scanPicker.handleKey(key);

    if (action === 'cancel') {
      scanPicker = null;
    }

    if (action === 'add') {
      const added = scanPicker.addChosen();

      scanPicker = null;
      apps = readApps();

      if (added.length > 0) {
        selectedIndex = Math.max(0, treeRows().findIndex((row) => {
          return row.app?.name === added[0].name;
        }));
        flash(`added ${added.length}. Press enter to start ${added[0].name}`, 'ok');
      }
    }
  };

  const clearLogs = () => {
    const target = logTarget();
    const isSelectedOnly = logMode === 'selected' && target;
    const kept = logBuffer.filter((entry) => {
      return isSelectedOnly && !target.names.includes(entry.name);
    });

    logBuffer.splice(0, logBuffer.length, ...kept);
    logAnchor = null;
    flash(isSelectedOnly ? `cleared ${target.label} logs` : 'cleared logs', 'ok');
  };

  const logScrollFor = (key) => {
    if (LOG_LINE_BACK_KEYS.includes(key) || LOG_PAGE_BACK_KEYS.includes(key)) {
      return {
        direction: -1,
        isPage: LOG_PAGE_BACK_KEYS.includes(key),
      };
    }

    if (LOG_LINE_FORWARD_KEYS.includes(key) || LOG_PAGE_FORWARD_KEYS.includes(key)) {
      return {
        direction: 1,
        isPage: LOG_PAGE_FORWARD_KEYS.includes(key),
      };
    }

    return null;
  };

  const handleKey = async (key) => {
    const app = selectedApp();

    if (approvalRequest) {
      handleApprovalKey(key);
      return;
    }

    if (groupNameInput !== null) {
      handleGroupNameKey(key);
      return;
    }

    if (groupPicker) {
      handleGroupPickerKey(key);
      return;
    }

    if (scanPicker) {
      handleScanKey(key);
      return;
    }

    if (scanFolderInput !== null) {
      handleScanFolderKey(key);
      return;
    }

    if (portInput !== null) {
      await handlePortKey(key);
      return;
    }

    if (borrowInput !== null) {
      await handleBorrowKey(key);
      return;
    }

    if (borrowWaiting !== null) {
      handleBorrowWaitingKey(key);
      return;
    }

    if (borrowPicker) {
      await handleBorrowPickerKey(key);
      return;
    }

    if (SHARE_KEYS.includes(key)) {
      toggleShare();
      return;
    }

    if (BORROW_KEYS.includes(key)) {
      openBorrow();
      return;
    }

    if (PORT_KEYS.includes(key)) {
      if (PORT_FROM_ENVIRONMENT) {
        flash(portLockedMessage(), 'warn');
        return;
      }

      portInput = '';
      return;
    }

    if (QUIT_KEYS.includes(key)) {
      quit();
      return;
    }

    if (SCAN_KEYS.includes(key)) {
      openScan();
      return;
    }

    if (HELP_KEYS.includes(key)) {
      showHelp = !showHelp;
      return;
    }

    if (ESCAPE_KEYS.includes(key)) {
      showHelp = false;
      logAnchor = null;
      return;
    }

    if (TOGGLE_LOGS_KEYS.includes(key)) {
      showLogs = !showLogs;
      return;
    }

    if (LOG_MODE_KEYS.includes(key)) {
      logMode = logMode === 'all' ? 'selected' : 'all';
      logAnchor = null;
      showLogs = true;
      return;
    }

    const logScroll = logScrollFor(key);

    if (logScroll) {
      scrollLogs(logScroll);
      return;
    }

    if (LOG_LIVE_KEYS.includes(key)) {
      logAnchor = null;
      return;
    }

    if (CLEAR_LOGS_KEYS.includes(key)) {
      clearLogs();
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
      selectedIndex = Math.min(Number(key) - 1, Math.max(0, treeRows().length - 1));
      return;
    }

    if (TOGGLE_PROXY_KEYS.includes(key)) {
      await toggleProxy();
      return;
    }

    if (RESTART_PROXY_KEYS.includes(key) && isOutdated) {
      await reloadControlCenter();
      return;
    }

    if (RESTART_PROXY_KEYS.includes(key)) {
      await restartProxy();
      return;
    }

    if (INVITE_KEYS.includes(key)) {
      copyInvite();
      return;
    }

    const row = selectedRow();

    if (NEW_GROUP_KEYS.includes(key)) {
      groupNameInput = '';
      return;
    }

    if (EDIT_GROUP_KEYS.includes(key) && row?.kind === 'group') {
      openGroupPicker({
        name: row.name,
        members: row.members.map((member) => {
          return member.name;
        }),
        isExisting: true,
      });
      return;
    }

    if (row && row.kind !== 'app') {
      await handleGroupKey({
        key,
        row,
      });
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
    if (isFullScreen) {
      process.stdout.write(`${FOCUS_REPORTING_OFF}${CURSOR_SHOW}${ALT_SCREEN_OFF}`);
    }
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
      }

      const keys = input.replaceAll(FOCUS_IN, '').replaceAll(FOCUS_OUT, '');

      if (!keys) {
        return;
      }


      for (const key of keys.match(KEY_PATTERN)) {
        keyQueue = keyQueue.then(() => {
          return handleKey(key);
        }).catch((error) => {
          flash(error.message, 'warn');
        }).then(() => {
          isDirty = true;
        });
      }
    });
  }

  readLogs();
  isFullScreen = true;
  process.stdout.write(`${ALT_SCREEN_ON}${CURSOR_HIDE}${FOCUS_REPORTING_ON}`);
  draw();

  process.stdout.on('resize', () => {
    isDirty = true;
    patchCache = new Map();
  });
  setInterval(tick, 1000 / LIVE_FPS);

  let refreshCount = 0;

  setInterval(() => {
    refreshCount += 1;
    refresh({
      shouldProbe: refreshCount % PROBE_EVERY_REFRESHES === 0,
    });
  }, LIVE_REFRESH_MS);
  setInterval(readLogs, LIVE_LOG_POLL_MS);
};

const stopOneApp = async (name) => {
  const route = readRoutes().find((candidate) => {
    return candidate.name === name;
  });

  if (!route) {
    const isKnown = readApps().some((app) => {
      return app.name === name;
    });

    fail(isKnown ? `${name} is not running` : `no app named ${name}. See wormhole status`);
  }

  stopAppProcess(route.pid);
  await waitForExit(route.pid);

  if (isAlive(route.pid)) {
    fail(`${name} is still shutting down (pid ${route.pid})`);
  }

  say(`stopped ${color.bold(name)}`);
};

const stopCommand = async () => {
  const [name] = commandArgs;
  const group = name && findGroup(name);

  if (group) {
    await stopGroup(group);
    return;
  }

  if (name) {
    await stopOneApp(name);
    return;
  }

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
  const [name] = commandArgs;
  const group = name && findGroup(name);

  if (group) {
    await stopGroupRoutes(group);
    await startGroup(group);
    return;
  }

  if (name) {
    findApp(name);

    const route = readRoutes().find((candidate) => {
      return candidate.name === name;
    });

    if (route) {
      stopAppProcess(route.pid);
      await waitForExit(route.pid);
    }

    await startOne(name);
    return;
  }

  await stopProxy();
  await launchProxy();
  printBanner('reopened');
};

const logsCommand = () => {
  const linesFlag = commandArgs.indexOf('--lines');
  const count = linesFlag === -1 ? LOG_TAIL_LINES : Number(commandArgs[linesFlag + 1]);
  const [name] = commandArgs.filter((argument, index) => {
    return index !== linesFlag && index !== linesFlag + 1;
  });

  if (!Number.isInteger(count) || count <= 0) {
    fail('--lines needs a positive number, like --lines 50');
  }

  if (name) {
    findApp(name);
    console.log(lastLogLines({
      name,
      count,
    }));
    return;
  }

  if (linesFlag !== -1) {
    console.log(fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split('\n').slice(-count).join('\n') : '');
    return;
  }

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
    return `${tool}() {\n  wormhole_dev ${tool} "$@"\n}`;
  });

  return [
    HOOK_START,
    'wormhole() {',
    `  node "${SCRIPT_PATH}" "$@"`,
    '}',
    '',
    'wormhole_dev() {',
    '  local tool=$1',
    '  shift',
    '',
    '  if [[ "${WORMHOLE:-1}" != "0" && ( ( "$1" == "run" && ( "$2" == "dev" || "$2" == "start" ) ) || ( "$tool" != "npm" && "$1" == "dev" ) || "$1" == "start" ) ]]; then',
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
  const localChanges = runQuietly('git', ['-C', CODE_DIRECTORY, 'status', '--porcelain', '--untracked-files=no']);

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

const SKILL_SOURCE = path.join(CODE_DIRECTORY, 'skills', 'wormhole');
const CLAUDE_DIRECTORY = path.join(os.homedir(), '.claude');
const SKILL_LINK = path.join(CLAUDE_DIRECTORY, 'skills', 'wormhole');

const isOurSkillLink = () => {
  try {
    return fs.lstatSync(SKILL_LINK).isSymbolicLink() && fs.realpathSync(SKILL_LINK) === fs.realpathSync(SKILL_SOURCE);
  } catch {
    return false;
  }
};

const linkSkill = () => {
  const canLink = fs.existsSync(CLAUDE_DIRECTORY) && fs.existsSync(SKILL_SOURCE);

  if (!canLink) {
    return;
  }

  let isTaken = false;

  try {
    isTaken = Boolean(fs.lstatSync(SKILL_LINK)) && !fs.lstatSync(SKILL_LINK).isSymbolicLink();
  } catch {
    isTaken = false;
  }

  if (isTaken) {
    say(color.yellow(`${SKILL_LINK.replace(os.homedir(), '~')} already exists, so the agent skill was left alone`));
    return;
  }

  fs.mkdirSync(path.dirname(SKILL_LINK), { recursive: true });
  fs.rmSync(SKILL_LINK, { force: true });
  fs.symlinkSync(SKILL_SOURCE, SKILL_LINK);
  say(`linked the agent skill into ${SKILL_LINK.replace(os.homedir(), '~')}`);
};

const CLAUDE_SETTINGS = path.join(CLAUDE_DIRECTORY, 'settings.json');
const HOOK_COMMAND = `"${process.execPath}" "${SCRIPT_PATH}" hook`;

const hasClaude = () => {
  try {
    execFileSync('claude', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const isOurHook = (entry) => {
  return (entry?.hooks ?? []).some((hook) => {
    return /wormhole(\.mjs"?)? hook$/.test(hook?.command ?? '');
  });
};

const editClaudeSettings = (change) => {
  let settings = {};

  try {
    settings = JSON.parse(fs.readFileSync(CLAUDE_SETTINGS, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      say(color.yellow(`couldn't read ${CLAUDE_SETTINGS.replace(os.homedir(), '~')}, so the message hook was left alone`));
      return false;
    }
  }

  const otherHooks = (settings.hooks?.UserPromptSubmit ?? []).filter((entry) => {
    return !isOurHook(entry);
  });
  const promptHooks = change(otherHooks);
  const hooks = {
    ...settings.hooks,
    UserPromptSubmit: promptHooks,
  };

  if (promptHooks.length === 0) {
    delete hooks.UserPromptSubmit;
  }

  fs.writeFileSync(CLAUDE_SETTINGS, `${JSON.stringify({
    ...settings,
    hooks,
  }, null, 2)}\n`);

  return true;
};

const hasDependencies = () => {
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', "import '@modelcontextprotocol/sdk/server/mcp.js'"], {
      cwd: CODE_DIRECTORY,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
};

const installDependencies = () => {
  if (hasDependencies()) {
    return true;
  }

  try {
    say('installing packages for agent messaging');
    execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
      cwd: CODE_DIRECTORY,
      stdio: 'ignore',
    });
    return true;
  } catch {
    say(color.yellow(`couldn't install packages. Run npm install in ${CODE_DIRECTORY.replace(os.homedir(), '~')}`));
    return false;
  }
};

const linkMessaging = () => {
  if (!fs.existsSync(CLAUDE_DIRECTORY) || !hasClaude() || !installDependencies()) {
    return;
  }

  try {
    execFileSync('claude', ['mcp', 'remove', '--scope', 'user', 'wormhole'], { stdio: 'ignore' });
  } catch {
  }

  try {
    execFileSync('claude', ['mcp', 'add', '--scope', 'user', 'wormhole', '--', process.execPath, SCRIPT_PATH, 'mcp'], { stdio: 'ignore' });
    say("added the MCP server so your agent can message teammates' agents");
  } catch {
    say(color.yellow('couldn\'t add the MCP server. Run: claude mcp add --scope user wormhole -- wormhole mcp'));
    return;
  }

  const isHooked = editClaudeSettings((otherHooks) => {
    return [...otherHooks, {
      hooks: [
        {
          type: 'command',
          command: HOOK_COMMAND,
        },
      ],
    }];
  });

  if (isHooked) {
    say('added a prompt hook that tells your agent when approved messages are waiting');
  }
};

const unlinkMessaging = () => {
  if (!hasClaude()) {
    return;
  }

  try {
    execFileSync('claude', ['mcp', 'remove', '--scope', 'user', 'wormhole'], { stdio: 'ignore' });
  } catch {
  }

  if (fs.existsSync(CLAUDE_SETTINGS)) {
    editClaudeSettings((otherHooks) => {
      return otherHooks;
    });
  }
};

const unlinkSkill = () => {
  if (isOurSkillLink()) {
    fs.rmSync(SKILL_LINK, { force: true });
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

const hasNodeModules = (directory) => {
  let current = directory;

  while (true) {
    if (fs.existsSync(path.join(current, 'node_modules'))) {
      return true;
    }

    const parent = path.dirname(current);

    if (parent === current) {
      return false;
    }

    current = parent;
  }
};

const appChecks = (apps) => {
  const found = apps.flatMap((app) => {
    if (!fs.existsSync(app.directory)) {
      return [];
    }

    const described = describeFolder(app.directory);

    return described ? [{
      ...described,
      name: app.name,
    }] : [];
  });

  return apps.map((app) => {
    const label = `${app.name}  ${color.dim(app.directory.replace(os.homedir(), '~'))}`;
    const described = found.find((candidate) => {
      return candidate.name === app.name;
    });
    const crash = readCrash(app.name);

    if (!fs.existsSync(app.directory)) {
      return {
        level: 'fail',
        text: label,
        fix: `folder is gone. Run wormhole forget ${app.name}`,
      };
    }

    if (!described) {
      return {
        level: 'fail',
        text: label,
        fix: 'no dev or start script in package.json',
      };
    }

    if (crash) {
      return {
        level: 'fail',
        text: label,
        fix: `crashed last run: ${crash}. See wormhole logs ${app.name}`,
      };
    }

    const wantedNode = nvmrcVersion(app.directory);

    if (wantedNode && !nvmNodeBin(app.directory)) {
      return {
        level: 'warn',
        text: label,
        fix: `.nvmrc wants node ${wantedNode}, which nvm doesn't have, so it runs on ${process.versions.node}. Run nvm install ${wantedNode}`,
      };
    }

    if (!hasNodeModules(app.directory)) {
      return {
        level: 'warn',
        text: label,
        fix: 'no node_modules. Run your package manager install',
      };
    }

    const clash = clashFor({
      found: described,
      others: found,
    });

    if (clash) {
      return {
        level: 'warn',
        text: label,
        fix: described.kind === 'app' ? `${clash}. The second one to start runs on its own port` : `${clash}. Only one can run at a time`,
      };
    }

    return {
      level: 'ok',
      text: label,
    };
  });
};

const DOCTOR_MARKS = {
  ok: color.green('✓'),
  warn: color.yellow('!'),
  fail: color.red('✕'),
};

const doctorCommand = async () => {
  const probe = await probeProxy();
  const rcFile = shellRcFile();
  const rcText = fs.existsSync(rcFile) ? fs.readFileSync(rcFile, 'utf8') : '';
  const shownRcFile = rcFile.replace(os.homedir(), '~');
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const loadedStamp = process.env.WORMHOLE_HOOK;
  const proxyChecks = {
    free: {
      level: 'ok',
      text: `proxy off. It starts with the next app on port ${PROXY_PORT}`,
    },
    other: {
      level: 'fail',
      text: `port ${PROXY_PORT} is used by another program`,
      fix: 'run wormhole port <number> to pick another',
    },
    proxy: probe.version === codeVersion() ? {
      level: 'ok',
      text: `proxy live at ${shownProxyUrl()}`,
    } : {
      level: 'warn',
      text: `proxy at ${shownProxyUrl()} runs older code`,
      fix: 'run wormhole restart, or press u in the control center',
    },
  };
  const checks = [
    {
      level: nodeMajor >= MINIMUM_NODE_MAJOR ? 'ok' : 'fail',
      text: `node ${process.versions.node}`,
      fix: `wormhole needs node ${MINIMUM_NODE_MAJOR} or newer`,
    },
    {
      level: rcText.includes(shellHook()) ? 'ok' : 'warn',
      text: `shell hook in ${shownRcFile}`,
      fix: rcText.includes(HOOK_START) ? 'outdated. Run wormhole install' : 'missing, so pnpm dev runs without wormhole. Run wormhole install',
    },
    {
      level: !loadedStamp || loadedStamp === hookStamp() ? 'ok' : 'warn',
      text: 'shell hook loaded in this terminal',
      fix: `outdated. Run exec ${shellName()} or open a new tab`,
    },
    proxyChecks[probe.state],
  ];

  if (fs.existsSync(CLAUDE_DIRECTORY)) {
    checks.push({
      level: isOurSkillLink() ? 'ok' : 'warn',
      text: 'agent skill',
      fix: 'not linked. Run wormhole install',
    });
  }

  const appResults = appChecks(readApps());
  const print = (check) => {
    const fix = check.level === 'ok' || !check.fix ? '' : `  ${color.dim(check.fix)}`;

    console.log(`  ${DOCTOR_MARKS[check.level]} ${check.text}${fix}`);
  };

  console.log('');
  checks.forEach(print);

  if (appResults.length > 0) {
    console.log(`\n  ${color.bold('stack')}`);
    appResults.forEach(print);
  }

  const failures = [...checks, ...appResults].filter((check) => {
    return check.level === 'fail';
  });

  console.log('');
  process.exitCode = failures.length > 0 ? 1 : 0;
};


const mcpCommand = async () => {
  const { startMcpServer } = await import('../lib/mcp.mjs');

  await startMcpServer();
};

const hookCommand = () => {
  const folder = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const agent = readAgents().find((candidate) => {
    return candidate.folder === folder;
  }) ?? {
    pid: -1,
    folder,
    repo: readRepo(folder),
  };
  const waiting = readInbox().filter((message) => {
    return message.status === 'allowed' && !message.isDelivered && isMessageFor({
      message,
      agent,
    });
  }).length;

  if (waiting === 0) {
    return;
  }

  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `wormhole: ${waiting} approved ${waiting === 1 ? 'message' : 'messages'} from teammates waiting. Call the wormhole check_messages tool to read them.`,
    },
  }));
};

const askOnTerminal = (request) => {
  const { name, address } = request;

  return new Promise((resolve) => {
    const prompt = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    prompt.question(`${color.bold(name)} (${String(address).replace(/^::ffff:/, '')}) wants to borrow your running apps. Allow? [y/N] `, (answer) => {
      prompt.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
};

const shareCommand = async () => {
  const code = normalizeCode(takeCodeFlag(process.argv.slice(3)).code) || createPairingCode();
  const { server, advertiser } = await startShare({
    code,
    onRequest: process.stdin.isTTY ? askOnTerminal : askThroughFiles,
  });

  saveShareCode(code);
  console.log(`${color.accent('sharing')} your stack as ${color.bold(shareName())} on port ${SHARE_PORT}, pairing code ${color.bold(code)}`);

  for (const address of shareAddresses()) {
    console.log(`  ${color.dim('or by address:')} wormhole borrow ${address} --code ${code}`);
  }

  console.log(color.dim('  teammates ask to borrow and you allow them here, or they use the code. ctrl-c stops sharing.'));

  const stopSharing = () => {
    advertiser.kill();
    server.close();
    process.exit(0);
  };

  process.on('SIGINT', stopSharing);
  process.on('SIGTERM', stopSharing);
};

const isHostname = async (target) => {
  if (!target.includes('.')) {
    return false;
  }

  try {
    await dns.lookup(target);
    return true;
  } catch {
    return false;
  }
};

const findShareAddress = async (target) => {
  if (target && isExplicitAddress(target)) {
    return parseShareAddress(target);
  }

  if (target && await isHostname(target)) {
    return parseShareAddress(target);
  }

  if (target) {
    const address = await resolveShare(target);

    if (!address) {
      fail(`could not find ${target} on this network`);
    }

    return address;
  }

  const names = await browseShares();

  if (names.length === 0) {
    fail('no one nearby is sharing. They run wormhole share, or you run wormhole borrow <their address>.');
  }

  if (names.length > 1) {
    fail(`several people are sharing: ${names.join(', ')}. Run wormhole borrow <name>.`);
  }

  const address = await resolveShare(names[0]);

  if (!address) {
    fail(`could not find ${names[0]} on this network`);
  }

  return address;
};

const takeCodeFlag = (args) => {
  const flagIndex = args.indexOf('--code');

  if (flagIndex === -1) {
    return {
      code: '',
      rest: args,
    };
  }

  return {
    code: args[flagIndex + 1] ?? '',
    rest: [...args.slice(0, flagIndex), ...args.slice(flagIndex + 2)],
  };
};

const borrowCommand = async () => {
  const flags = takeCodeFlag(process.argv.slice(3));
  const [target, ...pickedNames] = flags.rest;
  const address = await findShareAddress(target);
  let code = flags.code;

  if (!code) {
    console.log(color.dim(`asking ${target ?? address.host} to let you in...`));
    code = await askToBorrow({
      address,
      name: shareName(),
    });
  }

  const share = await listShare({
    address,
    code,
  });

  const picked = share.routes.filter((route) => {
    return pickedNames.length === 0 || pickedNames.includes(route.name);
  });

  if (picked.length === 0) {
    fail(`${share.name} has nothing running to borrow`);
  }

  await ensureProxy();

  const localRoutes = readRoutes();
  const borrowedNames = [];
  const remotePorts = new Map(picked.map((route) => {
    return [route.name, route.port];
  }));

  for (const route of picked) {
    const localPort = route.port + BORROW_PORT_OFFSET;
    const isApp = route.base !== SERVICE_BASE;

    const clash = localRoutes.find((local) => {
      return local.name === route.name || (isApp && local.base === route.base);
    });

    if (clash) {
      console.log(`  ${color.yellow('skip')} ${route.name}: yours is running as ${clash.name}`);
      continue;
    }

    const relay = await relayPort({
      address,
      remotePortFor: () => {
        return remotePorts.get(route.name);
      },
      localPort,
      code,
    });

    if (relay.error) {
      console.log(`  ${color.yellow('skip')} ${route.name}: port ${localPort} is busy here (${relay.error})`);
      continue;
    }

    writeRoute({
      name: route.name,
      port: localPort,
      base: route.base,
      directory: `${BORROWED_DIRECTORY_PREFIX}${share.name}`,
    });
    borrowedNames.push(route.name);

    const where = isApp ? `http://localhost:${PROXY_PORT}${appPath(route.base)}` : `localhost:${localPort}`;

    console.log(`  ${color.green('↪')} ${route.name}  ${where}`);
  }

  console.log(color.dim(`borrowing from ${share.name}. ctrl-c gives everything back.`));

  const giveBack = () => {
    for (const name of borrowedNames) {
      removeRoute(name);
    }

    process.exit(0);
  };

  process.on('SIGINT', giveBack);
  process.on('SIGTERM', giveBack);

  let misses = 0;

  const checkIn = async () => {
    try {
      const reply = await pingShare({
        address,
        code,
        apps: borrowedNames,
      });
      const status = {};

      for (const name of borrowedNames) {
        const remote = reply.routes.find((route) => {
          return route.name === name;
        });

        status[name] = remote ? 'up' : 'down';

        if (remote) {
          remotePorts.set(name, remote.port);
        }
      }

      misses = 0;
      saveBorrowStatus(status);
    } catch (error) {
      misses += 1;

      if (misses < BORROW_MAX_MISSES) {
        return;
      }

      const wasStopped = error.code === 'ECONNREFUSED' || error.code === 'EREVOKED';
      const reason = wasStopped ? `${share.name} stopped sharing, gave back ${borrowedNames.join(', ')}` : `lost ${share.name}, gave back ${borrowedNames.join(', ')}`;

      console.log(reason);

      if (!process.stdout.isTTY) {
        saveBorrowEnded(reason);
      }

      giveBack();
    }
  };

  await checkIn();
  setInterval(checkIn, BORROW_CHECK_MS);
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
    details: 'The folder defaults to the current one. It needs a dev script in package.json, or a start script when there is no dev script. Vite apps get a path on the proxy, anything else runs as a service on its own port. Running pnpm dev in the folder registers it too.',
    run: addCommand,
  },
  {
    name: 'scan',
    usage: 'scan [folder]',
    summary: 'Find apps and services in a folder and pick which to add',
    details: 'Looks at the folder and every folder one level inside it for a dev or start script in package.json. Shows each Vite base and service port, flags clashes with apps already added, and starts nothing. The folder defaults to the current one. Press a in the control center for the same thing with a folder prompt.',
    run: scanCommand,
  },
  {
    name: 'forget',
    usage: 'forget <app>',
    summary: 'Unregister an app',
    details: 'Removes the app from the control center list. Its folder is left alone.',
    run: forgetCommand,
  },
  {
    name: 'group',
    usage: 'group [name] [app...]',
    summary: 'Create, list or delete groups of apps that start and stop together',
    details: 'With no name, lists every group. With a name and apps, makes the group or replaces its apps. --delete removes the group and leaves its apps alone. A group name works anywhere an app name does in start, stop and restart.',
    run: groupCommand,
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
    usage: 'status [--json]',
    summary: 'List apps, whether they run, and their URLs',
    details: 'Also shows whether the proxy is running and up to date. --json prints the same as JSON for scripts and AI agents.',
    run: showStatus,
  },
  {
    name: 'start',
    usage: 'start <app|group>',
    summary: 'Start an app or a group in the background and wait until it is up',
    details: 'Prints its URL and exits. Exits non-zero with the end of its log if it fails to start. The app shows up in the control center like any other.',
    run: startCommand,
  },
  {
    name: 'stop',
    usage: 'stop [app|group]',
    summary: 'Stop one app or group, or every app and the proxy',
    details: 'With no app, apps started in terminal tabs stop too, and so does the proxy.',
    run: stopCommand,
  },
  {
    name: 'share',
    usage: 'share [--code <code>]',
    summary: 'Let people on this network borrow your running apps',
    details: `Listens on port ${SHARE_PORT} and announces you on the local network. Only ports of running apps and services are reachable. Ctrl-c stops sharing.`,
    run: shareCommand,
  },
  {
    name: 'borrow',
    usage: 'borrow [name|address] [app...] [--code <code>]',
    summary: "Use a teammate's running apps as if they ran here",
    details: 'Asks the sharer to let you in, or uses --code with the code they see next to ◉ sharing. Finds teammates running wormhole share on this network, or takes an address. Their apps show up on your proxy and their services on the same ports here. Name apps to borrow only those. Ctrl-c gives them back.',
    run: borrowCommand,
  },
  {
    name: 'mcp',
    usage: 'mcp',
    summary: "Run wormhole's MCP server so your agent can message teammates' agents",
    details: 'Add it once with: claude mcp add --scope user wormhole -- wormhole mcp. It gives your agent send_message, check_messages and reply. Teammates approve each message in wormhole before their agent sees it.',
    run: mcpCommand,
  },
  {
    name: 'hook',
    usage: 'hook',
    summary: 'Prompt hook that tells your agent when approved messages are waiting',
    details: 'Add it as a UserPromptSubmit hook in Claude Code settings with the command "wormhole hook". Prints nothing when no messages wait.',
    run: hookCommand,
  },
  {
    name: 'doctor',
    usage: 'doctor',
    summary: 'Check the setup and every app for common problems',
    details: 'Checks node, the shell hook, the proxy port, the agent skill, and for each app its folder, dev or start script, .nvmrc node version, node_modules, last crash and clashing paths or ports. Exits 1 when something is broken.',
    run: doctorCommand,
  },
  {
    name: 'restart',
    usage: 'restart [app|group]',
    summary: 'Restart one app or group, or the proxy',
    details: 'With an app, stops it and starts it again, then waits until it is up. With no app, restarts the proxy, and running apps keep their routes.',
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
    usage: 'logs [app] [--lines n]',
    summary: "Print an app's recent log, or follow the proxy's own log",
    details: `With an app, prints its last ${LOG_TAIL_LINES} lines (or --lines n) and exits. With no app, follows the proxy log at ${LOG_FILE.replace(os.homedir(), '~')}.`,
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
    details: `Writes a marked block into your shell rc file and links ${LINK_PATH.replace(os.homedir(), '~')}. With Claude Code installed, also links the agent skill into ~/.claude/skills and adds the messaging MCP server and prompt hook. Safe to run again.`,
    run: () => {
      installCommand();
      linkIntoPath();
      linkSkill();
      linkMessaging();
    },
  },
  {
    name: 'uninstall',
    usage: 'uninstall',
    summary: 'Remove the shell hook and stop the proxy',
    details: 'Also removes the PATH link. Registered apps and logs stay in ~/.wormhole.',
    run: async () => {
      unlinkFromPath();
      unlinkSkill();
      unlinkMessaging();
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
    'Run a whole local stack from one terminal. Vite apps share one port, each at its own path.',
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

const errorText = (error) => {
  if (error.message) {
    return error.message;
  }

  const inner = (error.errors ?? []).map(errorText).filter(Boolean);

  return inner.length > 0 ? inner.join('; ') : String(error.code ?? error);
};

const runSafely = (run) => {
  Promise.resolve().then(run).catch((error) => {
    fail(errorText(error));
  });
};

if (HIDDEN_COMMANDS[commandName]) {
  runSafely(HIDDEN_COMMANDS[commandName]);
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

  const allowedArgs = entry.usage.split(' ').length - 1;
  const takesAnyCount = entry.usage.includes('...');

  if (!takesAnyCount && commandArgs.length > allowedArgs) {
    fail(`unexpected ${commandArgs.slice(allowedArgs).join(' ')}. Usage: wormhole ${entry.usage}`);
  }

  runSafely(entry.run);
}
