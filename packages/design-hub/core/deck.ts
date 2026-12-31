// A presentation as data: what a deck's `deck.json` may hold, and the one
// check of it. The kit draws a deck (kit/Deck.tsx) only when it has no
// problem, so a slip in the file is named on the page and never half drawn.
// Every slide and element has an id of its own, unique in the deck, which a
// comment and an edit find it by after slides are reordered.
import { SLUG } from './feature.ts';
import { FORMATS } from './formats.ts';
import { isPrototypeSlug } from './prototype.ts';

/** How one kind of text looks, in the slide's own pixels. Colors and fonts are tokens. */
export type TextStyle = {
  size: number;
  line: number;
  weight: number;
  /** Letter spacing, in em. */
  tracking?: number;
  color?: string;
  font?: string;
};

export type TextPart = {
  id: string;
  type: 'text';
  /** A name in the deck's `styles`, or one of TEXT_STYLES. */
  style: string;
  /** A new line starts a line, or with `list` an item. */
  text: string;
  list?: 'bullet' | 'number';
  align?: 'left' | 'center' | 'right';
  color?: string;
  /** Its width was set by hand, so the editor's box shows all of it and not the words alone. */
  fixed?: boolean;
};
export type ImagePart = {
  id: string;
  type: 'image';
  /** A file in the deck's `media/` folder, or empty for a slot still to fill. */
  src: string;
  alt: string;
  fit?: 'cover' | 'contain';
};
export type VideoPart = {
  id: string;
  type: 'video';
  src: string;
  title: string;
  /** A picture in `media/`, shown before it plays. */
  poster?: string;
  /** Where it plays: in its place on the slide, or large over it. */
  play?: 'inline' | 'modal';
  /** Starts by itself, muted, when its slide is on screen. On when not given. */
  autoplay?: boolean;
  /** Starts again at its end. On when not given. */
  loop?: boolean;
};
export type ShapePart = {
  id: string;
  type: 'shape';
  shape: 'rectangle' | 'ellipse';
  fill: string;
  radius?: number;
};
/** A prototype of the same project, live in its place on the slide. */
export type PrototypePart = {
  id: string;
  type: 'prototype';
  /** Its folder under prototypes/. */
  prototype: string;
  /** What it opens at: what follows `/<prototype>/` in its address, such as `?v=2` or `#/items/42`. */
  path?: string;
  title: string;
};
/** What a grid's cell holds: any element but a grid. */
export type Part = TextPart | ImagePart | VideoPart | ShapePart | PrototypePart;
export type GridPart = {
  id: string;
  type: 'grid';
  columns: number;
  gap: number;
  /** The width of its pictures and videos over their height; 16:9 when not given. */
  ratio?: number;
  /** Row by row. */
  items: Part[];
};

/** Where an element is on its slide, in the slide's own pixels. */
export type Place = { x: number; y: number; width: number; height: number };
export type SlideElement = Place & (Part | GridPart);
export type Slide = {
  id: string;
  name: string;
  background?: string;
  /** A rich deck's section alone: how tall it is, 1080 when not given. */
  height?: number;
  elements: SlideElement[];
};
/**
 * `slide` is 16:9 and `letter` is US Paper, each one slide at a time. `rich`
 * is one page that scrolls: its slides are sections, each as tall as it says,
 * and on a narrow screen a section's elements stack.
 */
export const DECK_FORMATS = ['slide', 'letter', 'rich'] as const;
export type DeckFormat = (typeof DECK_FORMATS)[number];
/** What a slide's elements line up with, in the slide's own pixels: a margin on every side, and columns and rows inside it. */
export type Layout = { margin: number; columns: number; rows: number; gutter: number };
export type DeckData = {
  format: DeckFormat;
  styles?: Record<string, TextStyle>;
  /** What is not given is the format's own. */
  layout?: Partial<Layout>;
  slides: Slide[];
};

