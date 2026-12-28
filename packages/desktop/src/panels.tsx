// The panels at the window's side: each is dragged by its edge, and closes completely. The window's own
// buttons (Lead.tsx) and the work's bar open them again. A drag feels as it does in Surface. A width changes on every frame of a drag, so it is written to the page
// here and never goes through a render. The numbers are in fold.ts.

import { type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import {
  advance,
  clamp,
  clear,
  edge,
  FEEL,
  type Feel,
  land,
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

/** Between the chat and the work. It goes as the chat does. */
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
  all = { list: of('list'), chat: of('chat') };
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

/** A panel that is on the page: the width it rests at, the one it has now, and how it takes to a new one. */
type Mounted = { width: () => number; shown: () => number; fit: () => void };
const mounted = new Map<PanelId, Mounted>();

/**
 * Tells the bars how far they run under the buttons beside the Mac's own. Written only when it changes,
 * which it does not while the list is wide: every element on the page would take the new value.
 */
function tellBars() {
  const { style } = document.documentElement;
  const list = mounted.get('list')?.shown() ?? 0;
  const chat = mounted.get('chat')?.shown() ?? 0;
  const told = { '--clear': clear(list), '--clear-work': clear(list + chat + Math.min(chat, GAP)) };
  for (const [name, px] of Object.entries(told))
    if (style.getPropertyValue(name) !== `${px}px`) style.setProperty(name, `${px}px`);
}

/** The widest a panel can be with the page and the other panels beside it. */
function roomFor(id: PanelId) {
  let others = 0;
  for (const [one, panel] of mounted) if (one !== id) others += panel.width();
  return clamp(innerWidth - PAGE_MIN - others, SIZES[id].min, SIZES[id].max);
}

/** Runs one panel on the page. `held` keeps it closed whatever is kept. */
function mount(id: PanelId, root: HTMLElement, held: boolean) {
  const size = SIZES[id];
  const [inside, handle] = ['inside', 'edge'].map((part) =>
    root.querySelector<HTMLElement>(`:scope > .side-panel__${part}`),
  );
  if (!inside || !handle) return;
  const body = inside.firstElementChild as HTMLElement;
  const off = new AbortController();
  const isOpen = () => !held && read()[id].open;
  /** The width it rests at, which the other panels make room for. */
  let width = size.shut;
  const rest = () => {
    width = isOpen() ? clamp(read()[id].width, size.min, roomFor(id)) : size.shut;
    return width;
  };

  let shown = 0;
  let frame = 0;
  let moving: (Moving & { feel: Feel; time: number }) | null = null;
  let hand: {
    x: number;
    from: number;
    moved: boolean;
    room: number;
    samples: Sample[];
  } | null = null;

  const draw = (at: number) => {
    shown = at;
    root.style.width = `${at}px`;
    if (id === 'chat') root.style.marginRight = `${Math.min(at, GAP)}px`;
    // Under its narrowest the contents keep that width, and go with the edge.
    body.style.width = `${Math.max(at, size.min)}px`;
    body.style.opacity = `${shows(size, at)}`;
    inside.toggleAttribute('data-cut', at < size.min);
    handle.setAttribute('aria-valuenow', `${Math.round(at)}`);
    tellBars();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    moving = null;
  };
  const step = (time: number) => {
    if (!moving) return;
    const done = advance(moving, moving.feel, clamp((time - moving.time) / 1000, 0.001, 0.05));
    moving.time = time;
    // A throw goes a little past its end, but never past the window's edge.
    draw(Math.max(moving.at, size.shut));
    if (done) moving = null;
    else frame = requestAnimationFrame(step);
  };
  /** Goes to where the panel rests, from where it is on screen and at the speed it has. */
  const go = (feel: Feel, speed = moving?.speed ?? 0) => {
    const to = rest();
    stop();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return draw(to);
    if (Math.abs(to - shown) < 0.5) return draw(to);
    moving = { at: shown, speed, to, feel, time: performance.now() };
    frame = requestAnimationFrame(step);
  };
  /** Follows what is kept, unless a hand has it. */
  const fit = () => {
    if (hand || Math.abs((moving?.to ?? shown) - rest()) < 0.5) return;
    go(FEEL.press);
  };

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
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
    const at = hand.from + event.clientX - hand.x;
    if (!hand.moved && Math.abs(at - hand.from) < 3) return;
    hand.moved = true;
    document.documentElement.toggleAttribute('data-resizing', true);
    handle.toggleAttribute('data-held', true);
    hand.samples = [...hand.samples.slice(-12), { time: event.timeStamp, at }];
    draw(edge(size, at, hand.room));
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
    const landed = land(size, { at, speed, room });
    const past = shown < size.min || shown > room;
    keep(id, landed === null ? { open: false } : { open: true, width: Math.round(landed) });
    // Past a limit the edge moved slower than the hand.
    go(landed !== null && past ? FEEL.back : FEEL.throw, speed * 1000 * (past ? 0.5 : 1));
  };
  const key = (event: KeyboardEvent) => {
    const by = event.shiftKey ? 64 : 16;
    const [now, room] = [rest(), roomFor(id)];
    const to = {
      ArrowRight: now + by,
      ArrowLeft: now - by,
      Home: size.min,
      End: room,
      Enter: null,
      ' ': null,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (to === null) keep(id, { open: false });
    else keep(id, { open: true, width: Math.round(clamp(to, size.min, room)) });
    // A key moves it at once.
    stop();
    draw(rest());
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
  addEventListener('resize', () => (moving || hand ? undefined : draw(rest())), on);
  heard.add(fit);
  mounted.set(id, { width: () => width, shown: () => shown, fit });
  return {
    draw: (from: number | null) => {
      draw(from ?? rest());
      fit();
    },
    shown: () => shown,
    end: () => {
      stop();
      off.abort();
      heard.delete(fit);
      mounted.delete(id);
      tellBars();
      document.documentElement.removeAttribute('data-resizing');
    },
  };
}

/**
 * A panel at the window's side. Without `folds` it is not a side panel for now but the page itself: it takes
 * the room there is, and has no edge to drag. `held` keeps it closed for as long as something else needs its
 * room.
 */
export function SidePanel({
  id,
  name,
  folds = true,
  held = false,
  children,
}: {
  id: PanelId;
  name: string;
  folds?: boolean;
  held?: boolean;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null);
  const open = useOpen(id) && !held;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !folds) return;
    const panel = mount(id, el, held);
    panel?.draw(last.current);
    // The others may have less room now.
    for (const [one, other] of mounted) if (one !== id) other.fit();
    return () => {
      last.current = panel?.shown() ?? null;
      panel?.end();
    };
  }, [id, folds, held]);
  useLayoutEffect(() => {
    if (folds) return;
    last.current = null;
    root.current?.removeAttribute('style');
    root.current?.querySelector('.side-panel__inside')?.removeAttribute('data-cut');
    root.current?.querySelector('.side-panel__inside > *')?.removeAttribute('style');
  }, [folds]);
  return (
    <div ref={root} className="side-panel" data-panel={id} data-folds={folds || undefined}>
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
