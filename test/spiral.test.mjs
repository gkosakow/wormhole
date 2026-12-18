import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ART_CENTER_COLUMN, ART_WIDTH, SPIRAL_CENTER_ROW, SPIRAL_HEIGHT, renderBanner, renderSpiral } from '../lib/spiral.mjs';

test('renders a fixed-size frame so captions never shift', () => {
  for (let rotation = 0; rotation < 20; rotation += 0.3) {
    const lines = renderSpiral({
      rotation,
      useColor: false,
    });

    assert.equal(lines.length, SPIRAL_HEIGHT);

    for (const line of lines) {
      assert.equal([...line].length, ART_WIDTH);
    }
  }
});

test('keeps the center marker in the middle at any rotation', () => {
  const lines = renderSpiral({
    rotation: 1.3,
    useColor: false,
  });

  assert.equal([...lines[SPIRAL_CENTER_ROW]][ART_CENTER_COLUMN], '@');
});

test('keeps every banner line the same width with captions in the starfield', () => {
  const captions = {
    [SPIRAL_CENTER_ROW - 1]: '\x1b[1mw o r m h o l e\x1b[22m',
    [SPIRAL_CENTER_ROW]: 'all your apps, one place',
  };

  for (let rotation = 0; rotation < 20; rotation += 0.3) {
    const widths = renderBanner({
      rotation,
      useColor: false,
      captions,
      gap: 4,
    }).map((line) => {
      return [...line.replace(/\x1b\[[0-9;]*m/g, '')].length;
    });

    assert.equal(new Set(widths).size, 1);
  }
});
