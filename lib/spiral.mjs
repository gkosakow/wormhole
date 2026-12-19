const BANNER_ROWS = 15;
const ART_COLUMNS = 40;
const DOT_COLUMNS = 2;
const DOT_ROWS = 4;
const BRAILLE_BASE = 0x2800;
const BRAILLE_BITS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];

const ARMS = 6;
const DOTS_PER_ARM = 1000;
const INFALL_SPEED = 0.35;
const INFALL_SCALE = 0.25;
const TWIST = 6;
const TWIST_OFFSET = 0.15;
const TILT_X_DEGREES = 54;
const TILT_Y_DEGREES = -19;
const SIZE = 48;
const CAMERA_DISTANCE = 7;
const OUTER_RADIUS = 3.2;
const INNER_RADIUS = 0.18;
const FLOW_EXPONENT = 1.35;
const FUNNEL_DEPTH = 2.5;
const FUNNEL_CURVE = 3;
const FADE_OUT_FROM = 0.65;
const INNER_BRIGHTNESS = 2;
const INNER_SHADE_EXPONENT = 1.5;
const SCATTER_BASE = 0.1;
const SCATTER_GROWTH = 0.32;
const HEIGHT_JITTER = 0.05;
const PHASE_JITTER = 0.002;
const FADE_IN_RATE = 8;
const FADE_OUT_RATE = 10;
const AFTERGLOW = 0.97;
const AFTERGLOW_FRAME_RATE = 60;
const DOT_THRESHOLD = 0.5;
const PALETTE_STEPS = 18;
const BRIGHTNESS_STEPS = 5;

const BAKE_FRAME_RATE = 30;
const LOOP_FRAMES = Math.round(BAKE_FRAME_RATE / (INFALL_SPEED * INFALL_SCALE));
const MAX_CATCH_UP_STEPS = 3;
const TWINKLES_PER_LOOP = 5;
const TWINKLE_SPEED = (Math.PI * 2 * TWINKLES_PER_LOOP * BAKE_FRAME_RATE) / LOOP_FRAMES;

const OG_COLORS = [255, 225, 219, 213, 177, 141, 105, 75, 69, 63];
const COLOR_FLOOR = 0.4;
const SHOOTING_STAR_RGB = [255, 236, 200];
const SHOOTING_GAP_MIN_SECONDS = 15;
const SHOOTING_GAP_MAX_SECONDS = 40;
const SHOOTING_TAIL = 14;
const SHOOTING_TAIL_SPACING = 0.012;
const SHOOTING_CROSS_SECONDS = 1.5;
const SHOOTING_CROSS_RANGE_SECONDS = 0.8;
const SHOOTING_START_HEIGHT = 0.4;
const SHOOTING_DROP_SHARE = 0.2;
const SHOOTING_DROP_RANGE_SHARE = 0.25;
const SHOOTING_FADE_IN_SHARE = 0.1;
const SHOOTING_FADE_OUT_SHARE = 0.2;
const SHOOTING_OFFSCREEN = 20;

const STAR_DENSITY = 0.15;
const STAR_ATTEMPTS_PER_STAR = 12;
const STAR_MIN_SPACING = 1.3;
const STAR_ROW_ASPECT = 2;
const STAR_BAND_FREQUENCY = 0.09;
const STAR_BAND_SLOPE = 0.6;
const STAR_SPARSE_CHANCE = 0.3;
const STAR_MAGNITUDE_EXPONENT = 5;
const TWINKLE_LEVELS = 8;
const STAR_LIGHT_BASE = 0.18;
const STAR_LIGHT_RANGE = 0.55;
const STAR_LIGHT_BOOST = 1.4;
const BRIGHT_STAR_ABOVE = 0.75;
const SOFT_STAR_ABOVE = 0.45;
const BRIGHT_STAR_GLYPH = '•';
const BRIGHT_STAR_SPARKLE = '✦';
const SOFT_STAR_GLYPH = '·';
const FAINT_SHIMMER = 0.2;
const BRIGHT_SHIMMER = 0.5;
const TWINKLE_PEAK = 0.85;
const WARM_STAR_RGB = [255, 214, 150];
const COOL_STAR_RGB = [150, 190, 255];
const WHITE_STAR_RGB = [225, 228, 240];
const WARM_SHARE = 0.2;
const COOL_SHARE = 0.8;
const TINT_STRENGTH = 0.6;

