// What a person does to a deck by hand, as pure steps: each takes the deck and
// its notes and answers new ones, so an edit is one thing to save and one to
// undo. The editor (shell/desktop/deck) draws; this decides.
import {
  type DeckData,
  type GridPart,
  type Layout,
  layoutOf,
  type Part,
  type Place,
  type Slide,
  type SlideElement,
  sizeOf,
  stylesOf,
  type TextStyle,
} from './deck.ts';

/** A deck with its speaker notes, by slide id: the two files an edit writes. */
export type DeckDoc = { deck: DeckData; notes: Record<string, string> };

export type Found = {
  slide: Slide;
  element: SlideElement;
  /** The part itself: the element, or what a cell of it holds. */
  part: Part | GridPart;
  /** Whether it is in a cell of a grid, so it has no place of its own. */
  inCell: boolean;
};

/** The part with this id, wherever it is. */
export function findPart(deck: DeckData, id: string): Found | null {
  for (const slide of deck.slides)
    for (const element of slide.elements) {
      if (element.id === id) return { slide, element, part: element, inCell: false };
      const cell = element.type === 'grid' ? element.items.find((item) => item.id === id) : undefined;
      if (cell) return { slide, element, part: cell, inCell: true };
    }
  return null;
}

const idsOf = (deck: DeckData): Set<string> =>
  new Set(
    deck.slides.flatMap((s) => [
      s.id,
      ...s.elements.flatMap((e) => [e.id, ...(e.type === 'grid' ? e.items.map((item) => item.id) : [])]),
    ]),
  );

