// The panels beside the page: each is dragged by its edge, and closes completely. The window's own
// buttons (Lead.tsx) and the work's bar open them again. A drag feels as it does in Surface. A width changes
// on every frame of a drag, so it is written to the page here and never goes through a render. The numbers
// are in fold.ts.

import { type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import {
  advance,
  along,
  clamp,
  edge,
  FEEL,
  type Feel,
  land,
  leadAt,
  type Moving,
  PAGE_MIN,
  type PanelId,
  type Sample,
  SIZES,
  shows,
  speedOf,
} from './fold.ts';

/** What is kept of a panel: whether it is open, and the width the person gave it. */
type Kept = { open: boolean; width: number };
type All = Readonly<Record<PanelId, Kept>>;

/** Around the panels, and between the chat and the work, where it goes as the chat does. */
const GAP = 8;
const KEY = 'design-hub:panels';
const heard = new Set<() => void>();
let all: All | null = null;

function read(): All {
  if (all) return all;
  let had: Partial<Record<PanelId, Partial<Kept>>> = {};
  try {
    had = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // Unreadable: every panel starts as it does at first.
  }
  const of = (id: PanelId): Kept => {
    const { min, max, first } = SIZES[id];
    const width = Number(had[id]?.width);
    return { open: had[id]?.open !== false, width: width > 0 ? clamp(width, min, max) : first };
  };
  all = { list: of('list'), chat: of('chat'), rail: of('rail') };
  return all;
}

function keep(id: PanelId, change: Partial<Kept>) {
  const had = read();
  all = { ...had, [id]: { ...had[id], ...change } };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Not kept: it holds until the window closes.
  }
  for (const tell of heard) tell();
}

const listen = (tell: () => void) => {
  heard.add(tell);
  return () => heard.delete(tell);
};
export const useOpen = (id: PanelId) => useSyncExternalStore(listen, () => read()[id].open);
export const setOpen = (id: PanelId, open: boolean) => read()[id].open !== open && keep(id, { open });
/** The person opened a prototype, a presentation or a guide: the list closes, and that gets its room. */
export const giveRoom = () => setOpen('list', false);

/** A panel that is on the page: the width it rests at, and how it takes to a new one. */
type Mounted = { width: () => number; fit: () => void };
const mounted = new Map<PanelId, Mounted>();
/** The width each panel last stood open at, in the room it had. */
const stood = new Map<PanelId, number>();

/** The widest a panel can be with the page and the other panels beside it. */
function roomFor(id: PanelId) {
  let others = 0;
  for (const [one, panel] of mounted) if (one !== id) others += panel.width();
  return clamp(innerWidth - PAGE_MIN - others, SIZES[id].min, SIZES[id].max);
}

/** How a panel closes: it is kept closed, the page takes it away, or it never does. */
type Closing = 'kept' | 'never' | (() => void);

