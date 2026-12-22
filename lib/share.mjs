import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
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
const MAX_REQUEST_LINE = 1024;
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
const DENIED_REPLY = 'DENIED';
const APPROVAL_TIMEOUT_MS = 60 * 1000;
const APPROVAL_POLL_MS = 300;
const MAX_PENDING_REQUESTS = 3;
const TOKEN_BYTES = 16;
const CLIENT_SEEN_MS = 6000;
const PING_TIMEOUT_MS = 1500;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_MESSAGE_CHARS = 8000;
const MAX_PENDING_PER_SENDER = 5;
const BODY_TIMEOUT_MS = 5000;
const MESSAGE_TIMEOUT_MS = 4000;
const NEEDS_APPROVAL_REPLY = 'NEEDS APPROVAL';
const SAFE_REPO = /^[\w.\/-]{1,200}$/;
const BUSY_REPLY = 'BUSY';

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
  const helloMatch = /^HELLO ([\w.-]{1,64})$/.exec(line);

  if (helloMatch) {
    return {
      kind: 'hello',
      name: helloMatch[1],
    };
  }

  const pingMatch = /^PING (\S+) ([\w.,-]*)$/.exec(line);

  if (pingMatch) {
    return {
      kind: 'ping',
      code: pingMatch[1],
      apps: pingMatch[2].split(',').filter(Boolean),
    };
  }

  const messageMatch = /^MSG (\S+) (\d{1,6})$/.exec(line);

  if (messageMatch && Number(messageMatch[2]) <= MAX_MESSAGE_BYTES) {
    return {
      kind: 'message',
      code: messageMatch[1],
      length: Number(messageMatch[2]),
    };
  }

  const repliesMatch = /^REPLIES (\S+)$/.exec(line);

  if (repliesMatch) {
    return {
      kind: 'replies',
      code: repliesMatch[1],
    };
  }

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
const approvedTokens = new Map();
const clients = new Map();
let pendingRequests = 0;

const countWrong = (remote) => {
  wrongCodeCounts.set(remote, (wrongCodeCounts.get(remote) ?? 0) + 1);
  totalWrongCodes += 1;
};

const nameForCredential = (params) => {
  const { credential, code } = params;

  if (approvedTokens.has(credential)) {
    return approvedTokens.get(credential);
  }

  return codeMatches({ expected: code, given: credential }) ? 'someone with your code' : null;
};

const clientsFile = () => {
  return path.join(STATE_DIRECTORY, 'share-clients.json');
};

const recordClient = (params) => {
  const { name, apps } = params;

  clients.set(name, {
    apps,
    seenAt: Date.now(),
  });
  fs.writeFileSync(clientsFile(), JSON.stringify(Object.fromEntries(clients)));
};

export const readShareClients = () => {
  let stored = {};

  try {
    stored = JSON.parse(fs.readFileSync(clientsFile(), 'utf8'));
  } catch {
    return [];
  }

  return Object.entries(stored).filter(([, client]) => {
    return Date.now() - client.seenAt < CLIENT_SEEN_MS;
  }).map(([name, client]) => {
    return {
      name,
      apps: client.apps,
    };
  });
};

const shareReply = () => {
  return JSON.stringify({
    name: shareName(),
    routes: sharedRoutes().map((route) => {
      return {
        name: route.name,
        port: route.port,
        base: route.base,
      };
    }),
  });
};

const answerHello = async (params) => {
  const { socket, remote, name, onRequest } = params;

  if (pendingRequests >= MAX_PENDING_REQUESTS) {
    socket.end(DENIED_REPLY);
    return;
  }

  pendingRequests += 1;

  let isAllowed = false;

  try {
    isAllowed = await onRequest({
      name,
      address: remote,
    });
  } finally {
    pendingRequests -= 1;
  }

  if (!isAllowed) {
    countWrong(remote);
    socket.end(DENIED_REPLY);
    return;
  }

  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');

  approvedTokens.set(token, name);
  socket.end(`OK ${token}`);
};

export const sanitizeMessage = (text) => {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, MAX_MESSAGE_CHARS);
};

const messagesDirectory = (box) => {
  const directory = path.join(STATE_DIRECTORY, 'messages', box);

  fs.mkdirSync(directory, { recursive: true });

  return directory;
};

const readBox = (box) => {
  const directory = messagesDirectory(box);

  return fs.readdirSync(directory).filter((name) => {
    return name.endsWith('.json');
  }).flatMap((name) => {
    try {
      return [JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))];
    } catch {
      return [];
    }
  }).sort((first, second) => {
    return first.at - second.at;
  });
};