const CAPTION_PADDING = 1;
const CAPTION_FIELD_TAIL = 6;
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;
const HASH_SCALE = 43758.5453;
const HASH_ROW = 12.9898;
const HASH_COLUMN = 78.233;
const XTERM_STEPS = [0, 95, 135, 175, 215, 255];
const XTERM_CUBE_START = 16;
const XTERM_GRAY_START = 232;
const XTERM_GRAY_COUNT = 24;
const XTERM_GRAY_BASE = 8;
const XTERM_GRAY_STEP = 10;
const RESET = '\x1b[0m';

export const SPIRAL_CENTER_ROW = Math.floor(BANNER_ROWS / 2);
export const BANNER_HEIGHT = BANNER_ROWS;

const mix = (from, to, amount) => {
  return from + (to - from) * amount;
};

const clamp = (value) => {
  return Math.min(1, Math.max(0, value));
};

const hash = (first, second, salt) => {
  const value = Math.sin(first * HASH_ROW + second * HASH_COLUMN + salt) * HASH_SCALE;

  return value - Math.floor(value);
};

const random = (seed) => {
  return hash(seed, 0, 0);
};

const gauss = (seed) => {
  return (random(seed) + random(seed + 0.31) + random(seed + 0.67) - 1.5) / 1.5;
};

const xtermRgb = (code) => {
  if (code >= XTERM_GRAY_START) {
    const value = XTERM_GRAY_BASE + (code - XTERM_GRAY_START) * XTERM_GRAY_STEP;

    return [value, value, value];
  }

  const index = code - XTERM_CUBE_START;

  return [XTERM_STEPS[Math.floor(index / 36)], XTERM_STEPS[Math.floor(index / 6) % 6], XTERM_STEPS[index % 6]];
};

const OG_RGB = OG_COLORS.map(xtermRgb);

const nearestStep = (value) => {
  return XTERM_STEPS.reduce((best, step, index) => {
    return Math.abs(step - value) < Math.abs(XTERM_STEPS[best] - value) ? index : best;
  }, 0);
};

const colorDistance = (code, rgb) => {
  const candidate = xtermRgb(code);

  return (candidate[0] - rgb[0]) ** 2 + (candidate[1] - rgb[1]) ** 2 + (candidate[2] - rgb[2]) ** 2;
};

const rgbToXterm = (rgb) => {
  const [red, green, blue] = rgb.map(nearestStep);
  const cube = XTERM_CUBE_START + red * 36 + green * 6 + blue;
  const average = (rgb[0] + rgb[1] + rgb[2]) / 3;
  const grayIndex = Math.min(XTERM_GRAY_COUNT - 1, Math.max(0, Math.round((average - XTERM_GRAY_BASE) / XTERM_GRAY_STEP)));
  const gray = XTERM_GRAY_START + grayIndex;

  return colorDistance(gray, rgb) < colorDistance(cube, rgb) ? gray : cube;
};

const paint = (params) => {
  const { text, rgb, colorMode } = params;

  if (colorMode === 'none') {
    return text;
  }

  const rounded = rgb.map((value) => {
    return Math.round(Math.min(255, Math.max(0, value)));
  });

  if (colorMode === 'truecolor') {
    return `\x1b[38;2;${rounded.join(';')}m${text}${RESET}`;
  }

  return `\x1b[38;5;${rgbToXterm(rounded)}m${text}${RESET}`;
};

const paletteRgb = (params) => {
  const { position, colorMode } = params;

  const scaled = clamp(position) * (OG_RGB.length - 1);
  const low = Math.floor(scaled);

  if (colorMode !== 'truecolor' || low >= OG_RGB.length - 1) {
    return OG_RGB[Math.round(scaled)];
  }

  return OG_RGB[low].map((value, channel) => {
    return mix(value, OG_RGB[low + 1][channel], scaled - low);
  });
};

const dim = (rgb, brightness) => {
  const level = COLOR_FLOOR + (1 - COLOR_FLOOR) * Math.min(1, brightness);

  return rgb.map((value) => {
    return value * level;
  });
};