/** `stem`, or with the first number after it that no id in `taken` has. Takes it. */
function fresh(taken: Set<string>, stem: string): string {
  const base = stem.replace(/-\d+$/, '');
  let id = taken.has(stem) ? `${base}-2` : stem;
  for (let n = 3; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

const withSlides = (doc: DeckDoc, slides: Slide[]): DeckDoc => ({ ...doc, deck: { ...doc.deck, slides } });

const onSlide = (doc: DeckDoc, id: string, to: (slide: Slide) => Slide): DeckDoc =>
  withSlides(
    doc,
    doc.deck.slides.map((s) => (s.id === id ? to(s) : s)),
  );

/** Fields left out when they are undefined, so a cleared setting leaves the file. */
function patched<T extends object>(value: T, patch: object): T {
  const next = Object.entries({ ...value, ...patch }).filter(([, v]) => v !== undefined);
  return Object.fromEntries(next) as T;
}

/** Sets fields of one part, in a grid's cell or not. `undefined` takes a field away. */
export function patchPart(doc: DeckDoc, id: string, patch: object): DeckDoc {
  const to = (e: SlideElement): SlideElement => {
    if (e.id === id) return patched(e, patch);
    if (e.type !== 'grid' || !e.items.some((item) => item.id === id)) return e;
    return { ...e, items: e.items.map((item) => (item.id === id ? patched(item, patch) : item)) };
  };
  return withSlides(
    doc,
    doc.deck.slides.map((s) => {
      const elements = s.elements.map(to);
      return elements.every((e, i) => e === s.elements[i]) ? s : { ...s, elements };
    }),
  );
}

export const patchSlide = (doc: DeckDoc, id: string, patch: Partial<Omit<Slide, 'id'>>): DeckDoc =>
  onSlide(doc, id, (s) => patched(s, patch));

export const setNote = (doc: DeckDoc, slide: string, note: string): DeckDoc => ({
  ...doc,
  notes: { ...doc.notes, [slide]: note },
});

/** Changes one text style for the whole deck: the deck keeps a style of its own by that name. */
export const patchStyle = (doc: DeckDoc, name: string, patch: Partial<TextStyle>): DeckDoc => ({
  ...doc,
  deck: {
    ...doc.deck,
    styles: { ...doc.deck.styles, [name]: patched(stylesOf(doc.deck)[name], patch) },
  },
});

/** Changes the margins or grid of the whole deck. */
export const patchLayout = (doc: DeckDoc, patch: Partial<Layout>): DeckDoc => ({
  ...doc,
  deck: { ...doc.deck, layout: { ...doc.deck.layout, ...patch } },
});

/** Moves elements to new places at once. */
export const placeAll = (doc: DeckDoc, places: ReadonlyMap<string, Place>): DeckDoc =>
  [...places].reduce((next, [id, place]) => patchPart(next, id, place), doc);

/** Takes parts off their slides. A grid's cell goes with what it held. */
export const removeParts = (doc: DeckDoc, ids: readonly string[]): DeckDoc =>
  withSlides(
    doc,
    doc.deck.slides.map((s) => ({
      ...s,
      elements: s.elements
        .filter((e) => !ids.includes(e.id))
        .map((e) =>
          e.type === 'grid' ? { ...e, items: e.items.filter((item) => !ids.includes(item.id)) } : e,
        ),
    })),
  );

type Unnamed<T> = T extends unknown ? Omit<T, 'id'> : never;
export type NewElement = Unnamed<SlideElement>;

/** Puts new elements on a slide, over what is there, and says the ids they were given. */
export function addElements(
  doc: DeckDoc,
  slide: string,
  elements: readonly NewElement[],
): { doc: DeckDoc; ids: string[] } {
  const taken = idsOf(doc.deck);
  const named = elements.map((e) => renamed({ ...e, id: `${slide}-${e.type}` } as SlideElement, taken));
  return {
    doc: onSlide(doc, slide, (s) => ({ ...s, elements: [...s.elements, ...named] })),
    ids: named.map((e) => e.id),
  };
}

/** The element under ids of its own, and all it holds. */
function renamed(element: SlideElement, taken: Set<string>): SlideElement {
  const id = fresh(taken, element.id);
  if (element.type !== 'grid') return { ...element, id };
  return { ...element, id, items: element.items.map((item) => ({ ...item, id: fresh(taken, item.id) })) };
}

/** How far a copy sits from what it copies, so both are seen. */
const COPY_STEP = 32;

/** A copy of each element on `slide`, a step down and across, and the copies' ids. */
export function copyElements(doc: DeckDoc, slide: string, elements: readonly SlideElement[]) {
  const taken = idsOf(doc.deck);
  const copies = elements.map((e) =>
    renamed({ ...structuredClone(e), x: e.x + COPY_STEP, y: e.y + COPY_STEP }, taken),
  );
  return {
    doc: onSlide(doc, slide, (s) => ({ ...s, elements: [...s.elements, ...copies] })),
    ids: copies.map((e) => e.id),
  };
}

export type Layer = 'front' | 'forward' | 'backward' | 'back';

/** Moves an element over or under the others on its slide. */
export function layer(doc: DeckDoc, id: string, to: Layer): DeckDoc {
  const found = findPart(doc.deck, id);
  if (!found || found.inCell) return doc;
  return onSlide(doc, found.slide.id, (s) => {
    const at = s.elements.findIndex((e) => e.id === id);
    const last = s.elements.length - 1;
    const place = { front: last, back: 0, forward: Math.min(last, at + 1), backward: Math.max(0, at - 1) }[
      to
    ];
    return { ...s, elements: moved(s.elements, at, place) };
  });
}

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** A new empty slide after `after`, and its id. */
export function addSlide(doc: DeckDoc, after: string): { doc: DeckDoc; id: string } {
  const id = fresh(idsOf(doc.deck), 'slide');
  const at = doc.deck.slides.findIndex((s) => s.id === after) + 1;
  const slides = doc.deck.slides.toSpliced(at, 0, { id, name: 'New slide', elements: [] });
  return { doc: setNote(withSlides(doc, slides), id, ''), id };
}

/** A copy of a slide right after it, with its notes. */
export function duplicateSlide(doc: DeckDoc, id: string): { doc: DeckDoc; id: string } {
  const at = doc.deck.slides.findIndex((s) => s.id === id);
  const taken = idsOf(doc.deck);
  const slide = structuredClone(doc.deck.slides[at]);
  const copy: Slide = {
    ...slide,
    id: fresh(taken, id),
    elements: slide.elements.map((e) => renamed(e, taken)),
  };
  const next = withSlides(doc, doc.deck.slides.toSpliced(at + 1, 0, copy));
  return { doc: setNote(next, copy.id, doc.notes[id] ?? ''), id: copy.id };
}

/** Takes a slide away with its notes. The last one stays: a deck always has a slide. */
export function removeSlide(doc: DeckDoc, id: string): DeckDoc {
  if (doc.deck.slides.length < 2) return doc;
  const { [id]: _, ...notes } = doc.notes;
  return {
    ...withSlides(
      doc,
      doc.deck.slides.filter((s) => s.id !== id),
    ),
    notes,
  };
}

export const moveSlide = (doc: DeckDoc, from: number, to: number): DeckDoc =>
  from === to ? doc : withSlides(doc, moved(doc.deck.slides, from, to));

/** The smallest an element is dragged to. */
const LEAST = 16;
/** Which sides of an element a handle holds: `nw`, `e` and so on. */
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** An element's place after a handle is dragged by `dx`, `dy`. `ratio` keeps its shape. */
export function resized(place: Place, handle: Handle, dx: number, dy: number, ratio: boolean): Place {
  const [west, east] = [handle.includes('w'), handle.includes('e')];
  const [north, south] = [handle.includes('n'), handle.includes('s')];
  let width = Math.max(LEAST, place.width + (east ? dx : west ? -dx : 0));
  let height = Math.max(LEAST, place.height + (south ? dy : north ? -dy : 0));
  if (ratio && (east || west) && (north || south)) {
    const scale = Math.max(width / place.width, height / place.height);
    width = place.width * scale;
    height = place.height * scale;
  }
  return whole({
    x: west ? place.x + place.width - width : place.x,
    y: north ? place.y + place.height - height : place.y,
    width,
    height,
  });
}

/** Whole pixels: a place a person dragged to is never 127.6. */
const whole = ({ x, y, width, height }: Place): Place => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.round(width),
  height: Math.round(height),
});

