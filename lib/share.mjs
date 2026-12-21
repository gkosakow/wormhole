import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { PENDING_BASE, SERVICE_BASE, STATE_DIRECTORY, isAlive, readConfig, readRoutes, writeConfig } from './state.mjs';

export const SHARE_PORT = Number(process.env.WORMHOLE_SHARE_PORT ?? 3999);
export const SERVICE_TYPE = '_wormhole._tcp';

const LOOPBACK_HOSTS = ['127.0.0.1', '::1'];
const UNAVAILABLE_ADDRESS_CODES = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];
const BROWSE_MS = 2000;
const RESOLVE_TIMEOUT_MS = 3000;
const REACH_TIMEOUT_MS = 1500;
const LIST_TIMEOUT_MS = 4000;
const MAX_REQUEST_LINE = 64;
const CODE_LENGTH = 6;
const MAX_WRONG_CODES = 5;
const MAX_TOTAL_WRONG_CODES = 20;
const MIN_SHARED_PORT = 1024;
const MAX_PORT = 65535;
const MAX_NAME_LENGTH = 64;
const SAFE_NAME = /^[\w-][\w.-]*$/;
const SAFE_BASE = /^\/[\w./-]*$/;
const WRONG_CODE_REPLY = 'WRONG CODE';
const LOCKED_REPLY = 'LOCKED';

const REACHABLE_INTERFACE = /^(en|eth|wl|utun|tun|tap)/;

export const shareAddresses = () => {
  return Object.entries(os.networkInterfaces()).flatMap(([name, entries]) => {
    if (!REACHABLE_INTERFACE.test(name)) {
      return [];
    }

    return entries.filter((entry) => {
      return entry.family === 'IPv4' && !entry.internal;
    }).map((entry) => {
      return entry.address;
    });
  });
};

export const shareName = () => {
  return os.userInfo().username;
};

const sharedRoutes = () => {
  return readRoutes().filter((route) => {
    return route.base !== PENDING_BASE;
  });
};