const buildParticles = () => {
  const particles = [];

  for (let arm = 0; arm < ARMS; arm++) {
    for (let index = 0; index < DOTS_PER_ARM; index++) {
      const seed = arm * 10000 + index;

      particles.push({
        offset: index / DOTS_PER_ARM + random(seed) * PHASE_JITTER,
        armAngle: (arm / ARMS) * Math.PI * 2,
        scatter: gauss(seed + 0.2),
        height: gauss(seed + 0.5) * HEIGHT_JITTER,
        light: 0.65 + 0.35 * random(seed + 0.8),
      });
    }
  }

  return particles;
};

const tintedStar = (target) => {
  return target.map((value, channel) => {
    return mix(WHITE_STAR_RGB[channel], value, TINT_STRENGTH);
  });
};

const starGlyph = (params) => {
  const { magnitude, twinkle, dot } = params;

  if (magnitude > BRIGHT_STAR_ABOVE) {
    return twinkle > TWINKLE_PEAK ? BRIGHT_STAR_SPARKLE : BRIGHT_STAR_GLYPH;
  }

  if (magnitude > SOFT_STAR_ABOVE) {
    return SOFT_STAR_GLYPH;
  }

  return String.fromCharCode(BRAILLE_BASE + dot);
};

const starAt = (params) => {
  const { row, column, colorMode } = params;

  const tint = hash(row, column, 0.37);
  const magnitude = Math.pow(hash(row, column, 0.71), STAR_MAGNITUDE_EXPONENT);
  let rgb = WHITE_STAR_RGB;

  if (tint < WARM_SHARE) {
    rgb = tintedStar(WARM_STAR_RGB);
  }

  if (tint > COOL_SHARE) {
    rgb = tintedStar(COOL_STAR_RGB);
  }

  const dotRow = Math.floor(hash(row, column, 0.41) * DOT_ROWS);
  const dotColumn = Math.floor(hash(row, column, 0.59) * DOT_COLUMNS);
  const dot = BRAILLE_BITS[dotRow][dotColumn];
  const shimmer = mix(FAINT_SHIMMER, BRIGHT_SHIMMER, magnitude);

  const looks = Array.from({ length: TWINKLE_LEVELS }, (unused, level) => {
    const twinkle = level / (TWINKLE_LEVELS - 1);
    const light = STAR_LIGHT_BASE + (0.35 + 0.65 * magnitude) * STAR_LIGHT_RANGE * (1 - shimmer + shimmer * twinkle);

    return paint({
      text: starGlyph({
        magnitude,
        twinkle,
        dot,
      }),
      rgb: rgb.map((value) => {
        return value * light * STAR_LIGHT_BOOST;
      }),
      colorMode,
    });
  });

  return {
    phase: hash(row, column, 0.93) * Math.PI * 2,
    looks,
  };
};

const visibleLength = (text) => {
  return [...text.replace(ANSI_PATTERN, '')].length;
};

const createDotGrid = (columns) => {
  const width = columns * DOT_COLUMNS;
  const glow = new Float32Array(width * BANNER_ROWS * DOT_ROWS);
  const shade = new Float32Array(glow.length);

  const plot = (params) => {
    const { x, y, brightness, position } = params;

    const column = Math.round(x);
    const row = Math.round(y);
    const isOutside = column < 0 || row < 0 || column >= width || row >= BANNER_ROWS * DOT_ROWS;

    if (isOutside) {
      return;
    }

    const index = row * width + column;

    if (brightness > glow[index]) {
      glow[index] = brightness;
      shade[index] = position;
    }
  };

  const fade = (factor) => {
    let brightest = 0;

    for (let index = 0; index < glow.length; index++) {
      glow[index] *= factor;
      brightest = Math.max(brightest, glow[index]);
    }

    return brightest;
  };

  const cell = (row, column) => {
    let bits = 0;
    let brightest = 0;
    let position = 0;

    for (let dotRow = 0; dotRow < DOT_ROWS; dotRow++) {
      for (let dotColumn = 0; dotColumn < DOT_COLUMNS; dotColumn++) {
        const index = (row * DOT_ROWS + dotRow) * width + column * DOT_COLUMNS + dotColumn;

        if (glow[index] > DOT_THRESHOLD) {
          bits |= BRAILLE_BITS[dotRow][dotColumn];
        }

        if (glow[index] > brightest) {
          brightest = glow[index];
          position = shade[index];
        }
      }
    }

    return {
      bits,
      brightest,
      position,
    };
  };

  return {
    plot,
    fade,
    cell,
  };
};