/** A slide's own size in px. */
export function sizeOf(format: DeckFormat, slide?: Slide): { width: number; height: number } {
  if (format === 'letter') return FORMATS.letter;
  const { width, height } = FORMATS.slide;
  return { width, height: (format === 'rich' && slide?.height) || height };
}

/** The text styles every deck has. A deck's own `styles` add to them, or replace one by its name. */
const TEXT_STYLES: Record<string, TextStyle> = {
  title: { size: 128, line: 132, weight: 700, tracking: -0.03 },
  heading: { size: 72, line: 80, weight: 700, tracking: -0.02 },
  subheading: { size: 44, line: 56, weight: 600, tracking: -0.01 },
  body: { size: 32, line: 48, weight: 400, color: '--text-secondary' },
  label: { size: 24, line: 32, weight: 600, color: '--text-tertiary' },
  caption: { size: 24, line: 36, weight: 400, color: '--text-tertiary' },
  quote: { size: 64, line: 80, weight: 500, tracking: -0.02 },
  number: { size: 160, line: 160, weight: 700, tracking: -0.04, color: '--text-brand-primary' },
};

/** The styles a deck's text can name: the ones every deck has, half the size on paper, and its own. */
export function stylesOf({ format, styles }: Pick<DeckData, 'format' | 'styles'>): Record<string, TextStyle> {
  if (format !== 'letter') return { ...TEXT_STYLES, ...styles };
  const paper = Object.entries(TEXT_STYLES).map(([name, style]) => [
    name,
    { ...style, size: style.size / 2, line: style.line / 2 },
  ]);
  return { ...Object.fromEntries(paper), ...styles };
}

/** The margins and grid of a deck: its format's, and what the deck sets of its own. */
export const layoutOf = ({ format, layout }: Pick<DeckData, 'format' | 'layout'>): Layout => ({
  ...(format === 'letter'
    ? { margin: 72, columns: 6, rows: 6, gutter: 16 }
    : { margin: 128, columns: 12, rows: 6, gutter: 32 }),
  ...layout,
});

type Rec = Record<string, unknown>;
/** What a value must be, in words, and whether it is. */
type Rule = { is: (v: unknown) => boolean; want: string };
type Rules = Record<string, Rule>;

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const text: Rule = { is: (v) => typeof v === 'string', want: 'text' };
const words: Rule = { is: (v) => typeof v === 'string' && v.trim() !== '', want: 'text, not empty' };
const number: Rule = { is: isNumber, want: 'a number' };
const positive: Rule = { is: (v) => isNumber(v) && v > 0, want: 'a number over 0' };
const notNegative: Rule = { is: (v) => isNumber(v) && v >= 0, want: 'a number, 0 or more' };
const count: Rule = { is: (v) => Number.isInteger(v) && Number(v) > 0, want: 'a whole number over 0' };
const yesNo: Rule = { is: (v) => typeof v === 'boolean', want: 'true or false' };
const list: Rule = { is: Array.isArray, want: 'a list' };
const token: Rule = {
  is: (v) => typeof v === 'string' && /^--[\w-]+$/.test(v),
  want: 'the name of a token, such as --text-primary',
};
/** One file straight in media/: no folder, so a deck never names a file outside its own. */
const media: Rule = {
  is: (v) => typeof v === 'string' && !/[/\\]/.test(v),
  want: 'the name of a file in media/, or "" for a slot to fill',
};
const prototype: Rule = {
  is: (v) => typeof v === 'string' && isPrototypeSlug(v),
  want: 'the folder of a prototype in this project',
};
/** Kept inside the prototype: a query, a hash, or a page under it. */
const inside: Rule = {
  is: (v) => typeof v === 'string' && !/^\/|\.\.|^[a-z]+:|\\/i.test(v),
  want: 'what follows the prototype in its address, such as ?v=2',
};
const oneOf = (...values: string[]): Rule => ({
  is: (v) => values.includes(v as string),
  want: `one of ${values.join(', ')}`,
});
const maybe = (rule: Rule): Rule => ({ is: (v) => v === undefined || rule.is(v), want: rule.want });

