// A presentation as data: what a deck's `deck.json` may hold, and the one
// check of it. The kit draws a deck (kit/Deck.tsx) only when it has no
// problem, so a slip in the file is named on the page and never half drawn.
// Every slide and element has an id of its own, unique in the deck, which a
// comment and an edit find it by after slides are reordered.
import { SLUG } from './feature.ts';

/** How one kind of text looks, in the slide's own pixels. Colours and fonts are tokens. */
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
};
export type ShapePart = {
  id: string;
  type: 'shape';
  shape: 'rectangle' | 'ellipse';
  fill: string;
  radius?: number;
};
/** What a grid's cell holds: any element but a grid. */
export type Part = TextPart | ImagePart | VideoPart | ShapePart;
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
export type Slide = { id: string; name: string; background?: string; elements: SlideElement[] };
export type DeckData = { format: 'slide'; styles?: Record<string, TextStyle>; slides: Slide[] };

/** The text styles every deck has. A deck's own `styles` add to them, or replace one by its name. */
export const TEXT_STYLES: Record<string, TextStyle> = {
  title: { size: 128, line: 132, weight: 700, tracking: -0.03 },
  heading: { size: 72, line: 80, weight: 700, tracking: -0.02 },
  subheading: { size: 44, line: 56, weight: 600, tracking: -0.01 },
  body: { size: 32, line: 48, weight: 400, color: '--text-secondary' },
  label: { size: 24, line: 32, weight: 600, color: '--text-tertiary' },
  caption: { size: 24, line: 36, weight: 400, color: '--text-tertiary' },
  quote: { size: 64, line: 80, weight: 500, tracking: -0.02 },
  number: { size: 160, line: 160, weight: 700, tracking: -0.04, color: '--text-brand-primary' },
};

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
  },
  image: { src: media, alt: text, fit: maybe(oneOf('cover', 'contain')) },
  video: { src: media, title: words, poster: maybe(media), play: maybe(oneOf('inline', 'modal')) },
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
const SLIDE: Rules = { name: words, background: maybe(token), elements: list };
const DECK: Rules = { format: oneOf('slide'), slides: list };

/** The check of one deck: what is wrong so far, the ids taken, and the text styles it has. */
type Check = { problems: string[]; ids: Set<string>; styles: Set<string> };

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
  fields(check, name, value, SLIDE, ['id']);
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

/** The deck a `deck.json` holds, or everything wrong with it, each problem named by the id it is at. */
export function readDeck(value: unknown): { deck: DeckData } | { problems: string[] } {
  if (!isRecord(value)) return { problems: ['deck.json must hold a deck: { format, slides }'] };
  const check: Check = { problems: [], ids: new Set(), styles: new Set(Object.keys(TEXT_STYLES)) };
  fields(check, 'deck', value, DECK, ['styles']);
  styles(check, value.styles);
  each(value.slides, (item, i) => slide(check, `slides[${i}]`, item));
  if (Array.isArray(value.slides) && !value.slides.length) check.problems.push('deck: it has no slides');
  return check.problems.length ? { problems: check.problems } : { deck: value as DeckData };
}

/** The files in `media/` a deck names, each once. */
export function mediaOf(deck: DeckData): string[] {
  const named = (part: Part | GridPart): (string | undefined)[] => {
    if (part.type === 'grid') return part.items.flatMap(named);
    if (part.type === 'image') return [part.src];
    return part.type === 'video' ? [part.src, part.poster] : [];
  };
  const all = deck.slides.flatMap((s) => s.elements.flatMap(named));
  return [...new Set(all.filter((name): name is string => Boolean(name)))];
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
