import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaOf, readDeck, slideAt, slideHash } from './deck.ts';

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
    words('a', { list: 'bullet', align: 'center', color: '--text-primary' }),
    { id: 'b', type: 'image', src: '', alt: '', fit: 'contain', ...place },
    { id: 'c', type: 'video', src: 'tour.mp4', title: 'Tour', poster: 'tour.jpg', play: 'modal', ...place },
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
  assert.match(problems(deck([{ id: 'a', type: 'prototype' }]))[0], /^a: type must be one of text, image/);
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
    /^h: type must be one of text, image, video, shape$/,
  );
  assert.ok(problems(grid(words('h'))).includes('h: x is not a field here'));
});

test("a deck's own style is used by name", () => {
  const styles = { huge: { size: 300, line: 300, weight: 700 } };
  assert.deepEqual(problems(deck([words('a', { style: 'huge' })], { styles })), []);
  assert.match(problems(deck([], { styles: { huge: { size: 1 } } }))[0], /^styles\.huge: line must be/);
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
