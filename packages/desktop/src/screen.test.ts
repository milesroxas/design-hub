import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PageState, Picked } from './contract.ts';
import { canvasBoard, dialsAsk, leadsTo, selectionFor, shortLine } from './screen.ts';

const board = { id: 'b', variant: 2, x: 0, y: 0, width: 390, height: 844 };
const state: PageState = {
  url: '/sample-list/?v=2#/items/4',
  title: 'Sample list',
  variants: ['Rows', 'Cards'],
  variant: 2,
  height: 900,
  dials: { Space: { gap: 4, tone: 'a' } },
  panels: [],
  moved: [{ panel: 'Space', name: 'gap', value: 4, initial: 2 }],
};

test('a path of the hub leads to a prototype, a guide, or the project', () => {
  const none = { slug: null, guide: null, variant: null, concept: null, at: '' };
  assert.deepEqual(leadsTo('/sample-list/?theme=dark&v=2#/items/4'), {
    slug: 'sample-list',
    guide: null,
    variant: 2,
    concept: null,
    at: '#/items/4',
  });
  assert.equal(leadsTo('/a/?v=2&concept=quiet').concept, 'quiet');
  assert.deepEqual(leadsTo('/guide/sample/#flows'), { ...none, guide: 'sample', at: '#flows' });
  for (const path of ['/', '', '/guide/']) assert.deepEqual(leadsTo(path), none, path);
});

test("an artboard says its page's variant and the dials that moved", () => {
  const read = canvasBoard('sample-list', board, state, true);
  assert.deepEqual([read.variant, read.address, read.moved], [2, state.url, { Space: { gap: 4 } }]);
  const loading = canvasBoard('sample-list', board, undefined, false);
  assert.deepEqual([loading.variant, loading.address, loading.dials], [null, '/sample-list/?v=2', null]);
  // As tall as its whole page, it still has the window it had.
  const whole = canvasBoard('sample-list', { ...board, height: 4310, window: 844 }, state, true);
  assert.deepEqual(whole.viewport, { width: 390, height: 844 });
});

test('a selection is named by its line, its strongest rules and its artboard', () => {
  const picked = {
    ref: 1,
    label: 'h3.card__title',
    words: 'Spring',
    src: 'prototypes/a/Card.tsx:42:7',
    chain: [],
    rules: [
      { file: 'kit/tokens.css', line: 1, column: 1, selector: '*' },
      { file: 'prototypes/a/Card.css', line: 14, column: 1, selector: '.card__title' },
    ],
  } as unknown as Picked;
  const said = selectionFor('sample-list', [board], [{ board: 'b', picked }]);
  assert.deepEqual(said?.labels, ['h3.card__title']);
  assert.equal(
    said?.note.split('\n')[1],
    '- `h3.card__title` “Spring” at prototypes/a/Card.tsx:42, styled by prototypes/a/Card.css:14 `.card__title`, kit/tokens.css:1 `*`, in sample-list variant 2 at 390px',
  );
  const drawn = { ...picked, src: null, chain: ['prototypes/a/Card.tsx:40:1'], rules: [] };
  assert.match(
    selectionFor('a', [], [{ board: 'b', picked: drawn }])?.note ?? '',
    /inside prototypes\/a\/Card\.tsx:40, in a$/,
  );
  assert.equal(selectionFor('a', [], []), null);
  assert.equal(shortLine('prototypes/a/Card.tsx:42:7'), 'Card.tsx:42');
});

test('dials worth keeping are asked for by panel, name and value', () => {
  assert.equal(dialsAsk('a', state.moved).split('\n')[1], '- Space, gap: `4` (now `2`)');
});

test('a concept says where its files are, with an element of it selected and with none', () => {
  const quiet = { ...board, concept: 'quiet' };
  const read = canvasBoard('a', quiet, undefined, true);
  assert.deepEqual(
    [read.address, 'folder' in read && read.folder],
    ['/a/?v=2&concept=quiet', 'concepts/a--quiet/'],
  );
  const said = selectionFor('a', [quiet], [], quiet, 'Quiet');
  assert.deepEqual(said?.labels, ['Quiet']);
  assert.match(said?.note ?? '', /`concepts\/a--quiet\/`/);
  assert.equal(selectionFor('a', [board], [], board), null, 'the prototype itself is no selection');
});
