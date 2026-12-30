import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Draft } from '../inspect/drafts.ts';
import { draftsIn, NO_STEPS, recorded, redrafted, stepped } from './history.ts';
import type { Board } from './layout.ts';

const boards = (x: number): Board[] => [{ id: 'a', variant: 1, x, y: 0, width: 390, height: 844 }];
const drafts = (to: string): Draft[] => [
  {
    key: 'words',
    board: 'a',
    ref: 1,
    find: { selector: 'h1' },
    label: 'h1',
    src: null,
    change: { kind: 'words', from: 'was', to, fixture: null },
  },
];

test('each change is a step back and forward, and a new one ends what was undone', () => {
  let history = recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(1) }, 0);
  history = recorded(history, { boards: boards(1) }, { boards: boards(2) }, 1);
  const one = stepped(history, { boards: boards(2), drafts: [] }, 'past');
  assert.deepEqual(one?.step, { boards: boards(1) });
  const two = stepped(one.history, { boards: boards(1), drafts: [] }, 'past');
  assert.deepEqual(two?.step, { boards: boards(0) });
  assert.equal(stepped(two.history, { boards: boards(0), drafts: [] }, 'past'), null);
  const again = stepped(two.history, { boards: boards(0), drafts: [] }, 'next');
  assert.deepEqual(again?.step, { boards: boards(1) });
  const other = recorded(again.history, { boards: boards(1) }, { boards: boards(9) }, 2);
  assert.equal(stepped(other, { boards: boards(9), drafts: [] }, 'next'), null);
});

test('artboards and hand edits go back in the order they were made', () => {
  let history = recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(1) }, 0);
  history = recorded(history, { drafts: [] }, { drafts: drafts('new') }, 1);
  const one = stepped(history, { boards: boards(1), drafts: drafts('new') }, 'past');
  assert.deepEqual(one?.step, { drafts: [] });
  assert.deepEqual(stepped(one.history, { boards: boards(1), drafts: [] }, 'past')?.step, {
    boards: boards(0),
  });
});

test('a run of typing is one step, until it pauses', () => {
  let history = recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(1) }, 0, 'width');
  history = recorded(history, { boards: boards(1) }, { boards: boards(2) }, 500, 'width');
  assert.equal(history.past.length, 1);
  history = recorded(history, { boards: boards(2) }, { boards: boards(3) }, 5000, 'width');
  assert.equal(history.past.length, 2);
});

test('nothing changed is no step, and a run back to where it began is passed over', () => {
  assert.equal(recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(0) }, 0), NO_STEPS);
  let history = recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(1) }, 0);
  history = recorded(history, { drafts: [] }, { drafts: drafts('n') }, 1, 'words');
  history = recorded(history, { drafts: drafts('n') }, { drafts: [] }, 2, 'words');
  assert.deepEqual(stepped(history, { boards: boards(1), drafts: [] }, 'past')?.step, { boards: boards(0) });
});

test('kept hand edits leave the history, and the artboards stay in it', () => {
  let history = recorded(NO_STEPS, { boards: boards(0) }, { boards: boards(1) }, 0);
  history = recorded(history, { drafts: drafts('one') }, { drafts: drafts('two') }, 1);
  const found = redrafted(history, (had) => had.map((d) => ({ ...d, ref: 7 })));
  assert.deepEqual(
    draftsIn(found).map((d) => d.ref),
    [7],
  );
  assert.deepEqual(redrafted(history, null).past, [{ boards: boards(0) }]);
});
