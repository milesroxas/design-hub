// How the window's side panels take a drag: their limits, the pull past one, where a throw lands and how a
// panel fades as it goes. A drag feels as it does in Surface. A closed panel is gone, where Surface's leaves a
// strip. Numbers only; panels.tsx moves the page.

export type PanelId = 'list' | 'chat' | 'rail';

export type Size = {
  /** The side of the page it stands on: its edge is on the other. */
  side: 'start' | 'end';
  /** The narrowest and the widest it stands open. */
  min: number;
  max: number;
  /** The width it has at first, and goes back to on a double-click. */
  first: number;
  /** The room it leaves once it is closed: the window's own edge, or none. */
  shut: number;
};

export const SIZES: Readonly<Record<PanelId, Size>> = {
  list: { side: 'start', min: 204, max: 320, first: 272, shut: 8 },
  chat: { side: 'start', min: 280, max: 560, first: 400, shut: 0 },
  // The properties and the controls. Two fields to a row need all of its narrowest.
  rail: { side: 'end', min: 241, max: 560, first: 241, shut: 0 },
};

/** No panel is dragged so wide that the page beside it gets narrower than this. */
export const PAGE_MIN = 400;
/** Pulled this far under its narrowest, a panel closes when it is let go. */
export const FOLD_PULL = 72;
/** Let go this near its first width, a panel lands on it. */
const NEAR = 20;
/** How long the hand's speed goes on carrying the edge, in ms. */
const CARRY = 150;

export const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
const ramp = (n: number, from: number, to: number) => {
  const x = clamp((n - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};

/** The way an edge gives past its limit: less for each pixel, and never more than `most`. */
export const give = (over: number, most: number) => (over * 0.55 * most) / (over * 0.55 + most);

/** Where the edge is drawn for a hand that would have it at `at`. */
export function edge(size: Size, at: number, room: number): number {
  if (at < size.min) return Math.max(size.shut, size.min - give(size.min - at, 140));
  return at > room ? room + give(at - room, 80) : at;
}

export type Feel = { stiffness: number; damping: number };
/** A press, a throw, and the way back from past a limit. `damping` is the ratio: under 1 goes a little past. */
export const FEEL = {
  press: { stiffness: 625, damping: 1 },
  throw: { stiffness: 500, damping: 0.78 },
  back: { stiffness: 700, damping: 0.7 },
} satisfies Record<string, Feel>;

export type Moving = { at: number; speed: number; to: number };

/** Moves an edge on by `seconds`; true once it rests. Short steps keep it steady over a dropped frame. */
export function advance(m: Moving, feel: Feel, seconds: number): boolean {
  const steps = Math.max(1, Math.ceil(seconds * 240));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    const pull = feel.stiffness * (m.to - m.at);
    const drag = 2 * feel.damping * Math.sqrt(feel.stiffness) * m.speed;
    m.speed += (pull - drag) * dt;
    m.at += m.speed * dt;
  }
  const rests = Math.abs(m.to - m.at) < 1 && Math.abs(m.speed) < 20;
  if (rests) Object.assign(m, { at: m.to, speed: 0 });
  return rests;
}

export type Sample = { time: number; at: number };

/** The hand's speed as it lets go, in px a ms: none when it rested or only placed the edge. */
export function speedOf(samples: Sample[], now: number): number {
  const late = samples.filter((s) => now - s.time <= 80);
  const [first, last] = [late[0], late.at(-1)];
  if (!first || !last || first === last) return 0;
  const speed = (last.at - first.at) / Math.max(8, last.time - first.time);
  return Math.abs(speed) < 0.25 ? 0 : speed;
}

/** Where a panel comes to rest: an open width, or null for closed. */
export function land(size: Size, hand: { at: number; speed: number; room: number }) {
  const { at, speed, room } = hand;
  const to = at + speed * CARRY;
  if (at < size.min - FOLD_PULL || to < size.min - FOLD_PULL || (speed < -0.5 && to < size.min)) return null;
  return Math.abs(to - size.first) < NEAR && size.first <= room ? size.first : clamp(to, size.min, room);
}

/** How much of a panel shows at a width. It follows from the width alone, so a drag, a throw and a turn
    halfway look the same. */
export const shows = (size: Size, at: number) =>
  ramp(clamp((at - size.shut) / (size.min - size.shut), 0, 1), 0.2, 0.75);

/** The row of the window's own buttons, over every panel once the list is not there to hold them. */
const ROW = 50;
/** How far that row has pushed the panels down at a width of the list: not at all while the list is open. */
export const pushed = (list: number) => ROW * (1 - ramp(list, 100, SIZES.list.min));

/** Clear of the Mac's buttons, or the two groups read as one. */
const LEAD_FIRST = 100;
/** Three buttons of 28 and the 2 between them, and the 8 the list keeps at its side. */
const LEAD_ROOM = 96;
/** Where the window's own buttons start at a width of the list: they end where its rows do, and go with its
    edge as it closes until they stand beside the Mac's. */
export const leadAt = (list: number) => Math.max(LEAD_FIRST, list - LEAD_ROOM);
