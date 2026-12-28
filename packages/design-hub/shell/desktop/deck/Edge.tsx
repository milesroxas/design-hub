// The edge of a side panel, to drag. A width changes on every frame of a drag,
// so it is written to the page here, and is the editor's once it rests.
import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from 'react';
import { advance, clamp, closes, edge, SIZES, type Side } from './widths';

type EdgeProps = {
  side: Side;
  label: string;
  width: number;
  /** The widest it can be now. */
  room: number;
  onWidth: (width: number) => void;
  /** For a panel that can be away. */
  onClose?: () => void;
};

export function Edge({ side, label, width, room, onWidth, onClose }: EdgeProps) {
  const root = useRef<HTMLDivElement>(null);
  const hand = useRef<{ x: number; from: number; at: number } | null>(null);
  const shown = useRef(width);
  const frame = useRef(0);
  if (!hand.current && !frame.current) shown.current = width;
  const { min, first } = SIZES[side];

  const draw = (at: number) => {
    shown.current = at;
    root.current?.closest<HTMLElement>('.ed')?.style.setProperty(`--${side}`, `${at}`);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const rest = (to: number) => {
    stop();
    draw(to);
    onWidth(to);
  };
  const go = (to: number) => {
    stop();
    if (document.documentElement.dataset.motion === 'reduce') return rest(to);
    const moving = { at: shown.current, speed: 0, to };
    let last = performance.now();
    const step = (now: number) => {
      const done = advance(moving, clamp((now - last) / 1000, 0.001, 0.05));
      last = now;
      if (done) return rest(to);
      draw(moving.at);
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Caught on its way back, it stops under the hand.
    stop();
    hand.current = { x: e.clientX, from: shown.current, at: shown.current };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const held = hand.current;
    if (!held) return;
    const by = e.clientX - held.x;
    if (!e.currentTarget.dataset.held && Math.abs(by) < 3) return;
    e.currentTarget.dataset.held = 'true';
    held.at = held.from + (side === 'slides' ? by : -by);
    draw(edge(side, held.at, room));
  };
  const up = (e: PointerEvent<HTMLElement>) => {
    const held = hand.current;
    if (!held) return;
    hand.current = null;
    // A press alone keeps the width it was given, which may be more than there is room for now.
    if (!e.currentTarget.dataset.held) return shown.current === width ? undefined : go(width);
    delete e.currentTarget.dataset.held;
    if (onClose && closes(side, held.at)) {
      draw(width);
      return onClose();
    }
    go(Math.round(clamp(held.at, min, room)));
  };
  const key = (e: KeyboardEvent) => {
    const by = (e.shiftKey ? 64 : 16) * (side === 'slides' ? 1 : -1);
    if (e.key === 'Enter' && onClose) onClose();
    else {
      const to = { ArrowRight: width + by, ArrowLeft: width - by, Home: min, End: room }[e.key];
      if (to === undefined) return;
      rest(clamp(to, min, room));
    }
    // The editor's own arrows move what is selected.
    e.preventDefault();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: an edge to drag, with a value and the keyboard, is no <hr>
    <div
      ref={root}
      className="ed-edge sys"
      data-side={side}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={room}
      aria-valuenow={width}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      onDoubleClick={() => go(Math.min(first, room))}
    />
  );
}
