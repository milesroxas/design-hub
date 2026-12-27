import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** A theme's values by name: the first block of a file is light, and the last is dark. */
function values(css: string, theme: 'light' | 'dark') {
  const blocks = [...css.matchAll(/\{([^{}]*)\}/g)].map((found) => found[1]);
  const block = theme === 'light' ? blocks[0] : blocks[blocks.length - 1];
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((found) => [found[1], found[2]]),
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(`the app's ${theme} values are the hub's`, () => {
    const hub = values(read('../../design-hub/shell/surface.css'), theme);
    assert.ok(Object.keys(hub).length > 10);
    assert.deepEqual(values(read('./surface.css'), theme), hub);
  });
}
