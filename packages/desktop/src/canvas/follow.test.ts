import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Followed, followed } from './follow.ts';
import { type Board, TALLEST } from './layout.ts';

const board = (height: number, window: number | undefined = 800): Board => ({
  id: 'b',
  variant: 1,
  x: 0,
  y: 0,
  width: 1280,
  height,
  window,
});

/** What an artboard ends at, for a page that says this of each height of its frame. */
function settled(page: (frame: number) => { height: number; content: number }, height = 800) {
  let had: Followed | undefined;
  let now = height;
  for (let step = 0; step < 50; step++) {
    const to = followed(board(now), page(now), had, step * 100);
    had = to.had;
    if (to.height === null && step > 4) return { height: now, step };
    now = to.height ?? now;
  }
  return { height: now, step: 50 };
}

test('an artboard grows and shrinks to its page, and never under its window', () => {
  const page = (content: number) => (frame: number) => ({ height: Math.max(frame, content), content });
  assert.equal(settled(page(3200)).height, 3200);
  assert.equal(settled(page(2100), 3200).height, 2100);
  assert.equal(settled(page(300), 3200).height, 800);
  assert.equal(settled(page(1e6)).height, 1e6, 'the layout is what limits it');
  assert.equal(followed(board(TALLEST), { height: 1e6, content: 1e6 }, undefined, 0).height, null);
});

test('a page that grows with its frame is not followed for ever', () => {
  const grows = settled((frame) => ({ height: frame + 120, content: frame + 120 }));
  assert.ok(grows.step < 10 && grows.height < 1200, `${grows.height}`);
});

test('a page that says less than it needs does not shrink and grow for ever', () => {
  const lies = settled((frame) => ({ height: Math.max(frame, 1500), content: 900 }), 1500);
  assert.ok(lies.step < 20, `${lies.step}`);
});

test('one screen, or a project from before pages can be followed, is left as it is', () => {
  assert.equal(
    followed({ ...board(800), window: undefined }, { height: 2000, content: 2000 }, undefined, 0).height,
    null,
  );
  assert.equal(followed(board(800), { height: 2000 }, undefined, 0).height, null);
});
