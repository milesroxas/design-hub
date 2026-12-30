// What ⌘Z goes back through: how the artboards stood and which hand edits waited, before each
// thing the person did on one prototype's canvas. A pan or a zoom is no step.

import type { Draft } from '../inspect/drafts.ts';
import type { Board } from './layout.ts';

/** One of the two, as it was: a step never touches the other. */
export type Step = { boards: Board[] } | { drafts: Draft[] };
type Now = { boards: Board[]; drafts: Draft[] };
export type History = { past: Step[]; next: Step[]; run: { key: string; at: number } | null };

const STEPS_KEPT = 200;
/** The same value changed again this soon is one step: a run of typing, or an arrow key held. */
const RUN_MS = 1000;

export const NO_STEPS: History = { past: [], next: [], run: null };

const same = (a: Step, b: Step) => JSON.stringify(a) === JSON.stringify(b);
const nowOf = (step: Step, now: Now): Step =>
  'boards' in step ? { boards: now.boards } : { drafts: now.drafts };

/** The history after a change from `was` to `is`. `key` names a value that changes as it is typed. */
export function recorded(history: History, was: Step, is: Step, at: number, key?: string): History {
  if (same(was, is)) return history;
  const { past, run } = history;
  const goesOn = key !== undefined && run?.key === key && at - run.at < RUN_MS;
  return {
    past: goesOn ? past : [...past, was].slice(-STEPS_KEPT),
    next: [],
    run: key === undefined ? null : { key, at },
  };
}

/** One step back or forward: what to put on the canvas, and the history then. Null when there is none. */
export function stepped(
  history: History,
  now: Now,
  to: 'past' | 'next',
): { step: Step; history: History } | null {
  const from = history[to];
  // A run that ended where it began changed nothing.
  const at = from.findLastIndex((step) => !same(step, nowOf(step, now)));
  if (at < 0) return null;
  const step = from[at];
  const back = to === 'past' ? 'next' : 'past';
  return {
    step,
    history: { ...history, [to]: from.slice(0, at), [back]: [...history[back], nowOf(step, now)], run: null },
  };
}

/** The history with its hand edits changed, or without them: kept ones are the source's now. */
export function redrafted(history: History, to: ((drafts: Draft[]) => Draft[]) | null): History {
  const each = (steps: Step[]) =>
    steps.flatMap((step): Step[] => {
      if ('boards' in step) return [step];
      return to ? [{ drafts: to(step.drafts) }] : [];
    });
  return { past: each(history.past), next: each(history.next), run: to ? history.run : null };
}

export const draftsIn = ({ past, next }: History): Draft[] =>
  [...past, ...next].flatMap((step) => ('drafts' in step ? step.drafts : []));
