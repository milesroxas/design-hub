import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDeck, type SlideElement } from './deck.ts';
import {
  addElements,
  addSlide,
  align,
  alignText,
  changed,
  copyElements,
  type DeckDoc,
  duplicateSlide,
  findPart,
  type Handle,
  layer,
  moveSlide,
  patchLayout,
  patchPart,
  patchSlide,
  patchStyle,
  placeAll,
  redone,
  removeParts,
  removeSlide,
  resized,
  resizedTo,
  setNote,
  snapLines,
  snapped,
  started,
  tracks,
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

test('text lines up by its words, and stays where they are when its lines turn', () => {
  const [a] = doc.deck.slides[0].elements;
  const seen = { x: a.x + 10, y: a.y, width: 40, height: 20 };
  const x = (next: typeof doc) => next.deck.slides[0].elements[0].x;
  assert.equal(x(align(doc, 'one', ['a'], 'left', () => seen)), -10);
  assert.equal(x(align(doc, 'one', ['a'], 'right', () => seen)), 1920 - 40 - 10);
  assert.equal(x(alignText(doc, a, seen, 'left')), seen.x);
  assert.equal(x(alignText(doc, a, seen, 'right')), seen.x + 40 - a.width);
});

test('a moved element snaps to the nearest line in reach, and to none out of it', () => {
  const [slide] = doc.deck.slides;
  const at = (x: number, y: number) =>
    snapped({ x, y, width: 100, height: 50 }, snapLines(doc.deck, slide, [text('b', 300, 200)]), 8);
  assert.deepEqual(at(125, 206), {
    place: { x: 128, y: 200, width: 100, height: 50 },
    guides: [
      { axis: 'x', at: 128 },
      { axis: 'y', at: 200 },
    ],
  });
  assert.deepEqual(at(590.4, 600), { place: { x: 590, y: 600, width: 100, height: 50 }, guides: [] });
});

test('the grid fills the slide between its margins, and is none where there is no room', () => {
  assert.deepEqual(tracks(1000, 100, 3, 40), [
    [100, 340],
    [380, 620],
    [660, 900],
  ]);
  assert.deepEqual(tracks(200, 100, 3, 40), []);
});

test("the deck's own margins and grid are what things snap to", () => {
  const own = patchLayout(doc, { margin: 100, columns: 4, rows: 1, gutter: 40 });
  good(own);
  const lines = snapLines(own.deck, own.deck.slides[0], []);
  // Columns of 400: the second starts at 540 and ends at 940.
  const x = (from: number) => snapped({ x: from, y: 300, width: 200, height: 50 }, lines, 6);
  assert.deepEqual(x(543).guides, [{ axis: 'x', at: 540 }]);
  assert.equal(x(737).place.x, 740);
  // Nothing starts where a column ends.
  assert.deepEqual(x(500).guides, []);
  assert.deepEqual(x(537 - 200).guides, []);
});

test('a sized element snaps the sides its handle holds, and a held shape keeps its ratio', () => {
  const lines = snapLines(
    patchLayout(doc, { margin: 100, columns: 4, rows: 1, gutter: 40 }).deck,
    doc.deck.slides[0],
    [],
  );
  const place = { x: 540, y: 200, width: 200, height: 100 };
  const to = (handle: Handle, dx: number, dy: number, ratio = false, reach = 6) =>
    resizedTo(place, handle, dx, dy, ratio, lines, reach);
  assert.deepEqual(to('e', 197, 0), { place: { ...place, width: 400 }, guides: [{ axis: 'x', at: 940 }] });
  assert.deepEqual(to('w', -437, 0), {
    place: { ...place, x: 100, width: 640 },
    guides: [{ axis: 'x', at: 100 }],
  });
  assert.deepEqual(to('n', 0, -103), {
    place: { ...place, y: 100, height: 200 },
    guides: [{ axis: 'y', at: 100 }],
  });
  assert.deepEqual(to('se', 197, 0, true), {
    place: { ...place, width: 400, height: 200 },
    guides: [{ axis: 'x', at: 940 }],
  });
  // No reach is no snapping, not even where it lands on a line.
  assert.deepEqual(to('e', 200, 0, false, 0).guides, []);
  assert.deepEqual(to('e', 197, 0, false, 0), { place: { ...place, width: 397 }, guides: [] });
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
