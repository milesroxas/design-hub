// One artboard: a prototype's page in a frame at its own size, its name above it, and the
// marks over it. While the person selects, a cover takes the pointer in the page's place.

import { memo, type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { Box } from '../contract.ts';
import { Cover } from '../PageFrame.tsx';
import { useArrival } from '../useArrival.ts';
import type { Bridge, Hit } from '../useBridge.ts';
import type { Stage, Tool } from '../useStage.ts';
import { type Board, LARGEST, type Rect, SMALLEST, sizeName, TALLEST, type View } from './layout.ts';

export type Mark = { ref: number; label: string; box: Box; pointed: boolean };

type Props = {
  board: Board;
  title: string;
  /** The prototype's address, with no variant and no concept. */
  address: string;
  /** The variant its page says it shows. */
  shows: number | undefined;
  /** Its page runs: an artboard far out of view waits. */
  live: boolean;
  active: boolean;
  tool: Tool;
  typing: boolean;
  marks: Mark[];
  touched: Box[];
  view: RefObject<View>;
  bridge: Bridge;
  /** How many times the dev server started again. */
  starts: number;
  pick: Stage['pick'];
  type: Stage['type'];
  onActivate: (id: string) => void;
  onChange: (id: string, to: Partial<Rect>) => void;
  onShow: (id: string) => void;
};

/** The room a mark's label needs over its element. */
const LABEL_PX = 18;
/** How far the pointer goes before a press is a drag. */
const DRAG_PX = 3;
const EDGES = ['right', 'bottom', 'corner'] as const;
type Edge = (typeof EDGES)[number];

const place = ({ x, y, width, height }: Rect) => ({ left: x, top: y, width, height });
const sameBox = (a: Box, b: Box) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const limit = (n: number, most: number) => Math.round(Math.min(most, Math.max(SMALLEST, n)));

/** Where a drag has taken an artboard, before it is let go. */
function draggedTo(board: Board, by: Edge | 'move', dx: number, dy: number): Partial<Rect> {
  if (by === 'move') return { x: board.x + dx, y: board.y + dy };
  return {
    ...(by === 'bottom' ? {} : { width: limit(board.width + dx, LARGEST) }),
    ...(by === 'right' ? {} : { height: limit(board.height + dy, TALLEST) }),
  };
}

export const Artboard = memo(function Artboard(props: Props) {
  const { board, title, active, tool, typing, marks, touched, view, bridge, onActivate, onChange } = props;
  const { id } = board;
  const [hover, setHover] = useState<Hit>(null);
  const [drag, setDrag] = useState<Partial<Rect> | null>(null);
  const asking = useRef(false);
  const inside = useRef(false);
  const from = useRef<{ x: number; y: number; by: Edge | 'move'; to: Partial<Rect> | null } | null>(null);
  const shown = { ...board, ...drag };
  const screen = board.window ?? shown.height;
  // Another variant is another page, in a new frame: unless the page went there by itself.
  const [page, setPage] = useState({ variant: board.variant, src: board.variant, loads: 0 });
  if (page.variant !== board.variant)
    setPage(
      props.shows === board.variant
        ? { ...page, variant: board.variant }
        : { variant: board.variant, src: board.variant, loads: page.loads + 1 },
    );

  const load = `${page.loads} ${props.starts}`;
  const arrival = useArrival(bridge, id, load, props.live);

  /** The point under the pointer, in the page's own pixels. */
  const pointOf = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const box = event.currentTarget.getBoundingClientRect();
    const { zoom } = view.current;
    return [(event.clientX - box.left) / zoom, (event.clientY - box.top) / zoom] as const;
  };

  const look = async (event: PointerEvent) => {
    inside.current = true;
    // One question at a time: the page answers faster than the pointer moves.
    if (asking.current) return;
    asking.current = true;
    const hit = await bridge.at(id, ...pointOf(event));
    asking.current = false;
    setHover(inside.current ? hit : null);
  };
  const leave = useCallback(() => {
    inside.current = false;
    setHover(null);
  }, []);
  // The cover goes with the tool, and says no pointer left it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when either changes
  useEffect(leave, [tool, typing, leave]);
  const pointing = hover && !marks.some((m) => sameBox(m.box, hover.box)) ? hover : null;

  const grab = (by: Edge | 'move') => ({
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      from.current = { x: event.clientX, y: event.clientY, by, to: null };
    },
    onPointerMove: (event: PointerEvent) => {
      const at = from.current;
      if (!at) return;
      const [dx, dy] = [event.clientX - at.x, event.clientY - at.y];
      if (!at.to && Math.hypot(dx, dy) < DRAG_PX) return;
      at.to = draggedTo(board, by, dx / view.current.zoom, dy / view.current.zoom);
      setDrag(at.to);
    },
    onPointerUp: () => {
      const to = from.current?.to;
      from.current = null;
      setDrag(null);
      if (to) onChange(id, to);
    },
    onPointerCancel: () => {
      from.current = null;
      setDrag(null);
    },
  });

  return (
    <section
      className="artboard"
      style={place(shown)}
      data-active={active || undefined}
      data-dragging={drag ? '' : undefined}
      aria-label={`${title}, ${sizeName(board.width)}`}
    >
      <button
        type="button"
        className="artboard__name"
        onClick={() => onActivate(id)}
        onDoubleClick={() => props.onShow(id)}
        {...grab('move')}
      >
        <span>{title}</span>
        {board.concept && !/^concept\b/i.test(title) && <span className="artboard__tag">Concept</span>}
        <span className="artboard__size">
          {shown.width} × {shown.height}
        </span>
      </button>
      <div className="artboard__page">
        {props.live ? (
          <iframe
            key={load}
            ref={bridge.attach(id)}
            src={`${props.address}?v=${page.src}${board.concept ? `&concept=${board.concept}` : ''}`}
            title={title}
            tabIndex={tool === 'use' ? 0 : -1}
            data-inert={(tool === 'select' && !typing) || drag ? '' : undefined}
          />
        ) : null}
      </div>
      {shown.height > screen && (
        <div className="artboard__screen" style={{ top: screen }} aria-hidden="true">
          <span>First screen</span>
        </div>
      )}
      {tool === 'select' && !typing && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a picture of the page to point at; Shift+Return and the inspector reach the same elements by key
        // biome-ignore lint/a11y/useKeyWithClickEvents: the same
        <div
          className="artboard__cover"
          onPointerMove={look}
          onPointerLeave={leave}
          onClick={(event) => {
            // A double click is one pick, and then the words.
            if (event.detail < 2) void props.pick(id, ...pointOf(event), event.shiftKey);
          }}
          onDoubleClick={(event) => void props.type(id, ...pointOf(event))}
        />
      )}
      {props.live && (
        <Cover
          key={load}
          arrival={arrival}
          title={title}
          onReload={() => setPage((had) => ({ ...had, loads: had.loads + 1 }))}
        />
      )}
      <div className="artboard__marks" aria-hidden="true">
        {pointing && <div className="mark mark--hover" style={place(pointing.box)} />}
        {marks.map((m) => (
          <div
            key={m.ref}
            className="mark"
            style={place(m.box)}
            data-typing={typing || undefined}
            data-pointed={m.pointed || undefined}
          />
        ))}
        {touched.map((box, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: one change's outlines never reorder
          <div key={n} className="mark mark--touched" style={place(box)} />
        ))}
      </div>
      {/* Over its element, and outside what the page's edges cut off. */}
      {pointing && (
        <span
          className="artboard__label"
          data-inside={pointing.box.y * view.current.zoom < LABEL_PX || undefined}
          style={{ left: Math.max(0, pointing.box.x), top: Math.max(0, pointing.box.y) }}
          aria-hidden="true"
        >
          {pointing.label}
        </span>
      )}
      {active &&
        EDGES.map((edge) => (
          <div key={edge} className={`artboard__edge artboard__edge--${edge}`} {...grab(edge)} />
        ))}
    </section>
  );
});
