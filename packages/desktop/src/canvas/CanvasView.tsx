// The canvas: the open prototype's artboards on one board the person pans, zooms and picks
// on. Two fingers pan, a pinch or Command and a scroll zooms, Space and a drag moves it.

import { type PointerEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PageState } from '../contract.ts';
import type { Bridge } from '../useBridge.ts';
import type { Stage } from '../useStage.ts';
import { Artboard, type Mark } from './Artboard.tsx';
import { Hint } from './Hint.tsx';
import { inRows, running, type Size, type View, zoomedAt } from './layout.ts';
import type { Boards } from './useBoards.ts';
import type { Concepts } from './useConcepts.ts';

/** An artboard's name: its variant's, or the prototype's when it has none. */
const nameOf = (page: PageState | undefined, title: string) => page?.variants[page.variant - 1] || title;

/** Below this zoom a name is taller than the space between two rows of artboards. */
const NAMES_FROM = 0.18;
/** How long a notice shows. ⌘Z undoes a removal for as long as the project is open. */
const NOTICE_MS = 8000;

/** A line over the canvas that goes by itself, and what the person can do about it. */
function Notice({ words, does }: { words: string; does?: { label: string; act: () => void } }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const wait = setTimeout(() => setShown(false), NOTICE_MS);
    return () => clearTimeout(wait);
  }, []);
  if (!shown) return null;
  return (
    <div className="canvas__notice" role="status">
      {words}
      {does && (
        <button type="button" className="link-button link-button--strong" onClick={does.act}>
          {does.label}
        </button>
      )}
    </div>
  );
}

/** The most pages that run at once, but for those in view. */
const RUNNING_MOST = 12;
const NO_MARKS: Mark[] = [];
const NONE: never[] = [];

type Props = {
  url: string;
  folder: string;
  title: string;
  hidden: boolean;
  boards: Boards;
  concepts: Concepts;
  stage: Stage;
  bridge: Bridge;
  /** How many times the dev server started again: every page is loaded anew. */
  starts: number;
  size: Size;
  root: RefObject<HTMLDivElement | null>;
};

/** WebKit's own pinch events, which no type library has. */
type Pinch = UIEvent & { scale: number; clientX: number; clientY: number };

/** Wheels and pinches on the canvas. Listened to by hand: React's wheel cannot refuse the page's own zoom. */
function useMoves(root: RefObject<HTMLDivElement | null>, setView: Boards['setView']) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const pointIn = (event: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top] as const;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.004));
        return setView((v) => zoomedAt(v, factor, ...pointIn(event)));
      }
      setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    };
    let last = 1;
    const start = (event: Event) => {
      event.preventDefault();
      last = 1;
    };
    const pinch = (event: Event) => {
      event.preventDefault();
      const { scale } = event as Pinch;
      const factor = scale / last;
      last = scale;
      setView((v) => zoomedAt(v, factor, ...pointIn(event as Pinch)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', start);
    el.addEventListener('gesturechange', pinch);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', start);
      el.removeEventListener('gesturechange', pinch);
    };
  }, [root, setView]);
}

/** Space held: the pointer moves the canvas, whatever is under it. */
function useSpace(hidden: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (hidden) return;
    const typing = (event: Event) =>
      event.target instanceof Element && event.target.closest('input, textarea, button, [role="combobox"]');
    const key = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || typing(event)) return;
      event.preventDefault();
      setHeld(event.type === 'keydown');
    };
    const off = () => setHeld(false);
    addEventListener('keydown', key);
    addEventListener('keyup', key);
    addEventListener('blur', off);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('keyup', key);
      removeEventListener('blur', off);
    };
  }, [hidden]);
  return held;
}