const writeBoxItem = (params) => {
  const { box, item } = params;

  fs.writeFileSync(path.join(messagesDirectory(box), `${item.id}.json`), JSON.stringify(item));
};

const removeBoxItem = (params) => {
  const { box, id } = params;

  fs.rmSync(path.join(messagesDirectory(box), `${id}.json`), { force: true });
};

export const readInbox = () => {
  return readBox('inbox');
};

export const updateInboxMessage = (params) => {
  const { id, changes } = params;

  const message = readInbox().find((candidate) => {
    return candidate.id === id;
  });

  if (!message) {
    return null;
  }

  const updated = {
    ...message,
    ...changes,
  };

  writeBoxItem({
    box: 'inbox',
    item: updated,
  });

  return updated;
};

export const writeOutbox = (params) => {
  const { to, inReplyTo, text, isDenied, agent } = params;

  writeBoxItem({
    box: 'outbox',
    item: {
      id: crypto.randomBytes(TOKEN_BYTES / 2).toString('hex'),
      to,
      from: shareName(),
      inReplyTo,
      text: sanitizeMessage(text ?? ''),
      isDenied: Boolean(isDenied),
      agent: agent ?? '',
      at: Date.now(),
    },
  });
};

const agentsDirectory = () => {
  const directory = path.join(STATE_DIRECTORY, 'agents');

  fs.mkdirSync(directory, { recursive: true });

  return directory;
};

export const registerAgent = (params) => {
  const { folder, repo } = params;

  const agentFile = path.join(agentsDirectory(), `${process.pid}.json`);

  fs.writeFileSync(agentFile, JSON.stringify({
    pid: process.pid,
    folder,
    repo,
    at: Date.now(),
  }));

  return () => {
    fs.rmSync(agentFile, { force: true });
  };
};

export const readAgents = () => {
  return fs.readdirSync(agentsDirectory()).filter((name) => {
    return name.endsWith('.json');
  }).flatMap((name) => {
    const agentFile = path.join(agentsDirectory(), name);

    try {
      const agent = JSON.parse(fs.readFileSync(agentFile, 'utf8'));

      if (!isAlive(agent.pid)) {
        fs.rmSync(agentFile, { force: true });
        return [];
      }

      return [agent];
    } catch {
      return [];
    }
  });
};

export const isMessageFor = (params) => {
  const { message, agent } = params;

  if (message.agentPid === agent.pid) {
    return true;
  }

  const isAssignedElsewhere = Boolean(message.agentPid) && isAlive(message.agentPid);

  return !isAssignedElsewhere && (!message.repo || message.repo === agent.repo);
};

const takeOutboxFor = (name) => {
  const items = readBox('outbox').filter((item) => {
    return item.to === name;
  });

  for (const item of items) {
    removeBoxItem({
      box: 'outbox',
      id: item.id,
    });
  }

  return items;
};

const readBody = (params) => {
  const { socket, rest, length } = params;

  return new Promise((resolve, reject) => {
    let body = rest;

    const finish = () => {
      socket.off('data', onBody);
      socket.setTimeout(0);
      resolve(body.subarray(0, length));
    };

    const onBody = (chunk) => {
      body = Buffer.concat([body, chunk]);

      if (body.length >= length) {
        finish();
      }
    };

    if (body.length >= length) {
      resolve(body.subarray(0, length));
      return;
    }

    socket.setTimeout(BODY_TIMEOUT_MS, () => {
      socket.destroy();
      reject(new Error('message body timed out'));
    });
    socket.on('data', onBody);
    socket.resume();
  });
};

export const parseMessageBody = (raw) => {
  let parsed = null;

  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  if (typeof parsed?.text !== 'string') {
    return {
      text: sanitizeMessage(raw),
      repo: '',
    };
  }

  return {
    text: sanitizeMessage(parsed.text),
    repo: typeof parsed.repo === 'string' && SAFE_REPO.test(parsed.repo) ? parsed.repo : '',
  };
};

const receiveMessage = async (params) => {
  const { socket, rest, length, from, remote } = params;

  const pendingFromSender = readInbox().filter((message) => {
    return message.from === from && message.status === 'pending';
  });

  if (pendingFromSender.length >= MAX_PENDING_PER_SENDER) {
    socket.end(BUSY_REPLY);
    return;
  }

  const body = await readBody({
    socket,
    rest,
    length,
  });
  const id = crypto.randomBytes(TOKEN_BYTES / 2).toString('hex');
  const { text, repo } = parseMessageBody(body.toString('utf8'));

  writeBoxItem({
    box: 'inbox',
    item: {
      id,
      from,
      address: remote,
      text,
      repo,
      status: 'pending',
      at: Date.now(),
    },
  });
  socket.end(`OK ${id}`);
};

