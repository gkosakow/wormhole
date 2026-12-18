import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fitToWidth, lastLines, splitLines } from '../lib/watch.mjs';

test('splits complete lines and keeps the unfinished one for the next read', () => {
  assert.deepEqual(splitLines('', 'one\ntwo\nthr'), {
    lines: ['one', 'two'],
    rest: 'thr',
  });
});

test('joins the unfinished line from the previous read', () => {
  assert.deepEqual(splitLines('thr', 'ee\n'), {
    lines: ['three'],
    rest: '',
  });
});

test('strips carriage returns from Windows line endings', () => {
  assert.deepEqual(splitLines('', 'one\r\ntwo\r\n').lines, ['one', 'two']);
});

test('returns no lines until a newline arrives', () => {
  assert.deepEqual(splitLines('par', 'tial'), {
    lines: [],
    rest: 'partial',
  });
});

test('takes the last lines of a file without the trailing empty line', () => {
  assert.deepEqual(lastLines('a\nb\nc\n', 2), ['b', 'c']);
  assert.deepEqual(lastLines('a\nb', 5), ['a', 'b']);
  assert.deepEqual(lastLines('', 3), []);
});

test('cuts a line to its visible width and keeps its colors', () => {
  const line = '\x1b[32m[vite]\x1b[0m hmr update \x1b[2m/src/App.tsx\x1b[22m';

  assert.equal(fitToWidth(line, 100), `${line}\x1b[0m`);
  assert.equal(fitToWidth(line, 10), '\x1b[32m[vite]\x1b[0m hmr\x1b[0m');
  assert.equal(fitToWidth('plain text', 5), 'plain\x1b[0m');
});

test('drops cursor and screen codes that would break the layout', () => {
  assert.equal(fitToWidth('\x1b[2K\x1b[1Gready \x1b[32mok\x1b[39m', 50), 'ready \x1b[32mok\x1b[39m\x1b[0m');
});