const PLACE: Rules = { x: number, y: number, width: positive, height: positive };
const PARTS: Record<string, Rules> = {
  text: {
    style: words,
    text,
    list: maybe(oneOf('bullet', 'number')),
    align: maybe(oneOf('left', 'center', 'right')),
    color: maybe(token),
    fixed: maybe(yesNo),
  },
  image: { src: media, alt: text, fit: maybe(oneOf('cover', 'contain')) },
  video: {
    src: media,
    title: words,
    poster: maybe(media),
    play: maybe(oneOf('inline', 'modal')),
    autoplay: maybe(yesNo),
    loop: maybe(yesNo),
  },
  prototype: { prototype, title: words, path: maybe(inside) },
  shape: { shape: oneOf('rectangle', 'ellipse'), fill: token, radius: maybe(notNegative) },
  grid: { columns: count, gap: notNegative, ratio: maybe(positive), items: list },
};
const STYLE: Rules = {
  size: positive,
  line: positive,
  weight: positive,
  tracking: maybe(number),
  color: maybe(token),
  font: maybe(token),
};
const LAYOUT: Rules = {
  margin: maybe(notNegative),
  columns: maybe(count),
  rows: maybe(count),
  gutter: maybe(notNegative),
};
const SLIDE: Rules = { name: words, background: maybe(token), elements: list };
const DECK: Rules = { format: oneOf(...DECK_FORMATS), slides: list };

/** The check of one deck: what is wrong so far, the ids taken, and the text styles it has. */
type Check = { problems: string[]; ids: Set<string>; styles: Set<string>; slide: Rules };

/** Each field against its rule. A field no rule knows is a slip of the pen, so it is a problem too. */
function fields(check: Check, at: string, value: Rec, rules: Rules, known: readonly string[] = []) {
  for (const [name, rule] of Object.entries(rules))
    if (!rule.is(value[name])) check.problems.push(`${at}: ${name} must be ${rule.want}`);
  for (const name of Object.keys(value))
    if (!(name in rules) && !known.includes(name)) check.problems.push(`${at}: ${name} is not a field here`);
}

/** Takes a thing's id, and says how the problems name the thing: its id, or where it is in the file. */
function identified(check: Check, at: string, value: Rec): string {
  const { id } = value;
  if (typeof id !== 'string' || !SLUG.test(id) || !/^[a-z]/.test(id)) {
    check.problems.push(`${at}: id must be kebab-case and start with a letter`);
    return at;
  }
  if (check.ids.has(id)) check.problems.push(`${at}: the id ${id} is already used in this deck`);
  check.ids.add(id);
  return id;
}

/** An element, or with `placed` false what a grid's cell holds. */
function element(check: Check, at: string, value: unknown, placed: boolean): void {
  if (!isRecord(value)) {
    check.problems.push(`${at} must be an element`);
    return;
  }
  const name = identified(check, at, value);
  const type = String(value.type);
  if (!Object.hasOwn(PARTS, type) || (!placed && type === 'grid')) {
    const types = Object.keys(PARTS).filter((t) => placed || t !== 'grid');
    check.problems.push(`${name}: type must be one of ${types.join(', ')}`);
    return;
  }
  fields(check, name, value, { ...PARTS[type], ...(placed ? PLACE : {}) }, ['id', 'type']);
  if (type === 'text' && typeof value.style === 'string' && !check.styles.has(value.style))
    check.problems.push(`${name}: no text style is called ${value.style} (${[...check.styles].join(', ')})`);
  if (type === 'grid') each(value.items, (item, i) => element(check, `${name}.items[${i}]`, item, false));
}

function each(value: unknown, visit: (item: unknown, index: number) => void): void {
  if (Array.isArray(value)) value.forEach(visit);
}

function slide(check: Check, at: string, value: unknown): void {
  if (!isRecord(value)) {
    check.problems.push(`${at} must be a slide`);
    return;
  }
  const name = identified(check, at, value);
  fields(check, name, value, check.slide, ['id']);
  each(value.elements, (item, i) => element(check, `${name}.elements[${i}]`, item, true));
}