const TILT_X = (TILT_X_DEGREES * Math.PI) / 180;
const TILT_Y = (TILT_Y_DEGREES * Math.PI) / 180;
const COS_X = Math.cos(TILT_X);
const SIN_X = Math.sin(TILT_X);
const COS_Y = Math.cos(TILT_Y);
const SIN_Y = Math.sin(TILT_Y);
const CENTER_Y = (BANNER_ROWS * DOT_ROWS) / 2;
const FOOTPRINT_SAMPLES = 16;

const funnelHeight = (depth) => {
  return FUNNEL_DEPTH * Math.pow(depth, FUNNEL_CURVE);
};

const project = (x, y, z) => {
  const turnedY = y * COS_X - z * SIN_X;
  const turnedZ = y * SIN_X + z * COS_X;
  const finalX = x * COS_Y + turnedZ * SIN_Y;
  const finalZ = -x * SIN_Y + turnedZ * COS_Y;
  const scale = (SIZE / 3) * CAMERA_DISTANCE / Math.max(1, CAMERA_DISTANCE + finalZ);

  return {
    x: ART_COLUMNS + finalX * scale,
    y: CENTER_Y + turnedY * scale,
  };
};

const placeParticle = (particle, flow) => {
  const phase = (particle.offset + flow) % 1;
  const radius = INNER_RADIUS + (OUTER_RADIUS - INNER_RADIUS) * Math.pow(1 - phase, FLOW_EXPONENT);
  const along = (radius - INNER_RADIUS) / (OUTER_RADIUS - INNER_RADIUS);
  const depth = 1 - along;
  const fadeProgress = clamp((depth - FADE_OUT_FROM) / (1 - FADE_OUT_FROM));
  const fadeOut = 1 - fadeProgress * fadeProgress * (3 - 2 * fadeProgress);
  const innerShade = mix(1, INNER_BRIGHTNESS, Math.pow(depth, INNER_SHADE_EXPONENT)) * fadeOut;
  const fadeIn = Math.min(1, phase * FADE_IN_RATE) * Math.min(1, (1 - phase) * FADE_OUT_RATE);
  const brightness = fadeIn * innerShade * (0.4 + 0.6 * depth) * particle.light;

  if (brightness <= DOT_THRESHOLD) {
    return null;
  }

  const scatter = particle.scatter * (SCATTER_BASE + along * SCATTER_GROWTH);
  const angle = particle.armAngle + TWIST * Math.log(radius + TWIST_OFFSET) + scatter;
  const point = project(Math.cos(angle) * radius, funnelHeight(depth) + particle.height * along, Math.sin(angle) * radius);

  return {
    x: point.x,
    y: point.y,
    brightness,
    position: along,
  };
};

const sampleFootprint = (params) => {
  const { particles, columns } = params;

  const lit = new Uint8Array(BANNER_ROWS * columns);

  for (let sample = 0; sample < FOOTPRINT_SAMPLES; sample++) {
    for (const particle of particles) {
      const placed = placeParticle(particle, sample / FOOTPRINT_SAMPLES);

      if (!placed) {
        continue;
      }

      const row = Math.floor(Math.round(placed.y) / DOT_ROWS);
      const column = Math.floor(Math.round(placed.x) / DOT_COLUMNS);
      const isInside = row >= 0 && row < BANNER_ROWS && column >= 0 && column < columns;

      if (isInside) {
        lit[row * columns + column] = 1;
      }
    }
  }

  return lit;
};

const fillRows = (params) => {
  const { lit, columns } = params;

  const filled = new Uint8Array(lit.length);

  for (let row = 0; row < BANNER_ROWS; row++) {
    const start = row * columns;
    const litColumns = [];

    for (let column = 0; column < columns; column++) {
      if (lit[start + column]) {
        litColumns.push(column);
      }
    }

    if (litColumns.length === 0) {
      continue;
    }

    filled.fill(1, start + litColumns[0], start + litColumns.at(-1) + 1);
  }

  return filled;
};

