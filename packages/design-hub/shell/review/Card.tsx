// The one card on screen: beside its pin when it has one, beside the
// Comments button when it does not. It flips and clamps to stay in view and
// follows the page as it scrolls.
import { Button } from '@kit/ui';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { besideButton, besidePoint, besideTrigger, type Placement } from './place';
import { isHarness } from './selector';
import { useKeyboardInset, useNarrow, useRevealPin, useSheetDrag } from './sheet';

/** The Comments button: the round one, or a page's own. */
const LAUNCH = '.rv-launch, .rv-launch-own';

const toStyle = (p: Placement): CSSProperties => ({ left: p.left, top: p.top, transformOrigin: p.origin });

function place(at: { x: number; y: number } | null, h: number, by?: string): CSSProperties {
  const vp = { width: innerWidth, height: innerHeight };
  if (at) {
    // The comment bar sits over the foot of the page: a card beside a low pin stops above it.
    const bar = document.querySelector('.rv-bar-stack')?.getBoundingClientRect();
    return toStyle(besidePoint(at, h, vp, bar));
  }
  const control = by ? document.querySelector(by) : null;
  if (control) {
    const c = control.getBoundingClientRect();
    const bar = (control.closest('.rv-bar') ?? control).getBoundingClientRect();
    return toStyle(besideTrigger({ left: c.left, right: c.right, top: bar.top, bottom: bar.bottom }, h, vp));
  }
  const b = document.querySelector(LAUNCH)?.getBoundingClientRect();
  return b ? toStyle(besideButton(b, h, vp)) : { right: 16, bottom: 72 };
}

type Point = { x: number; y: number };

/** Where a card's pin is this render, or null for a card with none. */
const pinNow = (at: (() => Point | null) | null) => (at ? at() : null);

/** Whether a change is the page's own, not the review layer's: the card moving must not move the card again. */
const onPage = (r: MutationRecord) => {
  const el = r.target instanceof Element ? r.target : r.target.parentElement;
  return !isHarness(el);
};

/**
 * Re-renders once a frame on scroll, resize and changes to the page, so a card
 * beside a pin moves with it. Opening a thread sets the page to its state,
 * which redraws the page after the card first renders: the pin is found then.
 */
function useFollow() {
  const [, tick] = useState(0);
  useEffect(() => {
    let frame = 0;
    const on = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        tick((n) => n + 1);
      });
    };
    const observer = new MutationObserver((records) => {
      if (records.some(onPage)) on();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
    });
    addEventListener('scroll', on, { capture: true, passive: true });
    addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      removeEventListener('scroll', on, { capture: true });
      removeEventListener('resize', on);
    };
  }, []);
}

export function Card({
  at,
  by,
  label,
  resolved,
  onDismiss,
  children,
}: {
  /**
   * Where its pin is now, or null for a card with no pin. A function, read on
   * every render, so the card follows its pin as the page scrolls and redraws.
   */
  at: (() => { x: number; y: number } | null) | null;
  /** A selector for the control that opened a card with no pin: the card sits by it, and by the Comments button when it is gone. */
  by?: string;
  label: string;
  resolved?: boolean;
  /** Dragging the sheet down on a phone calls this. */
  onDismiss?: () => void;
  children: ReactNode;
}) {
  useFollow();
  const point = pinNow(at);
  const ref = useRef<HTMLElement>(null);
  const narrow = useNarrow();
  const drag = useSheetDrag(ref, narrow, onDismiss);
  useKeyboardInset(ref, narrow);
  useRevealPin(ref, point, narrow);
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A card that closes with focus inside hands it to the control that opened it, or the button, never to <body>.
  useEffect(() => {
    const el = ref.current;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const opener = by ? document.querySelector<HTMLElement>(by) : null;
        (opener ?? document.querySelector<HTMLElement>(LAUNCH))?.focus();
      });
    };
  }, [by]);
  return (
    <section
      ref={ref}
      className="rv-card"
      aria-label={label}
      data-resolved={resolved ? '' : undefined}
      data-sheet={narrow ? '' : undefined}
      style={narrow ? undefined : place(point, h, by)}
      {...drag}
    >
      {narrow && <span className="rv-grab" aria-hidden="true" />}
      {children}
    </section>
  );
}

/** A quiet text action in a row of them: Edit, Keep, Delete. */
export function Action({ label, danger, onClick }: { label: string; danger?: boolean; onClick: () => void }) {
  return (
    <Button
      kind="tertiary"
      size={null}
      className={danger ? 'rv-act rv-act-danger' : 'rv-act'}
      label={label}
      onClick={onClick}
    />
  );
}
