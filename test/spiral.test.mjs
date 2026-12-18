import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SPIRAL_CENTER_ROW, SPIRAL_HEIGHT, SPIRAL_WIDTH, renderSpiral } from '../lib/spiral.mjs';

test('renders a fixed-size frame so captions never shift', () => {
  for (const rotation of [0, 0.7, 2.1, 4.4]) {
    const lines = renderSpiral({
      rotation,
      useColor: false,
    });

    assert.equal(lines.length, SPIRAL_HEIGHT);

    for (const line of lines) {
      assert.equal([...line].length, SPIRAL_WIDTH);
    }
  }
});

test('keeps the center marker in the middle at any rotation', () => {
  const lines = renderSpiral({
    rotation: 1.3,
    useColor: false,
  });

  assert.equal([...lines[SPIRAL_CENTER_ROW]][Math.round((SPIRAL_WIDTH - 1) / 2)], '@');
});
