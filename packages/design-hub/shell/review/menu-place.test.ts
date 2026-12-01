import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeMenu } from '../../kit/ui/layer.ts';

const vp = { width: 1280, height: 800 };
const menu = { width: 200, height: 160 };
const box = (left: number, top: number, w = 32, h = 32) => ({ left, top, right: left + w, bottom: top + h });

test('a menu opens below its trigger when it fits, and grows from the trigger', () => {
  const at = placeMenu(box(600, 100), menu, vp, 'end');
  assert.deepEqual(at, { side: 'below', top: 136, left: 432, origin: '200px top' });
});

test('a menu opens above when below would leave the viewport', () => {
  const at = placeMenu(box(600, 700), menu, vp, 'start');
  assert.deepEqual(at, { side: 'above', top: 536, left: 600, origin: '0px bottom' });
});

test('a menu the viewport pushed sideways still grows from its trigger', () => {
  const at = placeMenu(box(40, 100), menu, vp, 'end');
  assert.equal(at.left, 8);
  assert.equal(at.origin, '64px top');
});

test('a menu stays inside its card: above, when below would leave the card', () => {
  const card = { left: 900, right: 1220, top: 300, bottom: 620 };
  const at = placeMenu(box(1180, 560), menu, vp, 'end', card);
  assert.equal(at.side, 'above');
  assert.equal(at.origin, '200px bottom');
});

test('a menu that fits its card on neither side takes the side that leaves it least', () => {
  const card = { left: 900, right: 1220, top: 500, bottom: 620 };
  assert.equal(placeMenu(box(1180, 510), menu, vp, 'end', card).side, 'below');
  assert.equal(placeMenu(box(1180, 580), menu, vp, 'end', card).side, 'above');
});

test('a card never sends a menu off the viewport', () => {
  const card = { left: 900, right: 1220, top: 20, bottom: 300 };
  assert.equal(placeMenu(box(1180, 60), menu, vp, 'end', card).side, 'below');
});