export const createPairingCode = () => {
  return String(crypto.randomInt(10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
};

export const normalizeCode = (code) => {
  return String(code ?? '').replace(/\D/g, '');
};

export const codeMatches = (params) => {
  const { expected, given } = params;

  const expectedBytes = Buffer.from(expected);
  const givenBytes = Buffer.from(normalizeCode(given));

  return expectedBytes.length === givenBytes.length && crypto.timingSafeEqual(expectedBytes, givenBytes);
};

const isSafeName = (name) => {
  return typeof name === 'string' && name.length <= MAX_NAME_LENGTH && SAFE_NAME.test(name) && !name.includes('..');
};

const isSafeBase = (base) => {
  return base === SERVICE_BASE || (typeof base === 'string' && base.length <= MAX_NAME_LENGTH && SAFE_BASE.test(base) && !base.includes('..'));
};

const isSafePort = (port) => {
  return Number.isInteger(port) && port >= MIN_SHARED_PORT && port <= MAX_PORT;
};

export const checkShareReply = (reply) => {
  if (!reply || !isSafeName(reply.name) || !Array.isArray(reply.routes)) {
    return null;
  }

  const routes = reply.routes.filter((route) => {
    return isSafeName(route?.name) && isSafeBase(route.base) && isSafePort(route.port);
  }).map((route) => {
    return {
      name: route.name,
      base: route.base,
      port: route.port,
    };
  });

  return {
    name: reply.name,
    routes,
  };
};

export const parseRequestLine = (line) => {
  const listMatch = /^LIST (\S+)$/.exec(line);

  if (listMatch) {
    return {
      kind: 'list',
      code: listMatch[1],
    };
  }

  const portMatch = /^PORT (\d{1,5}) (\S+)$/.exec(line);

  if (portMatch) {
    return {
      kind: 'port',
      port: Number(portMatch[1]),
      code: portMatch[2],
    };
  }

  return null;
};

const wrongCodeCounts = new Map();
let totalWrongCodes = 0;

const handleShareConnection = (socket, code) => {
  let buffered = Buffer.alloc(0);
  const remote = socket.remoteAddress;

  const isLocked = (wrongCodeCounts.get(remote) ?? 0) >= MAX_WRONG_CODES || totalWrongCodes >= MAX_TOTAL_WRONG_CODES;

  if (isLocked) {
    socket.end(LOCKED_REPLY);
    return;
  }

  const onData = (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    const newlineIndex = buffered.indexOf('\n');

    if (newlineIndex === -1) {
      if (buffered.length > MAX_REQUEST_LINE) {
        socket.destroy();
      }

      return;
    }

    socket.off('data', onData);
    socket.pause();

    const request = parseRequestLine(buffered.subarray(0, newlineIndex).toString());
    const rest = buffered.subarray(newlineIndex + 1);

    if (!request) {
      socket.destroy();
      return;
    }

    if (!codeMatches({ expected: code, given: request.code })) {
      wrongCodeCounts.set(remote, (wrongCodeCounts.get(remote) ?? 0) + 1);
      totalWrongCodes += 1;
      socket.end(WRONG_CODE_REPLY);
      return;
    }

    if (request.kind === 'list') {
      const routes = sharedRoutes().map((route) => {
        return {
          name: route.name,
          port: route.port,
          base: route.base,
        };
      });

      socket.end(JSON.stringify({
        name: shareName(),
        routes,
      }));
      return;
    }

    const isSharedPort = sharedRoutes().some((route) => {
      return route.port === request.port;
    });

    if (!isSharedPort) {
      socket.destroy();
      return;
    }

    const upstream = net.connect({
      host: 'localhost',
      port: request.port,
    });

    upstream.write(rest);
    socket.pipe(upstream).pipe(socket);

    upstream.on('error', () => {
      socket.destroy();
    });

    socket.on('error', () => {
      upstream.destroy();
    });
  };

  socket.on('data', onData);

  socket.on('error', () => {
    socket.destroy();
  });
};

export const startShare = (code) => {
  const server = net.createServer((socket) => {
    handleShareConnection(socket, code);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);

    server.listen(SHARE_PORT, () => {
      const advertiser = spawn('dns-sd', ['-R', shareName(), SERVICE_TYPE, 'local', String(SHARE_PORT)], {
        stdio: 'ignore',
      });

      advertiser.on('error', () => {
        console.error('wormhole: dns-sd not found, teammates must type your address to borrow');
      });

      resolve({
        server,
        advertiser,
      });
    });
  });
};

const runFor = (params) => {
  const { command, args, milliseconds, until } = params;

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let output = '';

    const finish = () => {
      clearTimeout(timer);
      child.kill();
      resolve(output);
    };

    const timer = setTimeout(finish, milliseconds);

    child.stdout.on('data', (chunk) => {
      output += chunk.toString();

      if (until?.test(output)) {
        finish();
      }
    });

    child.on('error', finish);
  });
};

export const browseShares = async () => {
  const output = await runFor({
    command: 'dns-sd',
    args: ['-B', SERVICE_TYPE, 'local'],
    milliseconds: BROWSE_MS,
  });

  const names = new Set();

  for (const line of output.split('\n')) {
    const match = /\sAdd\s.*_wormhole\._tcp\.\s+(.+)$/.exec(line);

    if (match) {
      names.add(match[1].trim());
    }
  }

  return [...names];
};

export const isExplicitAddress = (target) => {
  return /^[\d.]+(:\d+)?$/.test(target) || /:\d+$/.test(target);
};

export const parseShareAddress = (target) => {
  const [host, port] = target.split(/:(?=\d+$)/);

  return {
    host,
    port: Number(port ?? SHARE_PORT),
  };
};

export const resolveShare = async (name) => {
  const output = await runFor({
    command: 'dns-sd',
    args: ['-L', name, SERVICE_TYPE, 'local'],
    milliseconds: RESOLVE_TIMEOUT_MS,
    until: /reached at/,
  });

  const match = /reached at (\S+?)\.?:(\d+)/.exec(output);

  if (!match) {
    return null;
  }

  return {
    host: match[1],
    port: Number(match[2]),
  };
};

export const canReach = (address) => {
  return new Promise((resolve) => {
    const socket = net.connect({
      host: address.host,
      port: address.port,
    });

    const finish = (isReachable) => {
      socket.destroy();
      resolve(isReachable);
    };

    socket.setTimeout(REACH_TIMEOUT_MS, () => {
      finish(false);
    });

    socket.on('connect', () => {
      finish(true);
    });

    socket.on('error', () => {
      finish(false);
    });
  });
};

