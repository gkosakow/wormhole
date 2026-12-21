import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { PENDING_BASE, STATE_DIRECTORY, isAlive, readConfig, readRoutes, writeConfig } from './state.mjs';

export const SHARE_PORT = 3999;
export const SERVICE_TYPE = '_wormhole._tcp';

const LOOPBACK_HOSTS = ['127.0.0.1', '::1'];
const UNAVAILABLE_ADDRESS_CODES = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];
const BROWSE_MS = 2000;
const RESOLVE_TIMEOUT_MS = 3000;
const MAX_REQUEST_LINE = 64;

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

export const parseRequestLine = (line) => {
  if (line === 'LIST') {
    return {
      kind: 'list',
    };
  }

  const match = /^PORT (\d{1,5})$/.exec(line);

  if (match) {
    return {
      kind: 'port',
      port: Number(match[1]),
    };
  }

  return null;
};

const handleShareConnection = (socket) => {
  let buffered = Buffer.alloc(0);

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

    if (request?.kind === 'list') {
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

    const isSharedPort = request?.kind === 'port' && sharedRoutes().some((route) => {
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

export const startShare = () => {
  const server = net.createServer(handleShareConnection);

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

export const listShare = (address) => {
  const { host, port } = address;

  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host,
      port,
    });
    let body = '';

    socket.on('connect', () => {
      socket.write('LIST\n');
    });

    socket.on('data', (chunk) => {
      body += chunk.toString();
    });

    socket.on('end', () => {
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error(`${host} did not answer like a wormhole share`));
      }
    });

    socket.on('error', reject);
  });
};

export const relayPort = (params) => {
  const { address, remotePort, localPort } = params;

  const relay = (socket) => {
    const tunnel = net.connect({
      host: address.host,
      port: address.port,
    });

    tunnel.write(`PORT ${remotePort}\n`);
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

export const readBorrowAddress = () => {
  return readConfig().borrowAddress ?? null;
};

export const readBorrowFrom = () => {
  return readConfig().borrowFrom ?? '';
};

export const saveBorrow = (params) => {
  const { address, fromName } = params;

  writeConfig({
    borrowAddress: address,
    borrowFrom: fromName,
  });
};