/** The one place around several. */
export function around(places: readonly Place[]): Place {
  const x = Math.min(...places.map((p) => p.x));
  const y = Math.min(...places.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...places.map((p) => p.x + p.width)) - x,
    height: Math.max(...places.map((p) => p.y + p.height)) - y,
  };
}

/** How much of the room beside its words a text leaves before them. */
const BEFORE = { left: 0, center: 0.5, right: 1 };

/** Sets which way a text's lines go, with its words, seen at `seen`, staying where they are. */
export const alignText = (
  doc: DeckDoc,
  { id, width }: Place & { id: string },
  seen: Place,
  to: 'left' | 'center' | 'right',
): DeckDoc =>
  patchPart(doc, id, {
    align: to === 'left' ? undefined : to,
    x: Math.round(seen.x - (width - seen.width) * BEFORE[to]),
  });

export type Edge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

const ALIGNED: Record<Edge, (p: Place, box: Place) => Partial<Place>> = {
  left: (_, box) => ({ x: box.x }),
  center: (p, box) => ({ x: box.x + (box.width - p.width) / 2 }),
  right: (p, box) => ({ x: box.x + box.width - p.width }),
  top: (_, box) => ({ y: box.y }),
  middle: (p, box) => ({ y: box.y + (box.height - p.height) / 2 }),
  bottom: (p, box) => ({ y: box.y + box.height - p.height }),
};

const placeOf = ({ x, y, width, height }: Place): Place => ({ x, y, width, height });