const handleShareConnection = (params) => {
  const { socket, code, onRequest } = params;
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

    if (request.kind === 'hello') {
      answerHello({
        socket,
        remote,
        name: request.name,
        onRequest,
      });
      return;
    }

    const clientName = nameForCredential({
      credential: request.code,
      code,
    });

    if (!clientName) {
      countWrong(remote);
      socket.end(WRONG_CODE_REPLY);
      return;
    }

    const isApprovedKey = approvedTokens.has(request.code);

    if ((request.kind === 'message' || request.kind === 'replies') && !isApprovedKey) {
      socket.end(NEEDS_APPROVAL_REPLY);
      return;
    }

    if (request.kind === 'message') {
      receiveMessage({
        socket,
        rest,
        length: request.length,
        from: clientName,
        remote,
      }).catch(() => {
        socket.destroy();
      });
      return;
    }

    if (request.kind === 'replies') {
      socket.end(JSON.stringify(takeOutboxFor(clientName)));
      return;
    }

    if (request.kind === 'ping') {
      recordClient({
        name: clientName,
        apps: request.apps,
      });
      socket.end(shareReply());
      return;
    }

    if (request.kind === 'list') {
      socket.end(shareReply());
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

export const startShare = (params) => {
  const { code, onRequest } = params;

  fs.rmSync(clientsFile(), { force: true });

  const server = net.createServer((socket) => {
    handleShareConnection({
      socket,
      code,
      onRequest,
    });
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

const requestsDirectory = () => {
  return path.join(STATE_DIRECTORY, 'share-requests');
};

export const askThroughFiles = async (request) => {
  const id = crypto.randomBytes(TOKEN_BYTES / 2).toString('hex');
  const requestFile = path.join(requestsDirectory(), `${id}.json`);
  const answerFile = path.join(requestsDirectory(), `${id}.answer`);

  fs.mkdirSync(requestsDirectory(), { recursive: true });
  fs.writeFileSync(requestFile, JSON.stringify({
    ...request,
    at: Date.now(),
  }));

  const deadline = Date.now() + APPROVAL_TIMEOUT_MS;
  let answer = null;

  while (Date.now() < deadline && answer === null) {
    await new Promise((resolve) => {
      setTimeout(resolve, APPROVAL_POLL_MS);
    });

    try {
      answer = fs.readFileSync(answerFile, 'utf8').trim();
    } catch {
      answer = null;
    }
  }

  fs.rmSync(requestFile, { force: true });
  fs.rmSync(answerFile, { force: true });

  return answer === 'allow';
};

export const readBorrowRequests = () => {
  let names = [];

  try {
    names = fs.readdirSync(requestsDirectory());
  } catch {
    return [];
  }

  return names.filter((name) => {
    return name.endsWith('.json');
  }).flatMap((name) => {
    try {
      return [{
        id: name.slice(0, -'.json'.length),
        ...JSON.parse(fs.readFileSync(path.join(requestsDirectory(), name), 'utf8')),
      }];
    } catch {
      return [];
    }
  }).filter((request) => {
    return Date.now() - request.at < APPROVAL_TIMEOUT_MS;
  });
};

export const answerBorrowRequest = (params) => {
  const { id, isAllowed } = params;

  fs.writeFileSync(path.join(requestsDirectory(), `${id}.answer`), isAllowed ? 'allow' : 'deny');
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
      socket.write(`LIST ${String(code).trim()}\n`);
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

const requestLine = (params) => {
  const { address, line, timeoutMs, body: payload } = params;

  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host: address.host,
      port: address.port,
    });
    let body = '';

    if (timeoutMs) {
      socket.setTimeout(timeoutMs, () => {
        socket.destroy();
        reject(Object.assign(new Error(`${address.host} did not answer`), { code: 'ETIMEDOUT' }));
      });
    }

    socket.on('connect', () => {
      socket.write(`${line}\n`);

      if (payload) {
        socket.write(payload);
      }
    });

    socket.on('data', (chunk) => {
      body += chunk.toString();
    });

    socket.on('end', () => {
      resolve(body);
    });

    socket.on('error', reject);
  });
};

const revoked = () => {
  return Object.assign(new Error('the share no longer knows you'), { code: 'EREVOKED' });
};

export const sendMessage = async (params) => {
  const { address, code, text, repo } = params;

  const payload = Buffer.from(JSON.stringify({
    text: sanitizeMessage(text),
    repo: repo ?? '',
  }), 'utf8');
  const answer = await requestLine({
    address,
    line: `MSG ${String(code).trim()} ${payload.length}`,
    body: payload,
    timeoutMs: MESSAGE_TIMEOUT_MS,
  });

  if (answer.startsWith('OK ')) {
    return answer.slice('OK '.length).trim();
  }

  if (answer === BUSY_REPLY) {
    throw new Error(`they already have ${MAX_PENDING_PER_SENDER} of your messages waiting for approval`);
  }

  throw revoked();
};

export const fetchReplies = async (params) => {
  const { address, code } = params;

  const answer = await requestLine({
    address,
    line: `REPLIES ${String(code).trim()}`,
    timeoutMs: MESSAGE_TIMEOUT_MS,
  });

  if (answer === WRONG_CODE_REPLY || answer === LOCKED_REPLY || answer === NEEDS_APPROVAL_REPLY) {
    throw revoked();
  }

  const items = JSON.parse(answer);

  if (!Array.isArray(items)) {
    return [];
  }

  return items.map((item) => {
    return {
      from: isSafeName(item?.from) ? item.from : 'unknown',
      inReplyTo: typeof item?.inReplyTo === 'string' ? item.inReplyTo.slice(0, MAX_NAME_LENGTH) : '',
      text: sanitizeMessage(item?.text ?? ''),
      isDenied: Boolean(item?.isDenied),
      agent: sanitizeMessage(item?.agent ?? '').replace(/\n/g, ' ').slice(0, MAX_NAME_LENGTH * 2),
    };
  });
};

export const locateShare = async (target) => {
  if (isExplicitAddress(target)) {
    return parseShareAddress(target);
  }

  if (target.includes('.')) {
    try {
      await dns.lookup(target);
      return parseShareAddress(target);
    } catch {
      return resolveShare(target);
    }
  }

  return resolveShare(target);
};

export const readPeers = () => {
  return readConfig().peers ?? {};
};

export const savePeer = (params) => {
  const { name, address, key } = params;

  writeConfig({
    peers: {
      ...readPeers(),
      [name]: {
        address: `${address.host}:${address.port}`,
        key,
      },
    },
  });
};

export const askToBorrow = async (params) => {
  const { address, name } = params;

  const body = await requestLine({
    address,
    line: `HELLO ${name}`,
  });

  if (body.startsWith('OK ')) {
    return body.slice('OK '.length).trim();
  }

  if (body === LOCKED_REPLY) {
    throw new Error('they turned you down too many times. They need to share again');
  }

  throw new Error(`${address.host} said no`);
};

export const pingShare = async (params) => {
  const { address, code, apps } = params;

  const body = await requestLine({
    address,
    line: `PING ${String(code).trim()} ${apps.join(',')}`,
    timeoutMs: PING_TIMEOUT_MS,
  });

  if (body === WRONG_CODE_REPLY || body === LOCKED_REPLY) {
    throw Object.assign(new Error('the share no longer knows you'), { code: 'EREVOKED' });
  }

  const reply = checkShareReply(JSON.parse(body));

  if (!reply) {
    throw new Error(`${address.host} did not answer like a wormhole share`);
  }

  return reply;
};

export const relayPort = (params) => {
  const { address, remotePortFor, localPort, code } = params;

  const relay = (socket) => {
    const tunnel = net.connect({
      host: address.host,
      port: address.port,
    });

    tunnel.write(`PORT ${remotePortFor()} ${String(code).trim()}\n`);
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

const borrowEndedFile = () => {
  return path.join(STATE_DIRECTORY, 'borrow-ended.json');
};

export const saveBorrowEnded = (reason) => {
  fs.writeFileSync(borrowEndedFile(), JSON.stringify({
    reason,
  }));
};

export const readBorrowEnded = () => {
  let ended = null;

  try {
    ended = JSON.parse(fs.readFileSync(borrowEndedFile(), 'utf8'));
  } catch {
    return null;
  }

  fs.rmSync(borrowEndedFile(), { force: true });

  return ended;
};

const borrowStatusFile = () => {
  return path.join(STATE_DIRECTORY, 'borrow-status.json');
};

export const saveBorrowStatus = (status) => {
  fs.writeFileSync(borrowStatusFile(), JSON.stringify(status));
};

export const readBorrowStatus = () => {
  if (!backgroundPid('borrow')) {
    return {};
  }

  try {
    return JSON.parse(fs.readFileSync(borrowStatusFile(), 'utf8'));
  } catch {
    return {};
  }
};
