// How wide the editor's side panels are, and how their edges take a drag: the
// limits, the pull past one, and the way back. It feels as the app's own panels
// do (packages/desktop/src/fold.ts). Numbers only; Edge.tsx moves the page.

export type Side = 'slides' | 'panel';
export type Widths = Record<Side, number>;

/** The narrowest and the widest each stands, and the width it has at first and goes back to on a double-click. */
export const SIZES: Readonly<Record<Side, { min: number; max: number; first: number }>> = {
  slides: { min: 160, max: 360, first: 208 },
  panel: { min: 240, max: 480, first: 280 },
};

/** The slide keeps this much between them. */
const CENTER_MIN = 360;
/** Pulled this far under its narrowest, a panel that can close does. */
const CLOSE_PULL = 72;

export const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/**
 * The widest each can be now, and the width it has: the one the person gave it, or less where the slide needs
 * the room. `docked` is whether the slides stand beside the canvas, and not over it or away.
 */
export function fitted(kept: Widths, whole: number, docked: boolean): { at: Widths; most: Widths } {
  const most = (side: Side, others: number) =>
    clamp(whole - CENTER_MIN - others, SIZES[side].min, SIZES[side].max);
  const fit = (side: Side, room: number) => clamp(kept[side], SIZES[side].min, room);
  const panel = fit('panel', most('panel', docked ? SIZES.slides.min : 0));
  const slidesMost = docked ? most('slides', panel) : SIZES.slides.max;
  const slides = fit('slides', slidesMost);
  return { at: { slides, panel }, most: { slides: slidesMost, panel: most('panel', docked ? slides : 0) } };
}

/** Past its limit an edge gives less for each pixel, and never more than `most`. */
const give = (over: number, most: number) => (over * 0.55 * most) / (over * 0.55 + most);

/** Where the edge is drawn for a hand that would have it at `at`. */
export function edge(side: Side, at: number, room: number): number {
  const { min } = SIZES[side];
  if (at < min) return min - give(min - at, 80);
  return at > room ? room + give(at - room, 80) : at;
}

export const closes = (side: Side, at: number) => at < SIZES[side].min - CLOSE_PULL;

export type Moving = { at: number; speed: number; to: number };

/** Moves an edge on by `seconds`, as a spring that goes a little past; true once it rests. */
export function advance(m: Moving, seconds: number): boolean {
  const [stiffness, damping] = [700, 0.7];
  const steps = Math.max(1, Math.ceil(seconds * 240));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    m.speed += (stiffness * (m.to - m.at) - 2 * damping * Math.sqrt(stiffness) * m.speed) * dt;
    m.at += m.speed * dt;
  }
  const rests = Math.abs(m.to - m.at) < 1 && Math.abs(m.speed) < 20;
  if (rests) Object.assign(m, { at: m.to, speed: 0 });
  return rests;
}
