// A prototype's Controls panel as the desktop app draws it in its own rail:
// dialkit's description of each control, as a message a page can send.

import type { ControlMeta } from 'dialkit';
import type { Dial } from './desktop.ts';

/** What joins a folder's label to its control's, where a hint is kept. */
export const PATH_SEP = ' / ';

type Axis = readonly [number, number, number, number?];

const AXIS: Axis = [0, -1, 1];

const axisOf = (label: string, [, min, max, step = 0.01]: Axis) => ({ label, min, max, step });

const axesOf = (pad: ControlMeta['pad']): Dial['axes'] => ({
  x: axisOf(pad?.labels?.x ?? 'X', pad?.x ?? AXIS),
  y: axisOf(pad?.labels?.y ?? 'Y', pad?.y ?? AXIS),
});

const optionsOf = (options: NonNullable<ControlMeta['options']>) =>
  options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));

/** One control, and a folder's inside it. `hints` is by label, a folder's control by the labels down to it. */
export function dialOf(control: ControlMeta, hints: Record<string, string> = {}, folder = ''): Dial {
  const { type, path, label, min, max, step, options, pad, children } = control;
  const name = folder + label;
  const dial: Dial = { type, path, label };
  if (hints[name]) dial.hint = hints[name];
  if (type === 'slider') Object.assign(dial, { min, max, step });
  if (type === 'pad') dial.axes = axesOf(pad);
  if (options) dial.options = optionsOf(options);
  if (children) dial.dials = children.map((c) => dialOf(c, hints, name + PATH_SEP));
  return dial;
}