function styles(check: Check, value: unknown): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    check.problems.push('styles must hold text styles by name');
    return;
  }
  for (const [name, style] of Object.entries(value)) {
    check.styles.add(name);
    if (isRecord(style)) fields(check, `styles.${name}`, style, STYLE);
    else check.problems.push(`styles.${name} must be a text style`);
  }
}

function layout(check: Check, value: unknown): void {
  if (value === undefined) return;
  if (isRecord(value)) fields(check, 'layout', value, LAYOUT);
  else check.problems.push('layout must hold the margin, columns, rows and gutter');
}

/** The deck a `deck.json` holds, or everything wrong with it, each problem named by the id it is at. */
export function readDeck(value: unknown): { deck: DeckData } | { problems: string[] } {
  if (!isRecord(value)) return { problems: ['deck.json must hold a deck: { format, slides }'] };
  const check: Check = {
    problems: [],
    ids: new Set(),
    styles: new Set(Object.keys(TEXT_STYLES)),
    slide: value.format === 'rich' ? { ...SLIDE, height: maybe(positive) } : SLIDE,
  };
  fields(check, 'deck', value, DECK, ['styles', 'layout']);
  styles(check, value.styles);
  layout(check, value.layout);
  each(value.slides, (item, i) => slide(check, `slides[${i}]`, item));
  if (Array.isArray(value.slides) && !value.slides.length) check.problems.push('deck: it has no slides');
  return check.problems.length ? { problems: check.problems } : { deck: value as DeckData };
}

/** Every part of a deck, a grid's own among them. */
const partsOf = (deck: DeckData): (Part | GridPart)[] =>
  deck.slides.flatMap((s) => s.elements.flatMap((e) => (e.type === 'grid' ? [e, ...e.items] : [e])));

/** The files in `media/` a deck names, each once. */
export function mediaOf(deck: DeckData): string[] {
  const named = partsOf(deck).flatMap((part) => {
    if (part.type === 'image') return [part.src];
    return part.type === 'video' ? [part.src, part.poster] : [];
  });
  return [...new Set(named.filter((name): name is string => Boolean(name)))];
}

/** The prototypes a deck shows, each once. */
export const prototypesOf = (deck: DeckData): string[] => [
  ...new Set(partsOf(deck).flatMap((part) => (part.type === 'prototype' ? [part.prototype] : []))),
];

/**
 * The order a slide's elements stack in on a narrow screen: down the slide
 * and across it, but where things sit side by side each column goes whole, so
 * a caption stays under its picture.
 */
export function stackOrder(elements: readonly SlideElement[]): SlideElement[] {
  const left = elements.toSorted((a, b) => a.y - b.y || a.x - b.x);
  const out: SlideElement[] = [];
  for (let next = left.shift(); next; next = left.shift()) {
    const top = next;
    out.push(top);
    const beside = left.some((e) => e.y < top.y + top.height && e.x !== top.x);
    const column = beside ? left.filter((e) => e.x === top.x && e.width === top.width) : [];
    for (const e of column) out.push(...left.splice(left.indexOf(e), 1));
  }
  return out;
}

/** The address of a prototype shown in a deck, under the site's base: marked, so its page leaves the hub's own parts out. */
export function embedUrl(base: string, { prototype, path = '' }: PrototypePart): string {
  const url = new URL(`${base}${prototype}/${path}`, 'http://hub');
  url.searchParams.set('embed', '');
  return url.pathname + url.search + url.hash;
}

/** A slide's address in its deck's page. */
export const slideHash = (id: string): string => `#/${id}`;

/** Which slide an address opens: its place in the deck, or the first for one that names none. */
export function slideAt(deck: DeckData, hash: string): number {
  const id = hash.replace(/^#\/?/, '').split('?')[0];
  return Math.max(
    0,
    deck.slides.findIndex((s) => s.id === id),
  );
}
