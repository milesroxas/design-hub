import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  embedUrl,
  layoutOf,
  mediaOf,
  prototypesOf,
  readDeck,
  sizeOf,
  slideAt,
  slideHash,
  stackOrder,
  stylesOf,
} from './deck.ts';

const place = { x: 0, y: 0, width: 100, height: 100 };
const words = (id: string, more = {}) => ({ id, type: 'text', style: 'body', text: 'Hi', ...place, ...more });
const deck = (elements: unknown[], more = {}) => ({
  format: 'slide',
  slides: [{ id: 'cover', name: 'Cover', elements }],
  ...more,
});
const problems = (value: unknown) => {
  const read = readDeck(value);
  return 'problems' in read ? read.problems : [];
};

test('a deck with every kind of element reads back as it was written', () => {
  const value = deck([
    words('a', { list: 'bullet', align: 'center', color: '--text-primary', fixed: true }),
    { id: 'b', type: 'image', src: '', alt: '', fit: 'contain', ...place },
    { id: 'c', type: 'video', src: 'tour.mp4', title: 'Tour', poster: 'tour.jpg', play: 'modal', ...place },
    { id: 'v', type: 'video', src: '', title: 'Talk', autoplay: false, loop: false, ...place },
    { id: 'd', type: 'shape', shape: 'ellipse', fill: '--bg-primary', ...place },
    {
      id: 'e',
      type: 'grid',
      columns: 2,
      gap: 0,
      items: [{ id: 'f', type: 'text', style: 'body', text: '' }],
      ...place,
    },
  ]);
  assert.deepEqual(readDeck(value), { deck: value });
});

test('what is not a deck, or has no slides, is one plain problem', () => {
  assert.deepEqual(problems([]), ['deck.json must hold a deck: { format, slides }']);
  assert.deepEqual(problems({ format: 'slide', slides: [] }), ['deck: it has no slides']);
  assert.deepEqual(problems({ format: 'slide' }), ['deck: slides must be a list']);
});

test('a problem names the element it is at, and a field no rule knows is one', () => {
  assert.deepEqual(problems(deck([words('a', { colour: 'red' })])), ['a: colour is not a field here']);
  assert.deepEqual(problems(deck([words('a', { width: 0 })])), ['a: width must be a number over 0']);
  assert.match(problems(deck([words('a', { color: '#f00' })]))[0], /^a: color must be the name of a token/);
  assert.match(problems(deck([words('a', { style: 'huge' })]))[0], /^a: no text style is called huge/);
  assert.deepEqual(problems(deck([{ id: 'a', type: 'video', src: '', title: 'A', loop: 'no', ...place }])), [
    'a: loop must be true or false',
  ]);
  assert.match(problems(deck([{ id: 'a', type: 'chart' }]))[0], /^a: type must be one of text, image/);
});

test('an id is kebab-case, starts with a letter, and is used once in the whole deck', () => {
  assert.deepEqual(problems(deck([words('cover')])), [
    'cover.elements[0]: the id cover is already used in this deck',
  ]);
  for (const id of ['2nd', 'Big Title', ''])
    assert.match(problems(deck([words(id)]))[0], /^cover\.elements\[0\]: id must be kebab-case/);
});

test('a grid holds no grid, and what it holds has no place of its own', () => {
  const grid = (item: unknown) =>
    deck([{ id: 'g', type: 'grid', columns: 1, gap: 0, items: [item], ...place }]);
  assert.match(
    problems(grid({ id: 'h', type: 'grid' }))[0],
    /^h: type must be one of text, image, video, prototype, shape$/,
  );
  assert.ok(problems(grid(words('h'))).includes('h: x is not a field here'));
});

test("a deck's own style is used by name", () => {
  const styles = { huge: { size: 300, line: 300, weight: 700 } };
  assert.deepEqual(problems(deck([words('a', { style: 'huge' })], { styles })), []);
  assert.match(problems(deck([], { styles: { huge: { size: 1 } } }))[0], /^styles\.huge: line must be/);
});