/** Runs one panel on the page. `held` keeps it closed whatever is kept. */
function mount(id: PanelId, root: HTMLElement, held: boolean, closing: Closing) {
  const size = SIZES[id];
  /** Which way the hand goes to make it wider. */
  const wider = size.side === 'start' ? 1 : -1;
  const [inside, handle] = ['inside', 'edge'].map((part) =>
    root.querySelector<HTMLElement>(`:scope > .side-panel__${part}`),
  );
  if (!inside || !handle) return;
  const body = inside.firstElementChild as HTMLElement;
  const lead = document.querySelector<HTMLElement>('.lead');
  const off = new AbortController();
  /** On its way out: the page takes it away once it is closed. */
  let leaves = false;
  const isOpen = () => !held && !leaves && read()[id].open;
  /** The width it rests at, which the other panels make room for. */
  let width = size.shut;
  const rest = () => {
    width = isOpen() ? clamp(read()[id].width, size.min, roomFor(id)) : size.shut;
    if (isOpen()) stood.set(id, width);
    return width;
  };

  let shown = 0;
  /** The width of the list that the window's buttons stand at the end of. */
  let end = 0;
  let frame = 0;
  let moving: (Moving & { feel: Feel; time: number }) | null = null;
  let hand: {
    x: number;
    from: number;
    moved: boolean;
    room: number;
    samples: Sample[];
  } | null = null;

  /** The width it has open, or opens to. */
  const opens = () => stood.get(id) ?? clamp(read()[id].width, size.min, roomFor(id));
  const draw = (at: number, ends = opens()) => {
    shown = at;
    end = ends;
    root.style.width = `${at}px`;
    if (id === 'chat') root.style.marginRight = `${Math.min(at, GAP)}px`;
    // Under its narrowest the contents keep that width, and go with the edge.
    body.style.width = `${Math.max(at, size.min)}px`;
    body.style.opacity = closing === 'never' ? '' : `${shows(size, at)}`;
    inside.toggleAttribute('data-cut', at < size.min);
    handle.setAttribute('aria-valuenow', `${Math.round(at)}`);
    if (id === 'list') lead?.style.setProperty('left', `${leadAt(ends)}px`);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    moving = null;
  };
  const settle = () => {
    moving = null;
    if (leaves && typeof closing === 'function') closing();
  };
  const step = (time: number) => {
    if (!moving) return;
    const { at: was, to } = moving;
    const done = advance(moving, moving.feel, clamp((time - moving.time) / 1000, 0.001, 0.05));
    moving.time = time;
    // A throw goes a little past its end, but never past the window's edge.
    draw(Math.max(moving.at, size.shut), along(end, opens(), { was, at: moving.at, to }));
    if (done) settle();
    else frame = requestAnimationFrame(step);
  };
  /** Goes to where the panel rests, from where it is on screen and at the speed it has. */
  const go = (feel: Feel, speed = moving?.speed ?? 0) => {
    const to = rest();
    stop();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden;
    if (still || Math.abs(to - shown) < 0.5) {
      draw(to);
      return settle();
    }
    moving = { at: shown, speed, to, feel, time: performance.now() };
    frame = requestAnimationFrame(step);
  };
  /** Follows what is kept, unless a hand has it. */
  const fit = () => {
    if (hand) return;
    if (Math.abs((moving?.to ?? shown) - rest()) >= 0.5) go(FEEL.press);
    // The width a closed one opens to goes by the panels beside it.
    else if (!moving) draw(shown);
  };

  const close = () => {
    if (closing === 'kept') keep(id, { open: false });
    else leaves = true;
  };

  const down = (event: PointerEvent) => {
    if (event.button !== 0 || leaves) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    // Caught on its way, it stops under the hand.
    stop();
    const room = roomFor(id);
    const samples = [{ time: event.timeStamp, at: shown }];
    hand = { x: event.clientX, from: shown, moved: false, room, samples };
  };
  const move = (event: PointerEvent) => {
    if (!hand) return;
    const at = hand.from + (event.clientX - hand.x) * wider;
    if (!hand.moved && Math.abs(at - hand.from) < 3) return;
    hand.moved = true;
    document.documentElement.toggleAttribute('data-resizing', true);
    handle.toggleAttribute('data-held', true);
    hand.samples = [...hand.samples.slice(-12), { time: event.timeStamp, at }];
    const drawn = edge(size, at, hand.room);
    draw(drawn, Math.max(drawn, size.min));
  };
  const up = (event: PointerEvent) => {
    if (!hand) return;
    const { moved, room, samples, from } = hand;
    hand = null;
    document.documentElement.removeAttribute('data-resizing');
    handle.removeAttribute('data-held');
    if (!moved) return go(FEEL.press);
    const at = samples.at(-1)?.at ?? from;
    const speed = speedOf(samples, event.timeStamp);
    const landed = land(size, { at, speed, room }) ?? (closing === 'never' ? size.min : null);
    const past = shown < size.min || shown > room;
    if (landed === null) close();
    else keep(id, { open: true, width: Math.round(landed) });
    // Past a limit the edge moved slower than the hand.
    go(landed !== null && past ? FEEL.back : FEEL.throw, speed * 1000 * (past ? 0.5 : 1));
  };
  const key = (event: KeyboardEvent) => {
    if (leaves) return;
    const by = (event.shiftKey ? 64 : 16) * wider;
    const [now, room] = [rest(), roomFor(id)];
    const to = {
      ArrowRight: now + by,
      ArrowLeft: now - by,
      Home: size.min,
      End: room,
      Enter: null,
      ' ': null,
    }[event.key];
    if (to === undefined || (to === null && closing === 'never')) return;
    event.preventDefault();
    if (to === null) close();
    else keep(id, { open: true, width: Math.round(clamp(to, size.min, room)) });
    // A key moves it at once.
    stop();
    draw(rest());
    settle();
  };
  const on = { signal: off.signal };
  if (!held) {
    handle.addEventListener('pointerdown', down, on);
    handle.addEventListener('pointermove', move, on);
    handle.addEventListener('pointerup', up, on);
    handle.addEventListener('pointercancel', up, on);
    handle.addEventListener('keydown', key, on);
    handle.addEventListener('dblclick', () => isOpen() && keep(id, { width: size.first }), on);
  }
  const resized = () => {
    if (moving || hand) return;
    // Closed, the width it opens to is another one now.
    stood.delete(id);
    draw(rest());
  };
  addEventListener('resize', resized, on);
  heard.add(fit);
  mounted.set(id, { width: () => width, fit });
  return {
    draw: (from: number | null) => {
      const to = rest();
      draw(from ?? to);
      fit();
    },
    shown: () => shown,
    end: () => {
      stop();
      off.abort();
      heard.delete(fit);
      mounted.delete(id);
      // The others have its room now.
      for (const other of mounted.values()) other.fit();
      document.documentElement.removeAttribute('data-resizing');
    },
  };
}

