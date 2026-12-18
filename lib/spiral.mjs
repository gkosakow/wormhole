const GLYPHS = [...'⣿⣷⣯⣟⡿⢿⣻⣽⣾⠿⠷⠯⠟⠻⠽⠾⠛⠙⠋⠉⠁'];
const COLORS = [255, 225, 219, 213, 177, 141, 105, 75, 69, 63];
const CENTER_GLYPH = '@';
const CENTER_COLOR = 255;
const ARMS = 2;
const TURNS = 1.5;
const THICKNESS = 0.6;
const SPREAD_STEP = 0.25;
const STEPS = 1500;

export const SPIRAL_WIDTH = 28;
export const SPIRAL_HEIGHT = 13;
export const SPIRAL_CENTER_ROW = Math.round((SPIRAL_HEIGHT - 1) / 2);

const paint = (text, code, useColor) => {
  if (!useColor) {
    return text;
  }

  return `\x1b[38;5;${code}m${text}\x1b[0m`;
};

export const spiralLevels = (rotation) => {
  const grid = Array.from({ length: SPIRAL_HEIGHT }, () => {
    return Array(SPIRAL_WIDTH).fill(null);
  });

  const centerX = (SPIRAL_WIDTH - 1) / 2;
  const centerY = (SPIRAL_HEIGHT - 1) / 2;
  const maxRadius = Math.min(centerX / 2, centerY);

  for (let arm = 0; arm < ARMS; arm++) {
    for (let step = 0; step <= STEPS; step++) {
      const progress = step / STEPS;
      const angle = progress * TURNS * Math.PI * 2 + (arm * Math.PI * 2) / ARMS + rotation;
      const radius = progress * maxRadius;

      for (let spread = -THICKNESS; spread <= THICKNESS; spread += SPREAD_STEP) {
        const distance = radius + spread * progress;
        const column = Math.round(centerX + Math.cos(angle) * distance * 2);
        const row = Math.round(centerY + Math.sin(angle) * distance);
        const isInside = row >= 0 && row < SPIRAL_HEIGHT && column >= 0 && column < SPIRAL_WIDTH;

        if (!isInside) {
          continue;
        }

        const level = Math.min(GLYPHS.length - 1, Math.floor(progress * GLYPHS.length));

        if (grid[row][column] === null || level < grid[row][column]) {
          grid[row][column] = level;
        }
      }
    }
  }

  grid[Math.round(centerY)][Math.round(centerX)] = -1;

  return grid;
};

export const renderSpiral = (params) => {
  const { rotation, useColor } = params;

  return spiralLevels(rotation).map((row) => {
    return row.map((level) => {
      if (level === null) {
        return ' ';
      }

      if (level === -1) {
        return useColor ? `\x1b[1m${paint(CENTER_GLYPH, CENTER_COLOR, true)}` : CENTER_GLYPH;
      }

      const color = COLORS[Math.floor((level / GLYPHS.length) * COLORS.length)];

      return paint(GLYPHS[level], color, useColor);
    }).join('');
  });
};
