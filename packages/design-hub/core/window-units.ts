// CSS lengths that follow the window's height, held at a height of their own. On the desktop
// app's canvas a frame can be as tall as its whole page: `100vh` there is still one window.

const UNIT = /(^|[\s(,:+*/])([+-]?(?:\d+\.?\d*|\.\d+))[sld]?(vh|vb|vmin|vmax)\b/gi;

/** The declarations, or one value, with every such length as it is in a window `height` tall. */
export const heldAt = (css: string, height: number): string =>
  css.replace(UNIT, (_, before: string, n: string, unit: string) => {
    const one = height / 100;
    const side = { vmin: 'min', vmax: 'max' }[unit.toLowerCase()];
    if (!side) return `${before}${Number((Number(n) * one).toFixed(3))}px`;
    // The width is the frame's own, and may change.
    return `${before}calc(${n} * ${side}(1vw, ${one}px))`;
  });
