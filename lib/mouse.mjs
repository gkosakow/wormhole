const MOUSE_EVENT = /\u001b\[<(\d+);\d+;(\d+)([Mm])/g;
const UNFINISHED_EVENT = /\u001b\[<[\d;]*$/;
const MODIFIER_BITS = 4 | 8 | 16;
const LEFT_BUTTON = 0;
const PRESS = 'M';
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;
const WHEEL_LINES = 2;

export const MOUSE_ON = '\u001b[?1000h\u001b[?1006h';
export const MOUSE_OFF = '\u001b[?1006l\u001b[?1000l';

export const createMouseReader = () => {
  let unfinished = '';

  return (input) => {
    const text = `${unfinished}${input}`;
    const clickedRows = [];
    let linesUp = 0;

    unfinished = text.match(UNFINISHED_EVENT)?.[0] ?? '';

    const keys = text.slice(0, text.length - unfinished.length).replace(MOUSE_EVENT, (_, code, row, phase) => {
      const button = Number(code) & ~MODIFIER_BITS;
      const isClick = Number(code) === LEFT_BUTTON && phase === PRESS;

      if (isClick) {
        clickedRows.push(Number(row) - 1);
      }

      if (button === WHEEL_UP) {
        linesUp += WHEEL_LINES;
      }

      if (button === WHEEL_DOWN) {
        linesUp -= WHEEL_LINES;
      }

      return '';
    });

    return {
      keys,
      linesUp,
      clickedRows,
    };
  };
};
