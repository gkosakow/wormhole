import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BANNER_HEIGHT, SPIRAL_CENTER_ROW, createBanner } from '../lib/spiral.mjs';

const ANSI = /\x1b\[[0-9;]*m/g;
const FRAME_SECONDS = 1 / 60;

const CAPTIONS = {
  [SPIRAL_CENTER_ROW - 1]: '\x1b[1mw o r m h o l e\x1b[22m',
  [SPIRAL_CENTER_ROW]: 'your whole stack, folded into one',
};

const renderFrames = (params) => {
  const { count, colorMode } = params;

  const banner = createBanner();
  const frames = [];

  for (let frame = 0; frame < count; frame++) {
    frames.push(banner.render({
      time: frame * FRAME_SECONDS,
      delta: FRAME_SECONDS,
      captions: CAPTIONS,
      gap: 4,
      colorMode,
      random01: () => {
        return 0.5;
      },
    }));
  }

  return frames;
};

test('keeps every line of every frame the same width so captions never shift', () => {
  for (const colorMode of ['none', '256', 'truecolor']) {
    for (const lines of renderFrames({ count: 120, colorMode })) {
      assert.equal(lines.length, BANNER_HEIGHT);

      const widths = lines.map((line) => {
        return [...line.replace(ANSI, '')].length;
      });

      assert.equal(new Set(widths).size, 1);
    }
  }
});

test('keeps captions readable with a blank cell on each side', () => {
  const lines = renderFrames({ count: 1, colorMode: 'none' }).at(-1);

  assert.match(lines[SPIRAL_CENTER_ROW], / your whole stack, folded into one /);
});

test('draws the galaxy in braille dots', () => {
  const lines = renderFrames({ count: 30, colorMode: 'none' }).at(-1);
  const brailleCells = lines.join('').match(/[\u2801-\u28ff]/g) ?? [];

  assert.ok(brailleCells.length > 100);
});
