// The numbers and words of a prototype's controls: what a person typed as a value the control
// takes, and a transition's parts as fields.

import type { Dial } from '../contract.ts';

type Range = { min?: number; max?: number; step?: number };

const placesOf = (step: number) => (String(step).split('.')[1] ?? '').length;

/** A number the control can hold: inside its ends and on its step. */
export function fitted(value: number, { min = -Infinity, max = Infinity, step }: Range): number {
  const inside = Math.min(max, Math.max(min, value));
  if (!step) return inside;
  const from = Number.isFinite(min) ? min : 0;
  const on = from + Math.round((inside - from) / step) * step;
  return Number(Math.min(max, on).toFixed(Math.max(placesOf(step), placesOf(from))));
}

/** What was typed as a number, or null. */
export function numberIn(text: string): number | null {
  const typed = text.trim().replace(',', '.');
  return typed !== '' && Number.isFinite(Number(typed)) ? Number(typed) : null;
}

type Curve = [number, number, number, number];

/** What was typed as an easing's four numbers, or null. A curve's x never leaves 0 to 1. */
export function curveIn(text: string): Curve | null {
  const parts = text
    .replace(/^\s*cubic-bezier\(|\)\s*$/g, '')
    .split(',')
    .map(numberIn);
  if (parts.length !== 4 || parts.some((p) => p === null)) return null;
  const curve = parts as Curve;
  return [curve[0], curve[2]].every((x) => x >= 0 && x <= 1) ? curve : null;
}

export type Transition = { type: 'easing' | 'spring'; ease?: Curve } & Record<string, unknown>;

export const isTransition = (value: unknown): value is Transition =>
  typeof value === 'object' && value !== null && 'type' in value;

/** What each kind starts from when a person changes to it. */
export const TRANSITIONS: Record<Transition['type'], Transition> = {
  easing: { type: 'easing', duration: 0.3, ease: [0.25, 0.1, 0.25, 1] },
  spring: { type: 'spring', visualDuration: 0.3, bounce: 0.2 },
};

const PARTS: Record<string, { label: string; unit?: string } & Required<Range>> = {
  duration: { label: 'Duration', unit: 's', min: 0, max: 10, step: 0.01 },
  visualDuration: { label: 'Duration', unit: 's', min: 0, max: 10, step: 0.01 },
  bounce: { label: 'Bounce', min: 0, max: 1, step: 0.01 },
  stiffness: { label: 'Stiffness', min: 1, max: 2000, step: 1 },
  damping: { label: 'Damping', min: 0, max: 200, step: 1 },
  mass: { label: 'Mass', min: 0.1, max: 20, step: 0.1 },
};

/** The number fields a transition has. */
export const partsOf = (value: Transition) =>
  Object.entries(PARTS).flatMap(([key, part]) => {
    const now = value[key];
    return typeof now === 'number' ? [{ key, value: now, ...part }] : [];
  });

/** Each part of a transition in words. */
const wordsOf = (value: Transition) => [
  ...partsOf(value).map((p) => `${p.label.toLowerCase()} ${p.value}${p.unit ? ` ${p.unit}` : ''}`),
  ...(value.ease ? [`curve ${value.ease.join(', ')}`] : []),
];

/** A control's value as a person reads it in a line. */
export function shortOf(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (isTransition(value)) {
    return [value.type, ...wordsOf(value)].join(', ');
  }
  if (typeof value === 'object' && value !== null) return Object.values(value).join(', ');
  return String(value ?? 'nothing');
}

/** What a control said and says now, in words: of a transition, only the parts that differ. */
export function changeOf(from: unknown, to: unknown): { from: string; to: string } {
  if (isTransition(from) && isTransition(to) && from.type === to.type) {
    const [was, is] = [wordsOf(from), wordsOf(to)];
    return {
      from: was.filter((word) => !is.includes(word)).join(', '),
      to: is.filter((word) => !was.includes(word)).join(', '),
    };
  }
  return { from: shortOf(from), to: shortOf(to) };
}

/** A control's own name, a folder's before it: its path says nothing to a person. */
export function nameOf(dials: readonly Dial[], path: string): string | undefined {
  for (const dial of dials) {
    if (dial.path === path) return dial.label;
    const inside = nameOf(dial.dials ?? [], path);
    if (inside) return `${dial.label}, ${inside}`;
  }
}