export function CanvasView({
  folder,
  url,
  title,
  hidden,
  boards,
  concepts,
  stage,
  bridge,
  starts,
  size,
  root,
}: Props) {
  const { canvas, setView, activate, change, fit } = boards;
  const space = useSpace(hidden);
  const [panning, setPanning] = useState(false);
  const from = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
  if (canvas) view.current = canvas.view;
  useMoves(root, setView);

  // Which pages run follows the view, and remembers what ran.
  const ran = useRef<string[]>([]);
  const live = useMemo(() => {
    if (!canvas) return [];
    ran.current = running(ran.current, canvas.boards, canvas.view, size, RUNNING_MOST);
    return ran.current;
  }, [canvas, size]);

  const { pointed, clear } = stage;
  const marks = useMemo(() => {
    const by: Record<string, Mark[]> = {};
    for (const { board, picked } of stage.selected) {
      const told = stage.boxes[board]?.[picked.ref];
      // Told gone: the page no longer draws it.
      if (told === null) continue;
      by[board] = [
        ...(by[board] ?? []),
        {
          ref: picked.ref,
          label: picked.label,
          box: told ?? picked.box,
          pointed: pointed?.board === board && pointed.picked.ref === picked.ref,
        },
      ];
    }
    return by;
  }, [stage.selected, stage.boxes, pointed]);

  // An artboard's name is about the artboard: what is selected on it gives way.
  const onActivate = useCallback(
    (id: string) => {
      clear();
      activate(id);
    },
    [clear, activate],
  );

  const onDown = (event: PointerEvent) => {
    const onGround = event.target === event.currentTarget;
    if (!onGround && !space && event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    (document.activeElement as HTMLElement | null)?.blur();
    from.current = { x: event.clientX, y: event.clientY, moved: false };
    setPanning(true);
  };
  const onMove = (event: PointerEvent) => {
    const at = from.current;
    if (!at) return;
    const [dx, dy] = [event.clientX - at.x, event.clientY - at.y];
    from.current = { x: event.clientX, y: event.clientY, moved: at.moved || dx !== 0 || dy !== 0 };
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const onUp = () => {
    const at = from.current;
    from.current = null;
    setPanning(false);
    // A click on the ground, and no pan, lets go of everything.
    if (at && !at.moved && !space) {
      activate(null);
      stage.clear();
    }
  };

  return (
    <div
      className="canvas"
      ref={root}
      data-hidden={hidden || undefined}
      data-hand={space || panning || undefined}
      data-panning={panning || undefined}
      onPointerDownCapture={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {canvas && (
        <div
          className="canvas__world"
          data-far={(canvas.view.zoom < NAMES_FROM && inRows(canvas.boards)) || undefined}
          style={
            {
              transform: `translate(${canvas.view.x}px, ${canvas.view.y}px) scale(${canvas.view.zoom})`,
              '--zoom': canvas.view.zoom,
            } as React.CSSProperties
          }
        >
          {canvas.boards.map((board) => (
            <Artboard
              key={board.id}
              board={board}
              title={concepts.of(board)?.title ?? nameOf(stage.pages[board.id], title)}
              address={`${url}/${canvas.slug}/`}
              shows={stage.pages[board.id]?.variant}
              live={live.includes(board.id)}
              active={canvas.active === board.id}
              tool={stage.tool}
              typing={stage.typing === board.id}
              marks={marks[board.id] ?? NO_MARKS}
              touched={stage.touched[board.id] ?? NONE}
              view={view}
              bridge={bridge}
              starts={starts}
              pick={stage.pick}
              type={stage.type}
              onActivate={onActivate}
              onChange={change}
              onShow={fit}
            />
          ))}
        </div>
      )}
      <div className="canvas__notices">
        {canvas && canvas.boards.length > 0 && concepts.list?.length === 0 && !hidden && (
          <Hint
            key={folder}
            folder={folder}
            onDuplicate={() => concepts.duplicate(canvas.active ?? canvas.boards[0].id)}
          />
        )}
        {canvas?.removed && (
          <Notice
            key={canvas.removed.id}
            words="Page removed from the canvas"
            does={{ label: 'Undo', act: boards.putBack }}
          />
        )}
        {concepts.failed && <Notice words={concepts.failed.why} />}
      </div>
      {canvas?.boards.length === 0 && (
        <div className="canvas__empty">
          <h2>Nothing on the canvas</h2>
          <p>Your prototype is still there. Show its pages again, or add one from the More menu.</p>
          <button type="button" className="button" onClick={() => boards.reset()}>
            Show pages
          </button>
        </div>
      )}
    </div>
  );
}
