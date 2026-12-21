// Which declaration of a stylesheet an element shows, as the desktop app's
// inspector reads it: specificity, the order of the cascade, and the fields a
// person tunes. Pure: the page hands in the rules that match (their source from
// vite/source.ts), and gets back one row per declaration that still counts.
import type { Condition } from './desktop.ts';

/** A declaration as its source writes it. */
export type SourceDecl = { prop: string; value: string; important: boolean };

/** A rule as its source writes it. */
export type SourceRule = {
  file: string;
  line: number;
  column: number;
  /** As written: `.card`, `&:hover`, or `@media (...)` for declarations nested straight in one. */
  selector: string;
  /** What to match an element with: nesting resolved. */
  match: string;
  /** What it sits in, outermost first. */
  conditions: Condition[];
  /** Whether it is the project's file, which the app may write. */
  own: boolean;
  decls: SourceDecl[];
};

export type Specificity = readonly [number, number, number];

/** A selector list's parts, split at the commas outside brackets and quotes. */
export function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '\\') i++;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  parts.push(list.slice(from).trim());
  return parts.filter(Boolean);
}

const add = (a: Specificity, b: Specificity): Specificity => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const compareSpecificity = (a: Specificity, b: Specificity) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const strongest = (list: string): Specificity =>
  splitSelectors(list)
    .map(specificity)
    .reduce<Specificity>((a, b) => (compareSpecificity(a, b) >= 0 ? a : b), [0, 0, 0]);

/** The text of a bracket that opens at `at`, and where it ends. */
function bracket(text: string, at: number): { inner: string; end: number } {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '(' || text[i] === '[') depth++;
    else if (text[i] === ')' || text[i] === ']') {
      depth--;
      if (depth === 0) return { inner: text.slice(at + 1, i), end: i + 1 };
    }
  }
  return { inner: text.slice(at + 1), end: text.length };
}

const NAME = /^(?:\\.|[\w-]|[^\p{ASCII}])+/u;
/** Pseudo-elements that may be written with one colon. */
const OLD_ELEMENTS = ['before', 'after', 'first-line', 'first-letter'];

function pseudo(name: string, inner: string | null): Specificity {
  if (name === 'where') return [0, 0, 0];
  if (name === 'is' || name === 'not' || name === 'has') return strongest(inner ?? '');
  if (name === 'nth-child' || name === 'nth-last-child') {
    const of = inner?.split(/\sof\s/)[1];
    return add([0, 1, 0], of ? strongest(of) : [0, 0, 0]);
  }
  return OLD_ELEMENTS.includes(name) ? [0, 0, 1] : [0, 1, 0];
}

/** What one simple selector adds, by the mark before its name: none is a tag. */
function simple(mark: string, name: string, args: string | null): Specificity {
  if (mark === '#') return [1, 0, 0];
  if (mark === '.') return [0, 1, 0];
  return mark === ':' ? pseudo(name.toLowerCase(), args) : [0, 0, 1];
}

