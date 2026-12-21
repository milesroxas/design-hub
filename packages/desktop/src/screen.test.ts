import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PageState, Picked } from './contract.ts';
import { canvasBoard, dialsAsk, hubBoard, selectionFor, shortLine } from './screen.ts';

const HUB = 'http://localhost:3100';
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

test("the hub's page is a prototype only when its address names one", () => {
  const at = (href: string) => hubBoard(HUB, ['sample-list'], { href, width: 900, height: 700 }, undefined);
  const list = at(`${HUB}/sample-list/?theme=dark&v=2#/items/4`);
  assert.equal(list.prototype, 'sample-list');
  assert.equal(list.address, '/sample-list/?theme=dark&v=2#/items/4');
  assert.equal(list.viewport.width, 900);
  for (const href of [
    `${HUB}/`,
    HUB,
    `${HUB}/guide/sample/`,
    `${HUB}/_studio/#/`,
    'https://x.example/sample-list/',
  ])
    assert.equal(at(href).prototype, null, href);
  assert.equal(hubBoard(HUB, [], null, undefined).address, '/');
});

test("an artboard says its page's variant and the dials that moved", () => {
  const read = canvasBoard('sample-list', board, state, true);
  assert.deepEqual([read.variant, read.address, read.moved], [2, state.url, { Space: { gap: 4 } }]);
  const loading = canvasBoard('sample-list', board, undefined, false);
  assert.deepEqual([loading.variant, loading.address, loading.dials], [null, '/sample-list/?v=2', null]);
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