const placeStars = (params) => {
  const { columns, blocked } = params;

  const cells = columns * BANNER_ROWS;
  const target = Math.round(cells * STAR_DENSITY);
  const placed = [];

  for (let attempt = 0; attempt < target * STAR_ATTEMPTS_PER_STAR && placed.length < target; attempt++) {
    const column = Math.floor(random(attempt + 0.11) * columns);
    const row = Math.floor(random(attempt + 0.53) * BANNER_ROWS);
    const richness = (Math.sin(column * STAR_BAND_FREQUENCY + row * STAR_BAND_SLOPE) + 1) / 2;
    const keepChance = mix(STAR_SPARSE_CHANCE, 1, richness);

    if (random(attempt + 0.77) > keepChance || blocked[row * columns + column]) {
      continue;
    }

    const isCrowded = placed.some((star) => {
      return Math.hypot(star.column - column, (star.row - row) * STAR_ROW_ASPECT) < STAR_MIN_SPACING;
    });

    if (!isCrowded) {
      placed.push({
        row,
        column,
      });
    }
  }

  return placed;
};

const drawGalaxy = (params) => {
  const { grid, frame } = params;

  const flow = frame / LOOP_FRAMES;

  for (const particle of params.particles) {
    const placed = placeParticle(particle, flow);

    if (placed) {
      grid.plot(placed);
    }
  }
};

