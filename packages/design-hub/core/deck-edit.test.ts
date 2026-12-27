import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDeck, type SlideElement } from './deck.ts';
import {
  addElements,
  addSlide,
  align,
  changed,
  copyElements,
  type DeckDoc,
  duplicateSlide,
  findPart,
  layer,
  moveSlide,
  patchPart,
  patchSlide,
  patchStyle,
  placeAll,
  redone,
  removeParts,
  removeSlide,
  resized,
  setNote,
  snapped,
  started,
  undone,
} from './deck-edit.ts';

const text = (id: string, x = 0, y = 0): SlideElement => ({
  id,
  type: 'text',
  style: 'body',
  text: id,
  x,
  y,
  width: 100,
  height: 50,
});
const grid: SlideElement = {
  id: 'grid',
  type: 'grid',
  columns: 2,
  gap: 8,
  items: [
    { id: 'cell', type: 'image', src: '', alt: '' },
    { id: 'words', type: 'text', style: 'body', text: '' },
  ],
  x: 0,
  y: 400,
  width: 800,
  height: 200,
};
const doc: DeckDoc = {
  deck: {
    format: 'slide',
    slides: [
      { id: 'one', name: 'One', elements: [text('a'), text('b', 300, 200), grid] },
      { id: 'two', name: 'Two', elements: [text('c')] },
    ],
  },
  notes: { one: 'Say hello', two: '' },
};
const good = ({ deck }: DeckDoc) => assert.ok('deck' in readDeck(deck), JSON.stringify(readDeck(deck)));
const idsOn = (d: DeckDoc, at = 0) => d.deck.slides[at].elements.map((e) => e.id);

test('a part is found on its slide and in a cell of a grid', () => {
  assert.equal(findPart(doc.deck, 'c')?.slide.id, 'two');
  const cell = findPart(doc.deck, 'cell');
  assert.deepEqual([cell?.element.id, cell?.inCell], ['grid', true]);
  assert.equal(findPart(doc.deck, 'nope'), null);
});

test('a change to one part leaves the other slides as they are, and undefined takes a field away', () => {
  const red = patchPart(doc, 'a', { color: '--text-error' });
  assert.equal(red.deck.slides[1], doc.deck.slides[1]);
  assert.equal(
    Object.hasOwn(patchPart(red, 'a', { color: undefined }).deck.slides[0].elements[0], 'color'),
    false,
  );
  const cell = findPart(patchPart(doc, 'cell', { alt: 'A cat' }).deck, 'cell');
  assert.equal(cell?.part.type === 'image' && cell.part.alt, 'A cat');
  assert.equal(patchSlide(doc, 'two', { name: 'Second' }).deck.slides[1].name, 'Second');
});

test('what is added or copied has ids of its own, and the deck still reads', () => {
  const added = addElements(doc, 'one', [
    { type: 'shape', shape: 'ellipse', fill: '--bg-primary', x: 0, y: 0, width: 10, height: 10 },
    { type: 'shape', shape: 'ellipse', fill: '--bg-primary', x: 0, y: 0, width: 10, height: 10 },
  ]);
  assert.deepEqual(added.ids, ['one-shape', 'one-shape-2']);
  good(added.doc);
  const copied = copyElements(doc, 'two', [text('a'), grid]);
  assert.deepEqual(copied.ids, ['a-2', 'grid-2']);
  assert.equal(copied.doc.deck.slides[1].elements[1].x, 32);
  good(copied.doc);
});

test('a slide is copied with its notes, and the last slide stays', () => {
  const { doc: twice, id } = duplicateSlide(doc, 'one');
  assert.deepEqual(
    twice.deck.slides.map((s) => s.id),
    ['one', 'one-2', 'two'],
  );
  assert.equal(twice.notes[id], 'Say hello');
  good(twice);
  good(duplicateSlide(twice, id).doc);
  const one = removeSlide(doc, 'one');
  assert.deepEqual(Object.keys(one.notes), ['two']);
  assert.equal(removeSlide(one, 'two'), one);
  const added = addSlide(doc, 'one');
  assert.deepEqual([added.id, added.doc.deck.slides[1].id], ['slide', 'slide']);
  assert.equal(moveSlide(doc, 0, 1).deck.slides[0].id, 'two');
  assert.equal(setNote(doc, 'two', 'Bye').notes.two, 'Bye');
});