test("a deck's margins and grid are its format's until it sets its own", () => {
  assert.deepEqual(layoutOf({ format: 'rich' }), { margin: 128, columns: 12, rows: 6, gutter: 32 });
  assert.equal(layoutOf({ format: 'letter' }).margin, 72);
  assert.equal(layoutOf({ format: 'slide', layout: { margin: 0 } }).margin, 0);
  assert.deepEqual(problems(deck([], { layout: { columns: 8 } })), []);
  assert.deepEqual(problems(deck([], { layout: { columns: 0 } })), [
    'layout: columns must be a whole number over 0',
  ]);
  assert.match(problems(deck([], { layout: 8 }))[0], /^layout must hold/);
});

test('media is a file straight in media/, and each is listed once', () => {
  const image = (id: string, src: string) => ({ id, type: 'image', src, alt: '', ...place });
  assert.match(problems(deck([image('a', '../other/x.png')]))[0], /^a: src must be the name of a file/);
  const read = readDeck(deck([image('a', 'x.png'), image('b', 'x.png'), image('c', '')]));
  assert.ok('deck' in read);
  assert.deepEqual(mediaOf(read.deck), ['x.png']);
});

test('an address opens its slide, and the first when it names none', () => {
  const read = readDeck({
    format: 'slide',
    slides: ['one', 'two'].map((id) => ({ id, name: id, elements: [] })),
  });
  assert.ok('deck' in read);
  assert.equal(slideAt(read.deck, slideHash('two')), 1);
  assert.equal(slideAt(read.deck, '#/two?v=2'), 1);
  for (const hash of ['', '#/', '#/gone']) assert.equal(slideAt(read.deck, hash), 0);
});

test('a prototype on a slide is named by its folder and opened inside it', () => {
  const live = { id: 'p', type: 'prototype', prototype: 'sample-list', title: 'The list', ...place };
  const read = readDeck(deck([{ ...live, path: '?v=2#/items/42' }]));
  assert.ok('deck' in read);
  assert.deepEqual(prototypesOf(read.deck), ['sample-list']);
  for (const path of ['/other/', '../other/', 'https://example.com', 'a\\b'])
    assert.match(problems(deck([{ ...live, path }]))[0], /^p: path must be what follows the prototype/);
  assert.match(problems(deck([{ ...live, prototype: 'api' }]))[0], /^p: prototype must be the folder/);
});

test('the address of a prototype on a slide is marked, and keeps its own query and hash', () => {
  const part = { id: 'p', type: 'prototype', prototype: 'a', title: 'A' } as const;
  assert.equal(embedUrl('/', part), '/a/?embed=');
  assert.equal(embedUrl('/hub/', { ...part, path: '?v=2#/b' }), '/hub/a/?v=2&embed=#/b');
});

test('a format sets the size of a slide, and only a rich section says its own height', () => {
  const slide = { id: 'a', name: 'A', height: 600, elements: [] };
  assert.deepEqual(sizeOf('rich', slide), { width: 1920, height: 600 });
  assert.deepEqual(sizeOf('rich', { ...slide, height: undefined }), { width: 1920, height: 1080 });
  assert.equal(sizeOf('letter').width, 816);
  assert.deepEqual(problems({ format: 'slide', slides: [slide] }), ['a: height is not a field here']);
  assert.deepEqual(problems({ format: 'rich', slides: [slide] }), []);
});

test('text on paper is half the size, and a deck keeps its own styles as written', () => {
  const own = { size: 10, line: 12, weight: 400 };
  const styles = stylesOf({ format: 'letter', styles: { body: own } });
  assert.deepEqual([styles.title.size, styles.title.line, styles.body], [64, 66, own]);
  assert.equal(stylesOf({ format: 'slide' }).title.size, 128);
});

test('side by side columns stack whole, and what spans the slide keeps its place', () => {
  const at = (id: string, x: number, y: number, width = 100) => ({
    ...({ id, type: 'text', style: 'body', text: '' } as const),
    ...{ x, y, width, height: 10 },
  });
  const order = (elements: ReturnType<typeof at>[]) => stackOrder(elements).map((e) => e.id);
  const columns = [at('b2', 200, 20), at('a2', 0, 20), at('a1', 0, 10), at('b1', 200, 10)];
  assert.deepEqual(order([at('end', 0, 90, 300), ...columns, at('top', 0, 0, 300)]), [
    'top',
    'a1',
    'a2',
    'b1',
    'b2',
    'end',
  ]);
  assert.deepEqual(order([at('two', 0, 20), at('one', 0, 0)]), ['one', 'two']);
});
