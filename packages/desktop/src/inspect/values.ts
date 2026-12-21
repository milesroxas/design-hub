// The values the inspector offers and steps: which of the project's tokens suit a field, and
// a number moved by the arrow keys.

import type { Row, Token } from '../contract.ts';

type Field = Pick<Row['field'], 'prop' | 'kind'>;

const LENGTH = /^-?[\d.]+(px|rem|em|ch|%|vw|vh)$|^0$|^clamp\(|^calc\(|^min\(|^max\(/;
const COLOR =
  /^(#[\da-f]{3,8}|(rgb|hsl|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)a?\(.*\)|transparent|currentcolor|white|black)$/i;
const NAMED: Partial<Record<Field['kind'], RegExp>> = {
  space: /spac|gap|gutter|inset|pad/,
  size: /size|width|height|measure|container/,
  'type-size': /text|font|type|leading|tracking|line/,
  radius: /radius|round|corner/,
  shadow: /shadow|elevation/,
};
/** The names that say which property a color is for. */
const INK: Record<string, RegExp> = {
  color: /text|fg|ink|foreground/,
  background: /bg|background|surface|fill/,
};

/** How well a token suits a field: 0 is not at all, 2 is made for it. */
function fit(field: Field, { name, resolved }: Pick<Token, 'name' | 'resolved'>): 0 | 1 | 2 {
  if (field.kind === 'color') {
    if (!COLOR.test(resolved)) return 0;
    return INK[field.prop]?.test(name) ? 2 : 1;
  }
  if (!NAMED[field.kind]?.test(name)) return 0;
  const isSize = LENGTH.test(resolved);
  if (field.kind === 'shadow') return isSize || COLOR.test(resolved) ? 0 : 2;
  return isSize ? 2 : 0;
}

/** The tokens of a field's kind, those named for it first, each group in the project's order. */
export function tokensFor<T extends Pick<Token, 'name' | 'resolved'>>(
  field: Field,
  tokens: readonly T[],
): T[] {
  return tokens
    .map((token) => ({ token, fit: fit(field, token) }))
    .filter((t) => t.fit > 0)
    .sort((a, b) => b.fit - a.fit)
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