test('parts are removed from slides and from cells, and move over and under each other', () => {
  const without = removeParts(doc, ['a', 'cell']);
  assert.deepEqual(idsOn(without), ['b', 'grid']);
  assert.equal(findPart(without.deck, 'cell'), null);
  assert.deepEqual(idsOn(layer(doc, 'a', 'front')), ['b', 'grid', 'a']);
  assert.deepEqual(idsOn(layer(doc, 'a', 'forward')), ['b', 'a', 'grid']);
  assert.deepEqual(idsOn(layer(doc, 'grid', 'back')), ['grid', 'a', 'b']);
  assert.deepEqual(idsOn(layer(doc, 'a', 'backward')), ['a', 'b', 'grid']);
  assert.equal(layer(doc, 'cell', 'front'), doc);
});

test('a handle moves its own sides, never past the least size, and a held shape keeps its ratio', () => {
  const place = { x: 100, y: 100, width: 200, height: 100 };
  assert.deepEqual(resized(place, 'e', 50, 99, false), { ...place, width: 250 });
  assert.deepEqual(resized(place, 'nw', 20, 10, false), { x: 120, y: 110, width: 180, height: 90 });
  assert.deepEqual(resized(place, 'w', 500, 0, false), { x: 284, y: 100, width: 16, height: 100 });
  assert.deepEqual(resized(place, 'se', 200, 0, true), { x: 100, y: 100, width: 400, height: 200 });
});

test('one element lines up with its slide, several with each other', () => {
  assert.equal(align(doc, 'one', ['a'], 'center').deck.slides[0].elements[0].x, 910);
  assert.equal(align(doc, 'one', ['a'], 'bottom').deck.slides[0].elements[0].y, 1030);
  const both = align(doc, 'one', ['a', 'b'], 'right').deck.slides[0].elements;
  assert.deepEqual([both[0].x, both[1].x], [300, 300]);
  assert.equal(align(doc, 'one', [], 'left'), doc);
  const placed = placeAll(doc, new Map([['a', { x: 1, y: 2, width: 3, height: 4 }]]));
  assert.equal(placed.deck.slides[0].elements[0].height, 4);
});

test('a moved element snaps to the nearest line in reach, and to none out of it', () => {
  const [slide] = doc.deck.slides;
  const at = (x: number, y: number) =>
    snapped({ x, y, width: 100, height: 50 }, [text('b', 300, 200)], 'slide', slide, 8);
  assert.deepEqual(at(125, 206), {
    place: { x: 128, y: 200, width: 100, height: 50 },
    guides: [
      { axis: 'x', at: 128 },
      { axis: 'y', at: 200 },
    ],
  });
  assert.deepEqual(at(600.4, 700), { place: { x: 600, y: 700, width: 100, height: 50 }, guides: [] });
});

test('edits with one key are one step to undo, and a new edit ends what could be redone', () => {
  const [one, two, three] = ['1', '2', '3'].map((t) => setNote(doc, 'one', t));
  let history = changed(changed(started(doc), one, 'type'), two, 'type');
  assert.equal(history.past.length, 1);
  history = changed(history, three);
  const back = undone(history);
  assert.equal(back?.now, two);
  assert.equal(back && redone(back)?.now, three);
  assert.equal(back && changed(back, one).next.length, 0);
  assert.equal(undone(started(doc)), null);
  assert.equal(redone(started(doc)), null);
  assert.equal(changed(history, three), history);
});

test('a style changed for the deck starts from the one every deck has', () => {
  const next = patchStyle(doc, 'title', { size: 90, color: undefined });
  assert.deepEqual(next.deck.styles, { title: { size: 90, line: 132, weight: 700, tracking: -0.03 } });
  good(next);
});
