const GLYPHS = [...'⣿⣷⣯⣟⡿⢿⣻⣽⣾⠿⠷⠯⠟⠻⠽⠾⠛⠙⠋⠉⠁'];
const COLORS = [255, 225, 219, 213, 177, 141, 105, 75, 69, 63];
const CENTER_GLYPH = '@';
const CENTER_COLOR = 255;
const ARMS = 2;
const TURNS = 1.5;
const THICKNESS = 0.6;
const SPREAD_STEP = 0.25;
const STEPS = 1500;
const STAR_MARGIN = 6;
const STAR_DENSITY = 0.2;
const INNER_STAR_DENSITY = 0.05;
const INNER_RADIUS_PADDING = 0.5;
const STAR_KINDS = [
  {
    glyph: '.',
    share: 0.6,
    brightest: 244,
  },
  {
    glyph: '·',
    share: 0.3,
    brightest: 248,
  },
  {
    glyph: '+',
    share: 0.07,
    brightest: 252,
  },
  {
    glyph: '*',
    share: 0.04,
    brightest: 255,
  },
];
const STAR_DIMMEST = 240;
const TWINKLE_SPEED = 2;
const CAPTION_PADDING = 1;
const CAPTION_FIELD_TAIL = 6;
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;
const HASH_SCALE = 43758.5453;
const HASH_ROW = 12.9898;
const HASH_COLUMN = 78.233;
const HASH_SALT = 0.37;

export const SPIRAL_WIDTH = 28;
export const SPIRAL_HEIGHT = 13;
export const SPIRAL_CENTER_ROW = Math.round((SPIRAL_HEIGHT - 1) / 2);
export const ART_WIDTH = SPIRAL_WIDTH + STAR_MARGIN * 2;
export const ART_CENTER_COLUMN = STAR_MARGIN + Math.round((SPIRAL_WIDTH - 1) / 2);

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

const hash = (row, column, salt) => {
  const value = Math.sin(row * HASH_ROW + column * HASH_COLUMN + salt) * HASH_SCALE;

  return value - Math.floor(value);
};

const isInsideSpiral = (row, column) => {
  const centerX = STAR_MARGIN + (SPIRAL_WIDTH - 1) / 2;
  const centerY = (SPIRAL_HEIGHT - 1) / 2;
  const maxRadius = Math.min((SPIRAL_WIDTH - 1) / 4, centerY);
  const distance = Math.hypot((column - centerX) / 2, row - centerY);

  return distance <= maxRadius + INNER_RADIUS_PADDING;
};

const starKind = (row, column) => {
  const chance = hash(row, column, 0);

  if (isInsideSpiral(row, column)) {
    return chance < INNER_STAR_DENSITY ? STAR_KINDS[0] : null;
  }

  if (chance >= STAR_DENSITY) {
    return null;
  }

  let pick = hash(row, column, HASH_SALT);

  for (const kind of STAR_KINDS) {
    if (pick < kind.share) {
      return kind;
    }

    pick -= kind.share;
  }

  return STAR_KINDS[0];
};

const starColor = (params) => {
  const { kind, row, column, rotation } = params;

  const phase = hash(row, column, HASH_SALT * 2) * Math.PI * 2;
  const glow = (Math.sin(Math.abs(rotation) * TWINKLE_SPEED + phase) + 1) / 2;

  return Math.round(STAR_DIMMEST + (kind.brightest - STAR_DIMMEST) * glow);
};

export const renderSpiral = (params) => {
  const { rotation, useColor } = params;

  const margin = Array(STAR_MARGIN).fill(null);
  const canvas = spiralLevels(rotation).map((row) => {
    return [...margin, ...row, ...margin];
  });

  return canvas.map((row, rowIndex) => {
    return row.map((level, column) => {
      const kind = level === null ? starKind(rowIndex, column) : null;

      if (kind) {
        const color = starColor({
          kind,
          row: rowIndex,
          column,
          rotation,
        });

        return paint(kind.glyph, color, useColor);
      }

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

const starRun = (params) => {
  const {
    row,
    from,
    count,
    rotation,
    useColor,
  } = params;

  let run = '';

  for (let column = from; column < from + count; column++) {
    const kind = starKind(row, column);

    if (!kind) {
      run += ' ';
      continue;
    }

    const color = starColor({
      kind,
      row,
      column,
      rotation,
    });

    run += paint(kind.glyph, color, useColor);
  }

  return run;
};

export const renderBanner = (params) => {
  const {
    rotation,
    useColor,
    captions,
    gap,
  } = params;

  const visibleLength = (text) => {
    return text.replace(ANSI_PATTERN, '').length;
  };

  const widest = Math.max(...Object.values(captions).map(visibleLength));
  const fieldWidth = gap + widest + CAPTION_FIELD_TAIL;

  return renderSpiral({
    rotation,
    useColor,
  }).map((line, row) => {
    const caption = captions[row];

    if (!caption) {
      return `${line}${starRun({
        row,
        from: ART_WIDTH,
        count: fieldWidth,
        rotation,
        useColor,
      })}`;
    }

    const before = starRun({
      row,
      from: ART_WIDTH,
      count: gap - CAPTION_PADDING,
      rotation,
      useColor,
    });
    const afterStart = ART_WIDTH + gap + visibleLength(caption) + CAPTION_PADDING;
    const after = starRun({
      row,
      from: afterStart,
      count: ART_WIDTH + fieldWidth - afterStart,
      rotation,
      useColor,
    });
    const padding = ' '.repeat(CAPTION_PADDING);

    return `${line}${before}${padding}${caption}${padding}${after}`;
  });
};
