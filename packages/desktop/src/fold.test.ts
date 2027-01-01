import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, along, edge, FEEL, land, leadAt, SIZES, shows, speedOf } from './fold.ts';

const size = SIZES.list;
const room = size.max;

test('an edge follows the hand inside its limits, and gives less and less past them', () => {
  assert.equal(edge(size, 250, room), 250);
  const [near, far] = [edge(size, size.min - 20, room), edge(size, size.min - 60, room)];
  assert.ok(near < size.min && near > size.min - 20 && far < near && far > size.min - 60);
  assert.ok(edge(size, 900, room) < room + 80);
  assert.ok(edge(size, -900, room) >= size.shut);
});

test('a release lands where the hand was going', () => {
  const from = (at: number, speed = 0) => land(size, { at, speed, room });
  assert.equal(from(230), 230);
  assert.equal(from(size.first + 12), size.first, 'near its first width it lands on it');
  assert.equal(from(size.min - 40), size.min, 'a small pull past the limit comes back');
  assert.equal(from(size.min - 80), null, 'a long one closes it');
  assert.equal(from(230, -1), null, 'and so does a throw');
  assert.equal(from(700), room);
});

test('the properties are never narrower than their fields need', () => {
  const { rail } = SIZES;
  assert.equal(rail.first, rail.min);
  assert.equal(land(rail, { at: 420, speed: 0, room: rail.max }), 420);
  assert.equal(land(rail, { at: rail.min - 30, speed: 0, room: rail.max }), rail.min);
});

test('a hand that rested before it let go throws nothing', () => {
  assert.equal(speedOf([{ time: 0, at: 0 }], 0), 0);
  assert.equal(
    speedOf(
      [
        { time: 0, at: 0 },
        { time: 40, at: 40 },
      ],
      200,
    ),
    0,
  );
  assert.equal(
    speedOf(
      [
        { time: 0, at: 0 },
        { time: 40, at: 40 },
      ],
      45,
    ),
    1,
  );
});

test('every feel comes to rest on its target, and a press never goes past it', () => {
  for (const [name, feel] of Object.entries(FEEL)) {
    const m = { at: 92, speed: 0, to: 272 };
    let [frames, most] = [0, 0];
    while (!advance(m, feel, 1 / 60) && frames < 120) {
      frames++;
      most = Math.max(most, m.at);
    }
    assert.equal(m.at, 272);
    assert.ok(frames < 60, `${name} rests within a second`);
    if (name === 'press') assert.ok(most <= 272);
  }
});

test('a panel is gone once closed, and all there from its narrowest width', () => {
  assert.equal(shows(size, size.shut), 0);
  assert.equal(shows(size, size.min), 1);
  assert.equal(shows(size, size.max), 1);
});

test('the window’s buttons end where the list’s rows do, clear of the Mac’s own', () => {
  assert.equal(leadAt(SIZES.list.first) + 100, SIZES.list.first - 8);
  assert.equal(leadAt(SIZES.list.min) + 100, SIZES.list.min - 8);
  assert.ok(leadAt(SIZES.list.min) >= 100);
});

test('the window’s buttons stay as the list closes, and go with an edge they stand at', () => {
  assert.equal(along(272, 272, { was: 200, at: 120, to: 8 }), 272);
  assert.equal(along(320, 272, { was: 320, at: 300, to: 272 }), 300);
  assert.equal(along(204, 272, { was: 108, at: 58, to: 8 }), 238, 'halfway there with the edge');
  assert.equal(along(204, 272, { was: 58, at: 8, to: 8 }), 272);
});
