import {
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useStoredState } from './hooks';
import { Icon } from './Icon';

// The variant picker on a phone (kit/Variants.tsx). A row of every name is
// wider than the screen there, so it folds to one pill that clears both
// bottom corners: ‹ and › flip between neighbours, and the name opens every
// variant in a sheet. The pill drags to the top or the bottom edge, off
// whatever it covers, and stays where it was put.

/** Narrow, or a phone on its side. */
const PHONE = '(max-width: 560px), (pointer: coarse) and (max-height: 500px)';
const subscribe = (fn: () => void) => {
  const q = matchMedia(PHONE);
  q.addEventListener('change', fn);
  return () => q.removeEventListener('change', fn);
};
export const usePickerPhone = () => useSyncExternalStore(subscribe, () => matchMedia(PHONE).matches);

type Edge = 'top' | 'bottom';

/** Pointer travel before a press is a drag. */
const SLOP = 6;
/** How far ahead a release carries, in ms: a flick reaches the far edge. */
const PROJECT_MS = 160;
/** A sheet let go past this many px, counting its flick, closes. */
const DISMISS = 96;
/** The sheet's way out, in ms: harness.css holds the same number. */
const LEAVE_MS = 200;

type Press = { id: number; y: number; dy: number; moved: boolean; at: number; v: number };

/**
 * A vertical drag on `ref`: it follows the finger from `min` down, and `onDrop`
 * gets where the drag would come to rest. The click a drag ends in is dropped.
 */
function useDragY(ref: RefObject<HTMLElement | null>, onDrop: (dy: number) => void, min = -Infinity) {
  const press = useRef<Press | null>(null);
  const dragged = useRef(false);
  const drop = (dy: number) => {
    const p = press.current;
    press.current = null;
    if (!p?.moved || !ref.current) return;
    delete ref.current.dataset.dragging;
    onDrop(dy);
  };
  return {
    onPointerDown(e: PointerEvent) {
      dragged.current = false;
      if (e.button === 0 && e.isPrimary)
        press.current = { id: e.pointerId, y: e.clientY, dy: 0, moved: false, at: e.timeStamp, v: 0 };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const p = press.current;
      const el = ref.current;
      // No button down: a mouse let go outside, and this is a hover.
      if (!p || !el || !e.buttons || e.pointerId !== p.id) return;
      const dy = Math.max(min, e.clientY - p.y);
      if (!p.moved) {
        if (Math.abs(dy) < SLOP) return;
        p.moved = true;
        dragged.current = true;
        el.dataset.dragging = '';
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      p.v = (dy - p.dy) / Math.max(1, e.timeStamp - p.at);
      p.dy = dy;
      p.at = e.timeStamp;
      el.style.translate = `0 ${dy}px`;
    },
    onPointerUp(e: PointerEvent) {
      const p = press.current;
      // A finger that stopped before it lifted has no flick left.
      if (p) drop(p.dy + (e.timeStamp - p.at < 80 ? p.v * PROJECT_MS : 0));
    },
    onPointerCancel: () => drop(0),
    onClickCapture(e: { stopPropagation: () => void }) {
      if (dragged.current) e.stopPropagation();
      dragged.current = false;
    },
  };
}

/** Which edge the pill rests on, and the drag that moves it there. */
function useEdge(ref: RefObject<HTMLElement | null>, initial: Edge) {
  const [kept, setKept] = useStoredState<Edge | null>('proto-picker-edge', null);
  const edge = kept ?? initial;
  const from = useRef<number | null>(null);
  const [drops, setDrops] = useState(0);
  // The new edge is laid out already: start where the finger let go and glide home.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per drop, to play the move
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || from.current === null) return;
    el.dataset.dragging = '';
    el.style.translate = '';
    el.style.translate = `0 ${from.current - el.getBoundingClientRect().top}px`;
    el.getBoundingClientRect();
    delete el.dataset.dragging;
    el.style.translate = '';
    from.current = null;
  }, [drops]);
  const drag = useDragY(ref, (dy) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    from.current = box.top;
    const start = edge === 'top' ? 0 : innerHeight;
    setKept(start + dy < innerHeight / 2 ? 'top' : 'bottom');
    setDrops((n) => n + 1);
  });
  return { edge, drag };
}

export type PhoneProps = {
  shown: string[];
  /** The open variant's place in `shown`. */
  index: number;
  /** What a Client gets, dotted in Studio's list. Empty where nobody marks. */
  theirs: string[];
  position: Edge;
  choosing: boolean;
  /** Opens a variant, or marks it while choosing. */
  onPick: (name: string) => void;
  onReplay?: () => void;
  onChoose?: () => void;
};

