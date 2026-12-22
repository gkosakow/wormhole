import assert from 'node:assert/strict';
import test from 'node:test';

import { createMouseReader } from '../lib/mouse.mjs';

test('wheel turns become lines and never reach the keys', () => {
  const read = createMouseReader();

  assert.deepEqual(read('\u001b[<64;10;5M\u001b[<64;10;5Mk'), {
    keys: 'k',
    linesUp: 4,
    clickedRows: [],
  });
  assert.equal(read('\u001b[<65;10;5M').linesUp, -2);
  assert.equal(read('\u001b[<68;10;5M').linesUp, 2);
});

test('a left click gives its row once, on press', () => {
  const read = createMouseReader();

  assert.deepEqual(read('\u001b[<0;10;5M\u001b[<0;10;5m\u001b[<2;10;7M').clickedRows, [4]);
});

test('sideways turns do nothing, and other keys pass through', () => {
  const read = createMouseReader();

  assert.deepEqual(read('\u001b[<66;1;1M\u001b[A\u001b'), {
    keys: '\u001b[A\u001b',
    linesUp: 0,
    clickedRows: [],
  });
});

test('an event split over two reads is still one event', () => {
  const read = createMouseReader();

  assert.deepEqual(read('a\u001b[<64;1'), {
    keys: 'a',
    linesUp: 0,
    clickedRows: [],
  });
  assert.deepEqual(read('0;5Mb'), {
    keys: 'b',
    linesUp: 2,
    clickedRows: [],
  });
});
