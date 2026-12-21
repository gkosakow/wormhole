import fs from 'node:fs';
import path from 'node:path';

import { APP_LOGS_DIRECTORY } from './state.mjs';

const LOG_EXTENSION = '.log';
const APP_RGB = [[135, 215, 135], [255, 215, 95], [95, 215, 215], [255, 175, 95], [255, 135, 135], [95, 175, 255], [175, 135, 255], [255, 135, 255]];
const PREFIX_COLORS = ['38;5;114', '38;5;221', '38;5;80', '38;5;215', '38;5;210', '38;5;75', '38;5;141', '38;5;213'];

export const appRgb = (colorIndex) => {
  return APP_RGB[colorIndex % APP_RGB.length];
};
const BACKLOG_READ_BYTES = 64 * 1024;
const NON_COLOR_ESCAPES = /\x1b\[[0-9;?]*[ -\/]*[@-ln-~]|\x1b\][^\x07]*\x07|\x1b[^[\]]/g;
const COLOR_ESCAPE = /\x1b\[[0-9;]*m/g;
const RESET = '\x1b[0m';

export const splitLines = (pending, chunk) => {
  const lines = `${pending}${chunk}`.split('\n');
  const rest = lines.pop();

  return {
    lines: lines.map((line) => {
      return line.replace(/\r$/, '');
    }),
    rest,
  };
};

export const lastLines = (text, count) => {
  const lines = text.split('\n');

  if (lines.at(-1) === '') {
    lines.pop();
  }

  return lines.slice(-count);
};

const readFrom = (file, offset, size) => {
  const buffer = Buffer.alloc(size - offset);
  const descriptor = fs.openSync(file, 'r');

  try {
    fs.readSync(descriptor, buffer, 0, buffer.length, offset);
  } finally {
    fs.closeSync(descriptor);
  }

  return buffer.toString('utf8');
};

const listLogs = (names) => {
  fs.mkdirSync(APP_LOGS_DIRECTORY, { recursive: true });

  return fs.readdirSync(APP_LOGS_DIRECTORY).filter((file) => {
    return file.endsWith(LOG_EXTENSION);
  }).map((file) => {
    return {
      name: file.slice(0, -LOG_EXTENSION.length),
      file: path.join(APP_LOGS_DIRECTORY, file),
    };
  }).filter((log) => {
    return names.length === 0 || names.includes(log.name);
  });
};

export const paintApp = (text, colorIndex) => {
  const code = PREFIX_COLORS[colorIndex % PREFIX_COLORS.length];

  return `\x1b[${code}m${text}\x1b[0m`;
};

export const prefixFor = (params) => {
  const { name, colorIndex, width } = params;

  return `${paintApp(name.padEnd(width), colorIndex)} \x1b[2m│\x1b[0m`;
};

export const createLogReader = (params) => {
  const { names, backlogLines, onLines } = params;
  const followed = new Map();
  let isFirstPoll = true;

  return () => {
    const logs = listLogs(names);

    for (const { name } of logs) {
      if (!followed.has(name)) {
        followed.set(name, {
          offset: 0,
          pending: '',
          colorIndex: followed.size,
          isNew: true,
        });
      }
    }

    for (const { name, file } of logs) {
      let size;

      try {
        size = fs.statSync(file).size;
      } catch {
        continue;
      }

      const state = followed.get(name);

      if (state.isNew && isFirstPoll) {
        const start = Math.max(0, size - BACKLOG_READ_BYTES);
        const tail = readFrom(file, start, size);
        const wholeLines = start > 0 ? tail.slice(tail.indexOf('\n') + 1) : tail;

        onLines(name, lastLines(wholeLines, backlogLines), state.colorIndex);
        state.offset = size;
      }

      state.isNew = false;

      if (size < state.offset) {
        state.offset = 0;
        state.pending = '';
      }

      if (size === state.offset) {
        continue;
      }

      const { lines, rest } = splitLines(state.pending, readFrom(file, state.offset, size));

      state.offset = size;
      state.pending = rest;
      onLines(name, lines, state.colorIndex);
    }

    isFirstPoll = false;
  };
};

export const followAppLogs = (params) => {
  const { names, backlogLines, pollMs } = params;
  const seenNames = new Set();

  const poll = createLogReader({
    names,
    backlogLines,
    onLines: (name, lines, colorIndex) => {
      seenNames.add(name);

      const width = Math.max(...[...seenNames].map((seen) => {
        return seen.length;
      }));

      for (const line of lines) {
        process.stdout.write(`${prefixFor({
          name,
          colorIndex,
          width,
        })} ${line}\n`);
      }
    },
  });

  poll();
  setInterval(poll, pollMs);
};

export const padToWidth = (text, width) => {
  const fitted = fitToWidth(text, width);
  const visible = fitted.replace(COLOR_ESCAPE, '').length;

  return `${fitted}${' '.repeat(Math.max(0, width - visible))}`;
};

export const wrapToWidth = (params) => {
  const {
    text,
    width,
    maxRows,
  } = params;

  if (width <= 0) {
    return [RESET];
  }

  const clean = text.replace(NON_COLOR_ESCAPES, '');
  const rows = [];
  let row = '';
  let visible = 0;
  let active = '';
  let cursor = 0;
  let isCut = false;

  for (const match of [...clean.matchAll(COLOR_ESCAPE), null]) {
    const end = match ? match.index : clean.length;

    for (const character of clean.slice(cursor, end)) {
      if (visible === width) {
        rows.push(`${row}${RESET}`);
        row = active;
        visible = 0;
      }

      if (rows.length === maxRows) {
        isCut = true;
        break;
      }

      row += character;
      visible++;
    }

    if (isCut || !match) {
      break;
    }

    row += match[0];
    active = match[0] === RESET || match[0] === '\x1b[m' ? '' : `${active}${match[0]}`;
    cursor = match.index + match[0].length;
  }

  if (!isCut) {
    rows.push(`${row}${RESET}`);
    return rows;
  }

  return [...rows.slice(0, -1), `${fitToWidth(rows.at(-1), width - 1)}…`];
};

export const fitToWidth = (text, width) => {
  const clean = text.replace(NON_COLOR_ESCAPES, '');
  let visible = 0;
  let result = '';
  let cursor = 0;

  for (const match of [...clean.matchAll(COLOR_ESCAPE), null]) {
    const end = match ? match.index : clean.length;
    const plain = clean.slice(cursor, end);
    const room = width - visible;

    if (plain.length >= room) {
      return `${result}${plain.slice(0, Math.max(0, room))}${RESET}`;
    }

    result += plain;
    visible += plain.length;

    if (!match) {
      break;
    }

    result += match[0];
    cursor = match.index + match[0].length;
  }

  return `${result}${RESET}`;
};