export function PickerPhone(p: PhoneProps) {
  const { shown, index, position, choosing, onPick, onChoose } = p;
  const pill = useRef<HTMLElement>(null);
  const { edge, drag } = useEdge(pill, position);
  const [open, setOpen] = useState(false);
  const count = shown.length;
  const step = (by: number) => onPick(shown[(index + by + count) % count]);
  const close = () => {
    setOpen(false);
    if (choosing) onChoose?.();
  };
  return (
    <>
      <nav
        ref={pill}
        className="proto-pill"
        aria-label="Prototype variants"
        data-harness="picker"
        data-edge={edge}
        {...drag}
      >
        {count > 1 ? (
          <button type="button" aria-label="Previous variant" onClick={() => step(-1)}>
            <Icon name="chevron-left" size={20} />
          </button>
        ) : null}
        <button
          type="button"
          className="proto-pill-name"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <span className="proto-pill-label">{shown[index]}</span>
          <span className="proto-pill-count">
            {index + 1}/{count}
          </span>
        </button>
        {count > 1 ? (
          <button type="button" aria-label="Next variant" onClick={() => step(1)}>
            <Icon name="chevron-right" size={20} />
          </button>
        ) : null}
      </nav>
      <Sheet {...p} open={open} onClose={close} />
    </>
  );
}

/** Every variant, one row each, in a native dialog: it traps focus, closes on Esc and sits over everything. */
function Sheet({
  open,
  onClose,
  shown,
  index,
  theirs,
  choosing,
  onPick,
  onReplay,
  onChoose,
}: PhoneProps & { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  // It slides out first, from wherever a drag left it, and only then is closed.
  const close = useCallback(() => {
    const el = dialog.current;
    if (!el?.open || el.dataset.leaving !== undefined) return;
    el.dataset.leaving = '';
    setTimeout(() => {
      delete el.dataset.leaving;
      el.close();
    }, LEAVE_MS);
  }, []);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el || el.open) return;
    el.showModal();
    // The panel, not the row: Safari rings a row focused from a tap.
    panel.current?.focus({ preventScroll: true });
    // The list alone. scrollIntoView would also scroll the dialog to a sheet still below the screen, and throw it up.
    const row = current.current;
    const list = row?.closest('ul');
    if (row && list) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
  }, [open]);
  const drag = useDragY(
    panel,
    (dy) => {
      if (dy > DISMISS) close();
      if (panel.current) panel.current.style.translate = '';
    },
    0,
  );
  const thenClose = (run: () => void) => () => {
    run();
    close();
  };
  return (
    <dialog
      ref={dialog}
      className="proto-sheet"
      data-harness="picker-sheet"
      aria-label="Variants"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div ref={panel} className="proto-sheet-panel" tabIndex={-1}>
        <header className="proto-sheet-head" {...drag}>
          <h2>{choosing ? 'Pick what a client can flip between' : 'Variants'}</h2>
          <button type="button" className="proto-sheet-done" onClick={close}>
            Done
          </button>
        </header>
        <ul className="proto-sheet-list">
          {shown.map((name, i) => (
            <li key={name}>
              <Row
                ref={i === index ? current : undefined}
                name={name}
                open={i === index}
                theirs={theirs.includes(name)}
                choosing={choosing}
                onClick={choosing ? () => onPick(name) : thenClose(() => onPick(name))}
              />
            </li>
          ))}
        </ul>
        {choosing ? null : <Foot onReplay={onReplay && thenClose(onReplay)} onChoose={onChoose} />}
      </div>
    </dialog>
  );
}

function Row({
  ref,
  name,
  open,
  theirs,
  choosing,
  onClick,
}: {
  ref?: RefObject<HTMLButtonElement | null>;
  name: string;
  open: boolean;
  theirs: boolean;
  choosing: boolean;
  onClick: () => void;
}) {
  const state = choosing ? { 'aria-pressed': theirs } : { 'aria-current': open || undefined };
  return (
    <button ref={ref} type="button" className="proto-sheet-row" onClick={onClick} {...state}>
      <span>{name}</span>
      {theirs && !choosing ? <span className="proto-sheet-tag">Client</span> : null}
      {(choosing ? theirs : open) ? <Icon name="check" size={20} /> : null}
    </button>
  );
}

function Foot({ onReplay, onChoose }: Pick<PhoneProps, 'onReplay' | 'onChoose'>) {
  if (!onReplay && !onChoose) return null;
  return (
    <footer className="proto-sheet-foot">
      {onReplay ? (
        <button type="button" onClick={onReplay}>
          Replay
        </button>
      ) : null}
      {onChoose ? (
        <button type="button" onClick={onChoose}>
          Choose for client
        </button>
      ) : null}
    </footer>
  );
}
