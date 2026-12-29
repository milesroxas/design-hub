// The values the inspector offers and steps: which of the project's tokens suit a field, and
// a number moved by the arrow keys.

import type { Row, Token } from '../contract.ts';

type Field = Pick<Row['field'], 'prop' | 'kind'>;

const LENGTH = /^-?[\d.]+(px|rem|em|ch|%|vw|vh)$|^0$|^clamp\(|^calc\(|^min\(|^max\(/;
const COLOR =
  /^(#[\da-f]{3,8}|(rgb|hsl|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)a?\(.*\)|transparent|currentcolor|white|black)$/i;
const PLAIN = /^\d*\.?\d+$/;
/** What a token of each kind is called: a property's own names before its kind's. */
const NAMED: Record<string, RegExp> = {
  space: /^(?!.*(letter|track|word)).*(spac|gap|gutter|inset|pad)/,
  size: /^(?!.*(font|text|type|leading|line-?height)).*(size|width|height|measure|container)/,
  'font-size': /^(?!.*(leading|line-?height|track|letter|weight)).*(text|font|type)/,
  'line-height': /leading|line-?height/,
  'letter-spacing': /track|letter/,
  'font-weight': /weight/,
  opacity: /opacity|alpha/,
  radius: /radius|round|corner/,
  shadow: /shadow|elevation/,
};
/** The properties that take a number with no unit. */
const UNITLESS = ['line-height', 'font-weight', 'opacity'];
/** The names that say which property a color is for. */
const INK: Record<string, RegExp> = {
  color: /text|fg|ink|foreground/,
  background: /bg|background|surface|fill/,
  'border-color': /border|-line|stroke|divider/,
};

/** How well a token suits a field: 0 is not at all, 2 is made for it. */
function fit(field: Field, { name, resolved }: Pick<Token, 'name' | 'resolved'>): 0 | 1 | 2 {
  if (field.kind === 'color') {
    if (!COLOR.test(resolved)) return 0;
    return INK[field.prop]?.test(name) ? 2 : 1;
  }
  if (!(NAMED[field.prop] ?? NAMED[field.kind])?.test(name)) return 0;
  const isSize = LENGTH.test(resolved);
  if (field.kind === 'shadow') return isSize || COLOR.test(resolved) ? 0 : 2;
  return (field.kind !== 'number' && isSize) || (UNITLESS.includes(field.prop) && PLAIN.test(resolved))
    ? 2
    : 0;
}

/**
 * The tokens of a field's kind: those that already are its value first, then those named for
 * it, each group in the project's order.
 */
export function tokensFor<T extends Pick<Token, 'name' | 'resolved'>>(
  field: Field,
  tokens: readonly T[],
  value = '',
): T[] {
  const is = ({ resolved }: T) => Number(resolved.toLowerCase() === value.toLowerCase());
  return tokens
    .map((token) => ({ token, fit: fit(field, token) }))
    .filter((t) => t.fit > 0)
    .sort((a, b) => is(b.token) - is(a.token) || b.fit - a.fit)
    .map((t) => t.token);
}

/** The token a value is, when it is one and nothing else. */
export const tokenIn = (value: string) => value.match(/^var\(\s*(--[\w-]+)\s*\)$/)?.[1] ?? null;

const NUMBER = /^(-?\d*\.?\d+)([a-z%]*)$/i;
/** Values that are never below zero. */
const SIGNED = /^(margin|letter-spacing)/;

/** How far one press of an arrow key moves a value. */
function stepOf(prop: string, unit: string): number {
  if (prop === 'font-weight') return 100;
  if (prop === 'letter-spacing') return unit === 'px' ? 0.1 : 0.005;
  return unit === 'px' || unit === '%' ? 1 : 0.05;
}

/**
 * A value one step up or down with its unit, `times` as far; null for one that is no single
 * number. A token steps from the number it stands for.
 */
export function stepped(prop: string, value: string, computed: string, times: number): string | null {
  const match = value.trim().match(NUMBER) ?? computed.trim().match(NUMBER);
  if (!match) return null;
  const [, number, unit] = match;
  const next = Number((Number(number) + stepOf(prop, unit) * times).toFixed(3));
  const most = prop === 'opacity' ? 1 : Number.POSITIVE_INFINITY;
  return `${Math.min(most, SIGNED.test(prop) ? next : Math.max(0, next))}${unit}`;
}

/** A bare number with the unit of the first of `like` that has one, else in px; null for anything else. */
export function withUnit(text: string, ...like: string[]): string | null {
  if (!/^-?\d*\.?\d+$/.test(text.trim())) return null;
  const units = like.map((value) => value.trim().match(NUMBER)?.[2]);
  return `${text.trim()}${units.find(Boolean) ?? 'px'}`;
}

/** A line height of 24 reads as 24 times the text: a person who types it means 24px. */
export const isTooTall = (prop: string, text: string) => prop === 'line-height' && Number(text) > 4;

/** A value's parts, split at the spaces outside brackets. */
export function partsOf(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  for (const piece of value.trim().split(/\s+/)) {
    if (depth > 0) parts.push(`${parts.pop()} ${piece}`);
    else if (piece) parts.push(piece);
    depth += piece.split('(').length - piece.split(')').length;
  }
  return parts;
}

/** One value of a row that a token can stand for: the whole of it, or one part of several. */
export type Slot = {
  /** What it adds to the row's name. */
  suffix: string;
  /** The property it must read as. */
  prop: string;
  kind: Field['kind'];
  value: string;
  computed: string;
  /** The row's whole value with this one set. */
  whole: (to: string) => string;
};

const SIDES: Record<number, string[]> = {
  2: [' Y', ' X'],
  3: [' top', ' X', ' bottom'],
  4: [' top', ' right', ' bottom', ' left'],
};
/** The properties that take several values, what each is called by how many there are, and what one reads as. */
const SEVERAL: Record<string, { names: Record<number, string[]>; one: string }> = {
  padding: { names: SIDES, one: 'padding-top' },
  margin: { names: SIDES, one: 'margin-top' },
  'padding-block': { names: { 2: [' top', ' bottom'] }, one: 'padding-top' },
  'padding-inline': { names: { 2: [' left', ' right'] }, one: 'padding-top' },
  'margin-block': { names: { 2: [' top', ' bottom'] }, one: 'margin-top' },
  'margin-inline': { names: { 2: [' left', ' right'] }, one: 'margin-top' },
  gap: { names: { 2: [' Y', ' X'] }, one: 'row-gap' },
  'border-radius': {
    names: { 4: [' top left', ' top right', ' bottom right', ' bottom left'] },
    one: 'border-top-left-radius',
  },
};

/** A border's color apart from its width and style; null for one that names no color. */
function borderSlots(row: Row, parts: string[], tokens: readonly Token[]): Slot[] | null {
  const isColor = (part: string) =>
    COLOR.test(tokens.find((t) => t.name === tokenIn(part))?.resolved ?? part);
  const at = parts.findIndex(isColor);
  if (at < 0) return null;
  const color: Slot = {
    suffix: ' color',
    prop: 'border-color',
    kind: 'color',
    value: parts[at],
    computed: partsOf(row.computed).find(isColor) ?? row.computed,
    whole: (to) => parts.with(at, to).join(' '),
  };
  if (parts.length === 1) return [{ ...color, suffix: '' }];
  const rest: Slot = {
    suffix: '',
    prop: row.prop,
    kind: 'border',
    value: parts.toSpliced(at, 1).join(' '),
    computed: row.computed,
    whole: (to) => partsOf(to).toSpliced(at, 0, parts[at]).join(' '),
  };
  return [rest, color];
}

/** The values of a row that each have a field: a padding of two is two, and a border's color is its own. */
export function slotsOf(row: Row, value: string, tokens: readonly Token[]): Slot[] {
  const { kind } = row.field;
  const parts = partsOf(value);
  const border = kind === 'border' ? borderSlots(row, parts, tokens) : null;
  if (border) return border;
  const several = SEVERAL[row.prop];
  const names = several?.names[parts.length];
  // One typed as a single value stays one field, whatever is typed in it.
  if (!names || partsOf(row.value ?? '').length < 2)
    return [{ suffix: '', prop: row.prop, kind, value, computed: row.computed, whole: (to) => to }];
  const made = partsOf(row.computed);
  return names.map((suffix, n) => ({
    suffix,
    prop: several.one,
    kind,
    value: parts[n],
    // The browser says fewer when sides are the same: the one across, else the first.
    computed: made[n] ?? made[n - 2] ?? made[0] ?? '',
    whole: (to) => parts.with(n, to).join(' '),
  }));
}
