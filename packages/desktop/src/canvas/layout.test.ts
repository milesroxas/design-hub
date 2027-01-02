import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  added,
  type Board,
  changed,
  fitted,
  GAP,
  inView,
  laidOut,
  type Rect,
  readKept,
  resized,
  running,
  settle,
  shownWhole,
  TALLEST,
  wholePage,
  withConcepts,
  zoomedAt,
} from './layout.ts';

let n = 0;
const id = () => `b${++n}`;
const board = (x: number, y: number, width = 400, height = 800): Board => ({
  id: id(),
  variant: 1,
  x,
  y,
  width,
  height,
});
const apart = (a: Rect, b: Rect) =>
  Math.max(b.x - a.x - a.width, a.x - b.x - b.width, b.y - a.y - a.height, a.y - b.y - b.height);
const allApart = (boards: Rect[]) =>
  boards.every((a, i) => boards.every((b, j) => j <= i || apart(a, b) >= GAP));

test('a first canvas shows each variant on a laptop and a phone, none overlapping', () => {
  const boards = laidOut(3, id);
  assert.equal(boards.length, 6);
  assert.deepEqual(
    boards.map((b) => b.variant),
    [1, 1, 2, 2, 3, 3],
  );
  assert.ok(allApart(boards));
  assert.equal(new Set(boards.map((b) => b.id)).size, 6);
  assert.equal(laidOut(0, id).length, 2, 'a prototype with no variants');
});

test('an artboard dropped on others goes to the nearest place that keeps the gap', () => {
  const boards = laidOut(3, id);
  // Every drop on a grid over the whole canvas.
  for (let x = -600; x < 6400; x += 370)
    for (let y = -900; y < 2200; y += 290) {
      const next = changed(boards, boards[4].id, { x, y });
      assert.ok(allApart(next), `${x},${y}`);
    }
  // A free place is taken as it is, and a small overlap moves a little.
  assert.deepEqual(settle(board(9000, 10.4), boards), { x: 9000, y: 10 });
  assert.deepEqual(settle(board(430, 0), [board(0, 0)]), { x: 480, y: 0 });
});

test('an artboard made larger moves off the ones beside it, and only it moves', () => {
  const [a, b] = [board(0, 0), board(480, 0)];
  const next = changed([a, b], a.id, { width: 900 });
  assert.ok(allApart(next));
  assert.deepEqual(next[1], b);
});

test('a new artboard stands beside the one it came from', () => {
  const a = board(0, 0);
  assert.equal(added([a], { id: 'x', variant: 2, width: 390, height: 844 }, a).x, 480);
  const b = board(480, 0);
  assert.ok(allApart([a, b, added([a, b], { id: 'x', variant: 2, width: 390, height: 844 }, a)]));
  assert.deepEqual(added([], { id: 'x', variant: 1, width: 390, height: 844 }).x, 0);
});

test('a zoom keeps the point under the pointer, within its limits', () => {
  const view = { x: 40, y: -20, zoom: 0.5 };
  const next = zoomedAt(view, 1.7, 300, 200);
  const world = (v: typeof view) => [(300 - v.x) / v.zoom, (200 - v.y) / v.zoom];
  for (const i of [0, 1]) assert.ok(Math.abs(world(view)[i] - world(next)[i]) < 1e-9);
  assert.equal(zoomedAt(view, 1000, 0, 0).zoom, 4);
  assert.equal(zoomedAt(view, 0, 0, 0).zoom, 0.05);
});

test('a fit shows every artboard whole', () => {
  const boards = laidOut(3, id);
  const window = { width: 900, height: 700 };
  const view = fitted(boards, window);
  for (const b of boards) {
    assert.ok(b.x * view.zoom + view.x >= 0 && (b.x + b.width) * view.zoom + view.x <= window.width);
    assert.ok(b.y * view.zoom + view.y >= 0 && (b.y + b.height) * view.zoom + view.y <= window.height);
  }
  assert.equal(fitted([board(0, 0, 200, 200)], window).zoom, 1);
});

test('pages in view run, and the ones seen last stay up to the limit', () => {
  const boards = [board(0, 0), board(1000, 0), board(2000, 0), board(3000, 0)];
  const [a, b, c] = boards.map((x) => x.id);
  const window = { width: 500, height: 500 };
  const at = (x: number) => ({ x: -x, y: 0, zoom: 1 });
  assert.ok(!inView(boards[1], at(0), window));
  assert.deepEqual(running([], boards, at(0), window, 2), [a]);
  assert.deepEqual(running([a], boards, at(1000), window, 2), [b, a]);
  assert.deepEqual(running([b, a], boards, at(2000), window, 2), [c, b]);
  assert.deepEqual(running(['gone'], boards, at(0), window, 2), [a]);
  const all = { x: 0, y: 0, zoom: 0.1 };
  assert.equal(running([], boards, all, window, 2).length, 4, 'what is in view always runs');
});