/** The simple selector at `at`: what it adds, and where the next one starts. */
function simpleAt(selector: string, at: number): { adds: Specificity; end: number } {
  if (selector[at] === '[') return { adds: [0, 1, 0], end: bracket(selector, at).end };
  const mark = selector.slice(at).match(/^(::|[#.:])?/)?.[0] ?? '';
  const name = selector.slice(at + mark.length).match(NAME)?.[0];
  if (!name) return { adds: [0, 0, 0], end: at + 1 };
  const end = at + mark.length + name.length;
  const args = mark.startsWith(':') && selector[end] === '(' ? bracket(selector, end) : null;
  return { adds: simple(mark, name, args?.inner ?? null), end: args?.end ?? end };
}

/** One selector's specificity (not a list's). */
export function specificity(selector: string): Specificity {
  let sum: Specificity = [0, 0, 0];
  for (let at = 0; at < selector.length; ) {
    const { adds, end } = simpleAt(selector, at);
    sum = add(sum, adds);
    at = end;
  }
  return sum;
}

/** A declaration that matches the element, with what decides which one shows. */
export type Found = SourceDecl & {
  rule: SourceRule | null;
  specificity: Specificity;
  /** Its place among the page's rules, first to last. An element's own style has none after it. */
  order: number;
  /** Its layer's place, or null outside any layer. */
  layer: number | null;
};

const layerRank = (d: Found) => (d.layer === null ? Number.POSITIVE_INFINITY : d.layer);

/** Sorts weakest first, by the cascade: importance, the element's own style, layers, specificity, order. */
export function byCascade(a: Found, b: Found): number {
  if (a.important !== b.important) return a.important ? 1 : -1;
  if ((a.rule === null) !== (b.rule === null)) return a.rule === null ? 1 : -1;
  const [x, y] = [layerRank(a), layerRank(b)];
  // Among important declarations the layers count the other way round.
  if (x !== y) return x < y === a.important ? 1 : -1;
  return compareSpecificity(a.specificity, b.specificity) || a.order - b.order;
}

// Every longhand a property sets, as far as the inspector's fields go. The
// inspector reads left to right, so `inline` is left and right.

const SIDES = ['top', 'right', 'bottom', 'left'];
const PARTS = ['width', 'style', 'color'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const sided = (name: string): [string, string[]][] => [
  [name, SIDES.map((s) => `${name}-${s}`)],
  [`${name}-block`, [`${name}-top`, `${name}-bottom`]],
  [`${name}-inline`, [`${name}-left`, `${name}-right`]],
  [`${name}-block-start`, [`${name}-top`]],
  [`${name}-block-end`, [`${name}-bottom`]],
  [`${name}-inline-start`, [`${name}-left`]],
  [`${name}-inline-end`, [`${name}-right`]],
];
const edges = (sides: string[], parts = PARTS) => sides.flatMap((s) => parts.map((p) => `border-${s}-${p}`));

const LONGHANDS = new Map<string, string[]>([
  ...sided('padding'),
  ...sided('margin'),
  ['gap', ['row-gap', 'column-gap']],
  ['border', edges(SIDES)],
  ...SIDES.map((s): [string, string[]] => [`border-${s}`, edges([s])]),
  ['border-block', edges(['top', 'bottom'])],
  ['border-inline', edges(['left', 'right'])],
  ...PARTS.map((p): [string, string[]] => [`border-${p}`, edges(SIDES, [p])]),
  ['border-radius', CORNERS.map((c) => `border-${c}-radius`)],
  ['background', ['background-color', 'background-image']],
  ['font', ['font-size', 'font-weight', 'line-height']],
]);

const longhands = (prop: string): string[] => LONGHANDS.get(prop) ?? [prop];

type FieldKind =
  | 'word'
  | 'space'
  | 'size'
  | 'type-size'
  | 'number'
  | 'color'
  | 'border'
  | 'radius'
  | 'shadow';
type Field = {
  prop: string;
  label: string;
  group: 'Layout' | 'Type' | 'Color' | 'Border' | 'Effects';
  kind: FieldKind;
  /** What the person picks from, for a field that takes a word. */
  words?: readonly string[];
  /** Shown only in these displays: a gap does nothing in a block. */
  in?: 'boxes' | 'flex';
  inherits?: true;
};

const PLACES = ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'];
const SPREADS = ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'];

/** What the inspector shows: what a person tunes most, in the order they read it. */
const FIELDS: readonly Field[] = [
  {
    prop: 'display',
    label: 'Display',
    group: 'Layout',
    kind: 'word',
    words: ['block', 'flex', 'grid', 'inline', 'inline-block', 'inline-flex', 'none'],
  },
  {
    prop: 'flex-direction',
    label: 'Direction',
    group: 'Layout',
    kind: 'word',
    words: ['row', 'column', 'row-reverse', 'column-reverse'],
    in: 'flex',
  },
  { prop: 'align-items', label: 'Align', group: 'Layout', kind: 'word', words: PLACES, in: 'boxes' },
  { prop: 'justify-content', label: 'Justify', group: 'Layout', kind: 'word', words: SPREADS, in: 'boxes' },
  { prop: 'gap', label: 'Gap', group: 'Layout', kind: 'space', in: 'boxes' },
  { prop: 'padding', label: 'Padding', group: 'Layout', kind: 'space' },
  { prop: 'margin', label: 'Margin', group: 'Layout', kind: 'space' },
  { prop: 'width', label: 'Width', group: 'Layout', kind: 'size' },
  { prop: 'height', label: 'Height', group: 'Layout', kind: 'size' },
  { prop: 'font-size', label: 'Size', group: 'Type', kind: 'type-size', inherits: true },
  { prop: 'font-weight', label: 'Weight', group: 'Type', kind: 'number', inherits: true },
  { prop: 'line-height', label: 'Line height', group: 'Type', kind: 'type-size', inherits: true },
  { prop: 'letter-spacing', label: 'Tracking', group: 'Type', kind: 'type-size', inherits: true },
  { prop: 'color', label: 'Text', group: 'Color', kind: 'color', inherits: true },
  { prop: 'background', label: 'Background', group: 'Color', kind: 'color' },
  { prop: 'border', label: 'Border', group: 'Border', kind: 'border' },
  { prop: 'border-radius', label: 'Radius', group: 'Border', kind: 'radius' },
  { prop: 'box-shadow', label: 'Shadow', group: 'Effects', kind: 'shadow' },
  { prop: 'opacity', label: 'Opacity', group: 'Effects', kind: 'number' },
];

/** One line of the inspector: a declaration that shows, or a field no rule sets. */
export type Row = {
  /** The field it is in: how the inspector names it and what it takes. */
  field: Field;
  prop: string;
  /** As the source writes it, or null when nothing sets it. */
  value: string | null;
  important: boolean;
  /** What the browser made of it. */
  computed: string;
  /** Whose it is: a rule of the project's, one of the kit's or a library's, the element's own style, or none. */
  from: 'own' | 'kit' | 'inline' | 'none';
  rule: Pick<SourceRule, 'file' | 'line' | 'column' | 'selector' | 'match' | 'conditions'> | null;
};

/** The declarations of one field that still count, the strongest of each longhand, shorthands first. */
export function winners(found: readonly Found[], field: string): Found[] {
  const wanted = longhands(field);
  const left = new Set(wanted);
  const kept: Found[] = [];
  for (const decl of [...found].sort(byCascade).reverse()) {
    const sets = longhands(decl.prop).filter((l) => left.has(l));
    if (sets.length === 0) continue;
    kept.push(decl);
    for (const l of sets) left.delete(l);
  }
  return kept.sort((a, b) => longhands(b.prop).length - longhands(a.prop).length);
}

/** The rows of an element, from every declaration that matches it. `computed` reads the browser's value. */
export function rowsOf(found: readonly Found[], computed: (prop: string) => string): Row[] {
  const display = computed('display');
  const flex = display.includes('flex');
  const boxes = flex || display.includes('grid');
  const shown = FIELDS.filter((f) => !f.in || (f.in === 'flex' ? flex : boxes));
  return shown.flatMap((field): Row[] => {
    const rows = winners(found, field.prop).map((d): Row => {
      const { rule } = d;
      return {
        field,
        prop: d.prop,
        value: d.value,
        important: d.important,
        computed: computed(d.prop),
        from: rule === null ? 'inline' : rule.own ? 'own' : 'kit',
        rule: rule && {
          file: rule.file,
          line: rule.line,
          column: rule.column,
          selector: rule.selector,
          match: rule.match,
          conditions: rule.conditions,
        },
      };
    });
    if (rows.length > 0) return rows;
    return [
      {
        field,
        prop: field.prop,
        value: null,
        important: false,
        computed: computed(field.prop),
        from: 'none',
        rule: null,
      },
    ];
  });
}

/**
 * The rule a new declaration goes in: the element's strongest own rule that
 * always holds and names it by more than its tag, a prototype's before the
 * kit's, whose rules draw every other screen too. Null when it has none.
 */
export function homeOf(found: readonly { rule: SourceRule; specificity: Specificity }[]): SourceRule | null {
  const named = found.filter(
    ({ rule, specificity: s }) =>
      rule.own && rule.conditions.length === 0 && !/[:&]/.test(rule.selector) && s[0] + s[1] > 0,
  );
  const mine = named.filter(({ rule }) => rule.file.startsWith('prototypes/'));
  const from = mine.length > 0 ? mine : named;
  // The plainest name for it: `.card` before `.page[data-density] .card`, the last of equals.
  return (
    from.reduce<(typeof from)[number] | null>(
      (best, one) => (best && compareSpecificity(best.specificity, one.specificity) < 0 ? best : one),
      null,
    )?.rule ?? null
  );
}