/** `place` moved as far as what is seen of it goes, from `seen` to `to`: text is seen as its words alone. */
export const movedAs = (place: Place, seen: Place, to: Place): Place =>
  whole({ ...placeOf(place), x: place.x + to.x - seen.x, y: place.y + to.y - seen.y });

/** Lines elements up by what is seen of them: several with each other, one alone with its slide. */
export function align(
  doc: DeckDoc,
  slideId: string,
  ids: readonly string[],
  edge: Edge,
  seen: (element: SlideElement) => Place = placeOf,
): DeckDoc {
  const slide = doc.deck.slides.find((s) => s.id === slideId);
  const chosen = slide?.elements.filter((e) => ids.includes(e.id)) ?? [];
  if (!slide || !chosen.length) return doc;
  const places = chosen.map(seen);
  const box = chosen.length > 1 ? around(places) : { x: 0, y: 0, ...sizeOf(doc.deck.format, slide) };
  return placeAll(
    doc,
    new Map(
      chosen.map((e, i) => [e.id, movedAs(e, places[i], { ...places[i], ...ALIGNED[edge](places[i], box) })]),
    ),
  );
}

/** A line something snapped to, across the slide (`x`) or down it (`y`). */
export type Guide = { axis: 'x' | 'y'; at: number };

/** Where each column or row of the grid starts and ends. None when the slide has no room for them. */
export function tracks(size: number, margin: number, count: number, gutter: number): [number, number][] {
  const span = (size - 2 * margin - gutter * (count - 1)) / count;
  if (span < 1) return [];
  return Array.from({ length: count }, (_, i) => {
    const from = margin + i * (span + gutter);
    return [Math.round(from), Math.round(from + span)];
  });
}

/** The columns and rows of a slide's grid. */
export function gridOf(deck: DeckData, slide: Slide) {
  const { width, height } = sizeOf(deck.format, slide);
  const { margin, columns, rows, gutter } = layoutOf(deck);
  return { columns: tracks(width, margin, columns, gutter), rows: tracks(height, margin, rows, gutter) };
}

const ends = (from: number, length: number) => [from, from + length / 2, from + length];

/** The lines the start, the middle and the end of something can sit on, along one axis. */
type Lines = { start: number[]; middle: number[]; end: number[] };

function linesOf(
  size: number,
  margin: number,
  grid: readonly [number, number][],
  others: readonly number[],
): Lines {
  const any = [0, margin, size / 2, size - margin, size, ...others];
  // A column is filled from its start to its end, so nothing starts where one ends.
  return {
    start: [...any, ...grid.map(([from]) => from)],
    middle: any,
    end: [...any, ...grid.map(([, to]) => to)],
  };
}

/** Everything on a slide that something moved or sized lines up with: its edges, middle, margins and grid, and what else is on it. */
export function snapLines(deck: DeckData, slide: Slide, others: readonly Place[]): { x: Lines; y: Lines } {
  const { width, height } = sizeOf(deck.format, slide);
  const { margin } = layoutOf(deck);
  const { columns, rows } = gridOf(deck, slide);
  return {
    x: linesOf(
      width,
      margin,
      columns,
      others.flatMap((o) => ends(o.x, o.width)),
    ),
    y: linesOf(
      height,
      margin,
      rows,
      others.flatMap((o) => ends(o.y, o.height)),
    ),
  };
}
type SnapLines = ReturnType<typeof snapLines>;

/** How far to the line it sits on, and where that is. */
type Snap = { by: number; at: number };

/** The nearest line within `reach` of `edge`. With no reach there is none, even where the edge is on one. */
function nearest(edge: number, lines: readonly number[], reach: number): Snap | null {
  let best: Snap | null = null;
  for (const at of lines) {
    const by = at - edge;
    if (Math.abs(by) < reach && Math.abs(by) < Math.abs(best?.by ?? Infinity)) best = { by, at };
  }
  return best;
}

const nearer = (a: Snap | null, b: Snap | null) =>
  a && b ? (Math.abs(b.by) < Math.abs(a.by) ? b : a) : (a ?? b);