export const createBanner = () => {
  const particles = buildParticles();
  const shootingStars = [];
  let columns = 0;
  let colorMode = null;
  let galaxy = null;
  let trails = null;
  let trailsBrightest = 0;
  let stars = [];
  let lit = new Uint8Array(0);
  const paintedCells = new Map();
  let stepped = 0;
  let loop = [];
  let shootingClock = 0;
  let nextShootingStar = SHOOTING_GAP_MIN_SECONDS;

  const reset = (params) => {
    columns = params.width;
    colorMode = params.colorMode;
    paintedCells.clear();
    galaxy = createDotGrid(columns);
    trails = createDotGrid(columns);
    stepped = 0;
    loop = [];
    lit = fillRows({
      lit: sampleFootprint({
        particles,
        columns,
      }),
      columns,
    });
    stars = Array.from({ length: BANNER_ROWS }, () => {
      return Array(columns).fill(null);
    });

    const placed = placeStars({
      columns,
      blocked: lit,
    });

    for (const { row, column } of placed) {
      stars[row][column] = starAt({
        row,
        column,
        colorMode,
      });
    }
  };

  const paintGalaxyCells = () => {
    return Array.from({ length: BANNER_ROWS * columns }, (unused, index) => {
      const cell = galaxy.cell(Math.floor(index / columns), index % columns);

      if (!cell.bits) {
        return '';
      }

      lit[index] = 1;

      const position = Math.round(clamp(cell.position) * PALETTE_STEPS) / PALETTE_STEPS;
      const brightness = Math.round(Math.min(1, cell.brightest) * BRIGHTNESS_STEPS) / BRIGHTNESS_STEPS;
      const key = `${cell.bits},${position},${brightness}`;

      if (!paintedCells.has(key)) {
        paintedCells.set(key, paint({
          text: String.fromCharCode(BRAILLE_BASE + cell.bits),
          rgb: dim(paletteRgb({
            position,
            colorMode,
          }), brightness),
          colorMode,
        }));
      }

      return paintedCells.get(key);
    });
  };

  const stepGalaxy = () => {
    galaxy.fade(Math.pow(AFTERGLOW, AFTERGLOW_FRAME_RATE / BAKE_FRAME_RATE));
    drawGalaxy({
      grid: galaxy,
      particles,
      frame: stepped,
    });

    const isRecording = stepped >= LOOP_FRAMES;

    if (isRecording) {
      loop[stepped % LOOP_FRAMES] = paintGalaxyCells();
    }

    stepped += 1;
  };

  const galaxyCells = (frame) => {
    const isLooped = stepped >= LOOP_FRAMES * 2;

    if (isLooped) {
      return loop[frame % LOOP_FRAMES];
    }

    for (let step = 0; step < MAX_CATCH_UP_STEPS && stepped <= frame; step++) {
      stepGalaxy();
    }

    return loop[(stepped - 1) % LOOP_FRAMES] ?? paintGalaxyCells();
  };

  const moveShootingStars = (delta, random01) => {
    const width = columns * DOT_COLUMNS;

    trailsBrightest = trails.fade(Math.pow(AFTERGLOW, delta * AFTERGLOW_FRAME_RATE));
    shootingClock += delta;

    if (shootingClock > nextShootingStar) {
      shootingClock = 0;
      nextShootingStar = mix(SHOOTING_GAP_MIN_SECONDS, SHOOTING_GAP_MAX_SECONDS, random01());

      const leftToRight = random01() < 0.5;
      const height = BANNER_ROWS * DOT_ROWS;
      const travel = width + SHOOTING_OFFSCREEN * 2;
      const seconds = SHOOTING_CROSS_SECONDS + random01() * SHOOTING_CROSS_RANGE_SECONDS;
      const drop = height * (SHOOTING_DROP_SHARE + random01() * SHOOTING_DROP_RANGE_SHARE);
      const startX = leftToRight ? -SHOOTING_OFFSCREEN : width + SHOOTING_OFFSCREEN;

      shootingStars.push({
        x: startX,
        y: random01() * height * SHOOTING_START_HEIGHT,
        startX,
        travel,
        speedX: ((leftToRight ? 1 : -1) * travel) / seconds,
        speedY: drop / seconds,
        life: 0,
      });
    }

    for (const star of shootingStars) {
      const progress = Math.abs(star.x - star.startX) / star.travel;

      star.life = Math.max(0, Math.min(1, progress / SHOOTING_FADE_IN_SHARE, (1 - progress) / SHOOTING_FADE_OUT_SHARE));
    }

    for (const star of shootingStars) {
      for (let step = 0; step < SHOOTING_TAIL; step++) {
        const brightness = (1 - step / SHOOTING_TAIL) * star.life;

        trails.plot({
          x: star.x - star.speedX * step * SHOOTING_TAIL_SPACING,
          y: star.y - star.speedY * step * SHOOTING_TAIL_SPACING,
          brightness,
          position: 0,
        });
        trailsBrightest = Math.max(trailsBrightest, brightness);
      }

      star.x += star.speedX * delta;
      star.y += star.speedY * delta;
    }

    for (let index = shootingStars.length - 1; index >= 0; index--) {
      const star = shootingStars[index];
      const isGone = Math.abs(star.x - star.startX) >= star.travel;

      if (isGone) {
        shootingStars.splice(index, 1);
      }
    }
  };

  const trailCell = (row, column) => {
    if (trailsBrightest <= DOT_THRESHOLD) {
      return '';
    }

    const cell = trails.cell(row, column);

    if (!cell.bits) {
      return '';
    }

    return paint({
      text: String.fromCharCode(BRAILLE_BASE + cell.bits),
      rgb: dim(SHOOTING_STAR_RGB, cell.brightest),
      colorMode,
    });
  };

  const starCell = (row, column, time) => {
    const star = stars[row][column];

    if (!star || lit[row * columns + column]) {
      return ' ';
    }

    const twinkle = (Math.sin(time * TWINKLE_SPEED + star.phase) + 1) / 2;

    return star.looks[Math.min(TWINKLE_LEVELS - 1, Math.floor(twinkle * TWINKLE_LEVELS))];
  };

  const renderCells = (params) => {
    const {
      time,
      delta,
      captions,
      gap,
      random01 = Math.random,
    } = params;

    const widest = Math.max(...Object.values(captions).map(visibleLength));
    const width = ART_COLUMNS + gap + widest + CAPTION_FIELD_TAIL;

    if (width !== columns || params.colorMode !== colorMode) {
      reset({
        width,
        colorMode: params.colorMode,
      });
    }

    const cells = galaxyCells(Math.floor(time * BAKE_FRAME_RATE));

    moveShootingStars(delta, random01);

    const captionStart = ART_COLUMNS + gap;

    return Array.from({ length: BANNER_ROWS }, (unused, row) => {
      const caption = captions[row];
      const captionEnd = caption ? captionStart + visibleLength(caption) : -1;

      return Array.from({ length: columns }, (unusedCell, column) => {
        const isCaptionPadding = Boolean(caption) && (column === captionStart - CAPTION_PADDING || column === captionEnd);
        const isUnderCaption = Boolean(caption) && column > captionStart && column < captionEnd;

        if (caption && column === captionStart) {
          return caption;
        }

        if (isUnderCaption) {
          return '';
        }

        if (isCaptionPadding) {
          return ' ';
        }

        return trailCell(row, column) || cells[row * columns + column] || starCell(row, column, time);
      });
    });
  };

  const render = (params) => {
    return renderCells(params).map((row) => {
      return row.join('');
    });
  };

  return {
    render,
    renderCells,
  };
};