test('a canvas file that does not read is left out, and boards it overlaps are set apart', () => {
  for (const bad of [null, 'x', {}, { version: 2, prototypes: {} }, { version: 1, prototypes: [] }])
    assert.deepEqual(readKept(bad), { version: 1, prototypes: {} });
  const kept = readKept({
    version: 1,
    prototypes: {
      one: { boards: [board(0, 0), board(10, 0), { id: 'x' }], view: { x: 0, y: 0, zoom: 90 } },
      two: { boards: [] },
      three: null,
    },
  });
  assert.deepEqual(Object.keys(kept.prototypes), ['one']);
  assert.equal(kept.prototypes.one.boards.length, 2);
  assert.ok(allApart(kept.prototypes.one.boards));
  assert.equal(kept.prototypes.one.view, null);
});

test('an artboard as tall as its page stays in its place, and those under it make room', () => {
  const boards = [board(0, 0, 1280), board(1360, 0, 1280), board(0, 960), board(1360, 960)];
  const [one, two, phone, other] = wholePage(boards, boards[0].id, 3000.4);
  assert.deepEqual(one, { ...boards[0], height: 3001, window: 800 });
  assert.deepEqual(two, boards[1]);
  assert.equal(phone.y, other.y, 'the row under it stays a row');
  assert.ok(allApart([one, two, phone, other]));
  // There is room already for one beside it.
  const again = wholePage([one, two, phone, other], two.id, 2000);
  assert.deepEqual([again[0], again[2], again[3]], [one, phone, other]);
  // A page that grew since: its window is still the one it had.
  assert.equal(wholePage(again, one.id, 4000)[0].window, 800);
  assert.deepEqual(wholePage(boards, boards[0].id, 700), boards);
  // A page that got shorter takes its artboard with it, and not under its window.
  assert.equal(wholePage(again, one.id, 900)[0].height, 900);
  assert.equal(wholePage(again, one.id, 300)[0].height, 800);
  assert.equal(wholePage(boards, boards[0].id, 1e6)[0].height, TALLEST);
});

test('a height someone gives is the window’s, and a width leaves the page whole', () => {
  const [whole] = wholePage([board(0, 0)], `b${n}`, 9000);
  assert.equal(changed([whole], whole.id, { width: 500 })[0].window, 800);
  assert.equal('window' in changed([whole], whole.id, { height: 844 })[0], false);
  const file = { version: 1, prototypes: { a: { boards: [whole], view: null, whole: true } } };
  assert.deepEqual(readKept(JSON.parse(JSON.stringify(file))).prototypes.a.boards, [whole]);
});

test('an artboard shows the whole page or one screen, and keeps it through another size', () => {
  const tall = { ...board(0, 0), height: 3000, window: 800 };
  const [one] = shownWhole([tall], tall.id, false);
  assert.deepEqual([one.height, 'window' in one], [800, false]);
  assert.equal(shownWhole([one], tall.id, true)[0].window, 800);
  const phone = { width: 390, height: 844 };
  assert.deepEqual(
    [resized([tall], tall.id, phone)[0].window, resized([one], one.id, phone)[0].window],
    [844, undefined],
  );
});

test('a canvas from before whole pages shows them, but for a height given by hand', () => {
  const boards = [board(0, 0, 390, 844), board(1000, 0, 390, 700)];
  const read = (whole?: true) =>
    readKept({ version: 1, prototypes: { a: { boards, view: null, whole } } }).prototypes.a.boards;
  assert.deepEqual(
    read().map((b) => b.window),
    [844, undefined],
  );
  assert.deepEqual(
    read(true).map((b) => b.window),
    [undefined, undefined],
  );
});

test('each concept has an artboard, beside what it was copied from, and goes with its concept', () => {
  const a = { ...board(0, 0, 1280, 3000), variant: 2, window: 800 };
  const made = withConcepts([a], ['quiet'], id, { concept: 'quiet', from: a });
  assert.equal(made.length, 2);
  const { concept, variant, x, y, height, window } = made[1];
  assert.deepEqual(
    { concept, variant, x, y, height, window },
    { concept: 'quiet', variant: 2, x: 1360, y: 0, height: 800, window: 800 },
  );
  const more = withConcepts(made, ['quiet', 'loud'], id);
  assert.ok(allApart(more) && more[2].concept === 'loud');
  assert.deepEqual(
    withConcepts(more, ['loud'], id).map((b) => b.concept),
    [undefined, 'loud'],
  );
});
