import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldAt } from './window-units.ts';

test('a length of the window’s height is held at the height given', () => {
  assert.equal(
    heldAt('min-height: 100dvh; padding: 5vh 10vw;', 800),
    'min-height: 800px; padding: 40px 10vw;',
  );
  assert.equal(heldAt('100svh', 844), '844px');
  assert.equal(heldAt('calc(100lvh - 64px)', 844), 'calc(844px - 64px)');
  assert.equal(heldAt('min(75dvh,100dvh - 48px)', 800), 'min(600px,800px - 48px)');
  assert.equal(heldAt('translateY(-50vh)', 800), 'translateY(-400px)');
  assert.equal(heldAt('.5vh 1.5vh', 800), '4px 12px');
});

test('one of the shorter or longer side still follows the width', () => {
  assert.equal(heldAt('10vmin', 800), 'calc(10 * min(1vw, 8px))');
  assert.equal(heldAt('10dvmax', 800), 'calc(10 * max(1vw, 8px))');
});

test('what only looks like one stays', () => {
  for (const css of ['var(--space-10vh)', 'width: 50vw', 'url(a10vh.png)', 'color: #100'])
    assert.equal(heldAt(css, 800), css);
});