export const listShare = (params) => {
  const { address, code } = params;
  const { host, port } = address;

  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host,
      port,
    });
    let body = '';

    socket.setTimeout(LIST_TIMEOUT_MS, () => {
      socket.destroy();
      reject(new Error(`${host} did not answer`));
    });

    socket.on('connect', () => {
      socket.write(`LIST ${normalizeCode(code)}\n`);
    });

    socket.on('data', (chunk) => {
      body += chunk.toString();
    });

    socket.on('end', () => {
      if (body === WRONG_CODE_REPLY) {
        reject(new Error('wrong pairing code'));
        return;
      }

      if (body === LOCKED_REPLY) {
        reject(new Error('too many wrong codes. Ask them to stop and start sharing for a new code'));
        return;
      }

      let reply = null;

      try {
        reply = checkShareReply(JSON.parse(body));
      } catch {
        reply = null;
      }

      if (!reply) {
        reject(new Error(`${host} did not answer like a wormhole share`));
        return;
      }

      resolve(reply);
    });

    socket.on('error', reject);
  });
};

export const relayPort = (params) => {
  const { address, remotePort, localPort, code } = params;

  const relay = (socket) => {
    const tunnel = net.connect({
      host: address.host,
      port: address.port,
    });

    tunnel.write(`PORT ${remotePort} ${normalizeCode(code)}\n`);
    socket.pipe(tunnel).pipe(socket);

    tunnel.on('error', () => {
      socket.destroy();
    });

    socket.on('error', () => {
      tunnel.destroy();
    });
  };

  const listenOn = (host) => {
    return new Promise((resolve) => {
      const server = net.createServer(relay);

      server.on('error', (error) => {
        resolve(UNAVAILABLE_ADDRESS_CODES.includes(error.code) ? 'skip' : error.code);
      });

      server.listen(localPort, host, () => {
        resolve(server);
      });
    });
  };

  return Promise.all(LOOPBACK_HOSTS.map(listenOn)).then((results) => {
    const servers = results.filter((result) => {
      return typeof result === 'object';
    });

    const failure = results.find((result) => {
      return typeof result === 'string' && result !== 'skip';
    });

    if (failure) {
      for (const server of servers) {
        server.close();
      }

      return {
        error: failure,
      };
    }

    return {
      servers,
    };
  });
};

const pidFileFor = (kind) => {
  return path.join(STATE_DIRECTORY, `${kind}.pid`);
};

export const backgroundPid = (kind) => {
  let pid;

  try {
    pid = Number(fs.readFileSync(pidFileFor(kind), 'utf8').trim());
  } catch {
    return null;
  }

  return pid && isAlive(pid) ? pid : null;
};

export const startBackground = (params) => {
  const { kind, scriptPath, args } = params;

  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });

  const log = fs.openSync(path.join(STATE_DIRECTORY, `${kind}.log`), 'w');
  const child = spawn(process.execPath, [scriptPath, kind, ...args], {
    detached: true,
    stdio: ['ignore', log, log],
  });

  child.unref();
  fs.writeFileSync(pidFileFor(kind), String(child.pid));

  return child.pid;
};

export const stopBackground = (kind) => {
  const pid = backgroundPid(kind);

  if (pid) {
    process.kill(pid, 'SIGTERM');
  }

  fs.rmSync(pidFileFor(kind), { force: true });
};

export const readLastBorrow = () => {
  return readConfig().lastBorrow ?? '';
};

export const saveLastBorrow = (target) => {
  writeConfig({
    lastBorrow: target,
  });
};

const codeFile = () => {
  return path.join(STATE_DIRECTORY, 'share.code');
};

export const saveShareCode = (code) => {
  fs.mkdirSync(STATE_DIRECTORY, { recursive: true });
  fs.writeFileSync(codeFile(), code, { mode: 0o600 });
};

export const readShareCode = () => {
  try {
    return fs.readFileSync(codeFile(), 'utf8').trim();
  } catch {
    return '';
  }
};

export const readBorrowAddress = () => {
  return readConfig().borrowAddress ?? null;
};

export const readBorrowFrom = () => {
  return readConfig().borrowFrom ?? '';
};

export const readSavedCode = (target) => {
  return readConfig().pairedCodes?.[target] ?? '';
};

export const saveCodeFor = (params) => {
  const { target, code } = params;

  writeConfig({
    pairedCodes: {
      ...readConfig().pairedCodes,
      [target]: code,
    },
  });
};

export const readBorrowCode = () => {
  return readConfig().borrowCode ?? '';
};

export const saveBorrow = (params) => {
  const { address, fromName, code } = params;

  writeConfig({
    borrowAddress: address,
    borrowFrom: fromName,
    borrowCode: code,
  });
};