const guidesOf = (x: Snap | null, y: Snap | null): Guide[] => [
  ...(x ? [{ axis: 'x', at: x.at } as const] : []),
  ...(y ? [{ axis: 'y', at: y.at } as const] : []),
];

type Snapped = { place: Place; guides: Guide[] };

/** Where a moved place settles, by whichever of its edges or middle is nearest a line. */
export function snapped(place: Place, lines: SnapLines, reach: number): Snapped {
  const along = (from: number, length: number, { start, middle, end }: Lines) =>
    [start, middle, end].map((on, i) => nearest(ends(from, length)[i], on, reach)).reduce(nearer);
  const x = along(place.x, place.width, lines.x);
  const y = along(place.y, place.height, lines.y);
  return {
    place: whole({ ...placeOf(place), x: place.x + (x?.by ?? 0), y: place.y + (y?.by ?? 0) }),
    guides: guidesOf(x, y),
  };
}

/** The line the side a handle holds settles on, along one axis. Null when it holds neither side. */
function heldSnap(
  from: number,
  length: number,
  held: 'start' | 'end' | null,
  lines: Lines,
  reach: number,
): Snap | null {
  if (!held) return null;
  const [edge, still, way] = held === 'end' ? [from + length, from, 1] : [from, from + length, -1];
  return nearest(
    edge,
    // Never a line that would make it smaller than the least.
    lines[held].filter((at) => (at - still) * way >= LEAST),
    reach,
  );
}

const heldBy = (handle: Handle, start: string, end: string): 'start' | 'end' | null =>
  handle.includes(start) ? 'start' : handle.includes(end) ? 'end' : null;

/** Where a sized place settles: the sides its handle holds snap, the others stay. */
export function resizedTo(
  place: Place,
  handle: Handle,
  dx: number,
  dy: number,
  ratio: boolean,
  lines: SnapLines,
  reach: number,
): Snapped {
  const free = resized(place, handle, dx, dy, ratio);
  const [across, down] = [heldBy(handle, 'w', 'e'), heldBy(handle, 'n', 's')];
  let x = heldSnap(free.x, free.width, across, lines.x, reach);
  let y = heldSnap(free.y, free.height, down, lines.y, reach);
  let [width, height] = [
    free.width + (x?.by ?? 0) * (across === 'start' ? -1 : 1),
    free.height + (y?.by ?? 0) * (down === 'start' ? -1 : 1),
  ];
  // With its shape kept, one side can sit on a line and the other follows.
  if (ratio && across && down) {
    if (nearer(x, y) === x) y = null;
    else x = null;
    if (x) height = (width / place.width) * place.height;
    else if (y) width = (height / place.height) * place.width;
  }
  return {
    place: whole({
      x: across === 'start' ? free.x + free.width - width : free.x,
      y: down === 'start' ? free.y + free.height - height : free.y,
      width,
      height,
    }),
    guides: guidesOf(x, y),
  };
}

/** What was, what is and what was undone. `key` names the edit that made `now`, so a drag or a run of typing is one step. */
export type History = { past: DeckDoc[]; now: DeckDoc; next: DeckDoc[]; key: string | null };

const STEPS_KEPT = 200;

export const started = (now: DeckDoc): History => ({ past: [], now, next: [], key: null });

export function changed(history: History, now: DeckDoc, key: string | null = null): History {
  if (now === history.now) return history;
  if (key !== null && key === history.key) return { ...history, now, next: [] };
  return { past: [...history.past, history.now].slice(-STEPS_KEPT), now, next: [], key };
}

export function undone({ past, now, next }: History): History | null {
  const last = past.at(-1);
  return last ? { past: past.slice(0, -1), now: last, next: [now, ...next], key: null } : null;
}

export function redone({ past, now, next: [first, ...rest] }: History): History | null {
  return first ? { past: [...past, now], now: first, next: rest, key: null } : null;
}
