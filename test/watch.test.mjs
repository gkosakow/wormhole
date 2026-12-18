import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lastLines, splitLines } from '../lib/watch.mjs';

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
