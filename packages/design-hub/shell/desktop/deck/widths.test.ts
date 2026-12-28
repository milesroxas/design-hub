import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, closes, edge, fitted, SIZES } from './widths.ts';

const first = { slides: SIZES.slides.first, panel: SIZES.panel.first };

test('each panel has the width it was given, as long as the slide keeps its room', () => {
  assert.deepEqual(fitted(first, 1440, true).at, first);
  const wide = { slides: 900, panel: 900 };
  assert.deepEqual(fitted(wide, 2000, true).at, { slides: SIZES.slides.max, panel: SIZES.panel.max });
  for (const whole of [1101, 1160, 1300]) {
    const { at } = fitted(wide, whole, true);
    assert.ok(whole - at.slides - at.panel >= 360, `${whole}`);
  }
  assert.equal(fitted(wide, 641, false).at.panel, 281);
  assert.deepEqual(fitted({ slides: 0, panel: 0 }, 1440, true).at, {
    slides: SIZES.slides.min,
    panel: SIZES.panel.min,
  });
});

test('dragging one never pushes the other', () => {
  const kept = { slides: 300, panel: 280 };
  const { most } = fitted(kept, 1160, true);
  assert.equal(fitted({ ...kept, panel: most.panel }, 1160, true).at.slides, 300);
  assert.equal(fitted({ ...kept, slides: most.slides }, 1160, true).at.panel, 280);
});

test('an edge follows the hand inside its limits, and gives less and less past them', () => {
  assert.equal(edge('panel', 300, 480), 300);
  const [near, far] = [edge('panel', 220, 480), edge('panel', 160, 480)];
  assert.ok(near < 240 && near > 220 && far < near && far > 160);
  assert.ok(edge('panel', 900, 480) < 560);
  assert.equal(closes('slides', 100), false);
  assert.equal(closes('slides', 80), true);
});

test('an edge let go past its limit comes back to it within a second', () => {
  const m = { at: 540, speed: 0, to: 480 };
  let frames = 0;
  while (!advance(m, 1 / 60) && frames < 60) frames++;
  assert.equal(m.at, 480);
  assert.ok(frames < 60);
});