/**
 * A panel beside the page. Without `folds` it is not a side panel for now but the page itself: it takes
 * the room there is, and has no edge to drag. `held` keeps it closed for as long as something else needs its
 * room. `closing` is how it closes, for one that is not only kept closed: `never`, or what takes it away.
 */
export function SidePanel({
  id,
  name,
  folds = true,
  held = false,
  closing = 'kept',
  children,
}: {
  id: PanelId;
  name: string;
  folds?: boolean;
  held?: boolean;
  closing?: Closing;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null);
  const gone = useRef(closing);
  gone.current = closing;
  const how = typeof closing === 'function' ? 'leaves' : closing;
  const open = useOpen(id) && !held;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !folds) return;
    const leave = () => typeof gone.current === 'function' && gone.current();
    const panel = mount(id, el, held, how === 'leaves' ? leave : how);
    panel?.draw(last.current);
    // The others may have less room now.
    for (const [one, other] of mounted) if (one !== id) other.fit();
    return () => {
      last.current = panel?.shown() ?? null;
      panel?.end();
    };
  }, [id, folds, held, how]);
  useLayoutEffect(() => {
    if (folds) return;
    last.current = null;
    root.current?.removeAttribute('style');
    root.current?.querySelector('.side-panel__inside')?.removeAttribute('data-cut');
    root.current?.querySelector('.side-panel__inside > *')?.removeAttribute('style');
  }, [folds]);
  return (
    <div
      ref={root}
      className="side-panel"
      data-panel={id}
      data-side={SIZES[id].side}
      data-folds={folds || undefined}
    >
      <div className="side-panel__inside" inert={folds && !open}>
        {children}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: an edge to drag, with a value and the keyboard, is no <hr>. */}
      <div
        className="side-panel__edge"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${name}`}
        aria-valuemin={SIZES[id].min}
        aria-valuemax={SIZES[id].max}
        aria-valuenow={SIZES[id].first}
        inert={!open}
        tabIndex={0}
      />
    </div>
  );
}
