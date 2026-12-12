// A home view: what a row of a list opens over it. The index opens a
// milestone's (Milestone.tsx), the studio hub a client's (studio/StudioHub.tsx).
// One bar holds every control but the primary, which sits alone in the foot.
// The home is the hash, so it has a link and Back closes it.
import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { isPhone, usePhone, useVisibleArea } from './viewport';

/**
 * The home the hash names, among the list's. It keeps its last subject while
 * it fades out; the row behind it follows it, and takes focus back once the
 * home has closed and the page is no longer inert.
 */
export function useHome<T extends { id: string }>(
  home: string | null,
  all: T[],
  at: { row: (id: string) => string; href: (id: string) => string; closed: string },
) {
  const [held, setHeld] = useState<string | null>(null);
  const [instant, setInstant] = useState(true);
  const [full, setFull] = useState(false);
  const open = all.some((x) => x.id === home);
  useEffect(() => {
    if (home) setHeld(home);
  }, [home]);
  const id = open ? home : held;
  const last = useRef<string | null>(null);
  const row = useRef(at.row);
  row.current = at.row;
  useEffect(() => {
    if (open && home) {
      last.current = home;
      document.getElementById(row.current(home))?.scrollIntoView({ block: 'nearest' });
    } else if (last.current) {
      document.getElementById(row.current(last.current))?.focus();
      last.current = null;
    }
  }, [open, home]);
  return {
    open,
    instant,
    full,
    current: all.find((x) => x.id === id),
    show: (to: string, byKeyboard: boolean) => {
      setInstant(byKeyboard);
      location.hash = at.href(to);
    },
    toggleFull: () => setFull((f) => !f),
    close: () => {
      setFull(false);
      location.hash = at.closed;
    },
  };
}

const FOCUSABLE = 'button:not([disabled]), a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
/** A field owns its letters: J and K typed into one are text, not a step. */
const inField = (e: KeyboardEvent) =>
  Boolean((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]'));

/** Tab stays inside the dialog: past the last control it wraps to the first, and back. */
function trapTab(e: KeyboardEvent, dialog: HTMLElement) {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const head = items[0];
  const end = items.at(-1);
  const at = document.activeElement;
  if (e.shiftKey && (at === head || at === dialog)) {
    e.preventDefault();
    end?.focus();
  } else if (!e.shiftKey && at === end) {
    e.preventDefault();
    head?.focus();
  }
}

type Action = 'close' | 'primary' | 'next' | 'previous' | 'tab';
const KEYS: Record<string, Action> = { Escape: 'close', Tab: 'tab', j: 'next', k: 'previous' };
const OWN_KEYS: Record<string, Action> = { ArrowDown: 'next', ArrowUp: 'previous', Enter: 'primary' };

/** The key a press means in the dialog: J and K step from anywhere in it, the arrows and Enter only from the dialog itself. */
function actionOf(e: KeyboardEvent, own: boolean): Action | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  return KEYS[e.key] ?? (own ? OWN_KEYS[e.key] : null) ?? null;
}

/** The action a press asks of the dialog, or none: an open menu owns its keys, and a field its letters. */
function actionIn(e: KeyboardEvent, dialog: HTMLElement): Action | null {
  const action = actionOf(e, e.target === dialog);
  if (!action || document.querySelector('.menu')) return null;
  const always = action === 'tab' || action === 'close';
  return always || !inField(e) ? action : null;
}

/** A press that starts and ends on the backdrop closes; a touch scroll cancels the press, so it does not. */
function useBackdropClose(onClose: () => void) {
  const down = useRef(false);
  return {
    onPointerDown: (e: PointerEvent) => {
      down.current = e.target === e.currentTarget;
    },
    onPointerUp: (e: PointerEvent) => {
      if (down.current && e.target === e.currentTarget) onClose();
      down.current = false;
    },
  };
}

/** The dialog's focus and keys: focus lands in it when it opens and stays through a step, and each key runs its action. */
function useDialogKeys(
  open: boolean,
  id: string | undefined,
  run: Record<Exclude<Action, 'tab'>, () => void>,
) {
  const dialog = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the dialog and its subject only
  useEffect(() => {
    if (open && !dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [open, id]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = dialog.current;
    const action = el && actionIn(e, el);
    if (!el || !action) return;
    // On a phone the home is a page, not a modal: Tab may leave it for the tab bar.
    if (action === 'tab') return isPhone() ? undefined : trapTab(e, el);
    e.preventDefault();
    run[action]();
  };
  return { dialog, onKeyDown };
}

/** Where the home sits in the list's order, and a step to the one before or after it, when there is one. */
function stepper(order: string[], id: string | undefined, onStep: (id: string) => void) {
  const at = id ? order.indexOf(id) : -1;
  const step = (d: number) => {
    const next = order[at + d];
    if (at >= 0 && next) onStep(next);
  };
  return { at, step };
}

/** On a phone the home is a page of its own, as tall as what the keyboard leaves: the overlay to size. */
function useVisibleOverlay(open: boolean) {
  const overlay = useRef<HTMLDivElement>(null);
  useVisibleArea(overlay, open);
  return overlay;
}

/**
 * What goes inert under an open home. Over a wide screen the whole page does. On a phone the home is a page pushed
 * above the tab bar, which stays live, so only the page's main column does. `also` holds the page for another layer.
 */
export function useBehind(open: boolean, also = false) {
  const phone = usePhone();
  return {
    wrap: (open && !phone) || also || undefined,
    page: (open && phone) || undefined,
  };
}

/** The overlay's state as its attributes: open, opened by keyboard (no motion), full page; inert while closed. */
const layerOf = (open: boolean, instant: boolean, full: boolean) => ({
  'data-open': open || undefined,
  'data-instant': instant || undefined,
  'data-full': full || undefined,
  inert: !open || undefined,
});

/** A list's row for a home: it opens the home over the list, and a modified click keeps the link's own meaning. */
export function HomeLink({
  id,
  href,
  className = 'ix-row',
  onPeek,
  children,
}: {
  id: string;
  href: string;
  className?: string;
  onPeek: (byKeyboard: boolean) => void;
  children: ReactNode;
}) {
  return (
    <a
      id={id}
      className={className}
      href={href}
      aria-haspopup="dialog"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onPeek(e.detail === 0);
      }}
      // Space opens it as Enter does: a link's own Space scrolls the page.
      onKeyDown={(e) => {
        if (e.key !== ' ') return;
        e.preventDefault();
        onPeek(true);
      }}
    >
      {children}
    </a>
  );
}

/**
 * Over the list: a centered dialog. Escape or a press on the backdrop closes it; J and K step to the next one.
 * On a phone it is a page pushed over the list instead, above the tab bar, which stays live: so it is not modal
 * there, and Back (named for the list) is the way out.
 */
export function CenterPeek({
  noun,
  back,
  open,
  instant,
  order,
  id,
  full,
  onFull,
  onStep,
  onPrimary,
  onClose,
  children,
}: {
  /** What a home is of, as the bar says it: Milestone, Client. */
  noun: string;
  /** The list under it, as a phone's Back names it: Milestones, Clients. */
  back: string;
  open: boolean;
  /** Opened by keyboard: no motion. */
  instant: boolean;
  /** The homes the list holds, in its order: what Previous and Next step through. */
  order: string[];
  id?: string;
  full: boolean;
  onFull: () => void;
  onStep: (id: string) => void;
  onPrimary: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const backdrop = useBackdropClose(onClose);
  const { at, step } = stepper(order, id, onStep);
  const { dialog, onKeyDown } = useDialogKeys(open, id, {
    close: onClose,
    primary: onPrimary,
    next: () => step(1),
    previous: () => step(-1),
  });
  const overlay = useVisibleOverlay(open);
  const phone = usePhone();

  return (
    <div ref={overlay} className="ix-overlay" {...layerOf(open, instant, full)} {...backdrop}>
      <div
        ref={dialog}
        className="ix-modal"
        role="dialog"
        aria-modal={!phone}
        aria-labelledby="ix-peek-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <PeekBar
          noun={noun}
          back={back}
          first={at <= 0}
          last={at < 0 || at >= order.length - 1}
          full={full}
          onStep={step}
          onFull={onFull}
          onClose={onClose}
        />
        {children}
      </div>
    </div>
  );
}

/** The dialog's one bar: where you are, and every control but the primary. */
function PeekBar({
  noun,
  back,
  first,
  last,
  full,
  onStep,
  onFull,
  onClose,
}: {
  noun: string;
  back: string;
  first: boolean;
  last: boolean;
  full: boolean;
  onStep: (by: number) => void;
  onFull: () => void;
  onClose: () => void;
}) {
  return (
    <div className="ix-modal-bar">
      <button type="button" className="ix-modal-back" aria-label={`Back to ${back}`} onClick={onClose}>
        <Icon name="chevron-left" size={24} />
        {back}
      </button>
      <span className="ix-crumb">{noun}</span>
      <div className="ix-modal-tools">
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-down"
          iconSize={16}
          className="ix-step-up"
          aria-label={`Previous ${noun.toLowerCase()}`}
          title="Previous (K)"
          aria-disabled={first || undefined}
          onClick={() => onStep(-1)}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-down"
          iconSize={16}
          aria-label={`Next ${noun.toLowerCase()}`}
          title="Next (J)"
          aria-disabled={last || undefined}
          onClick={() => onStep(1)}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="expand-01"
          iconSize={16}
          aria-label="Full page"
          title="Full page"
          aria-pressed={full}
          onClick={onFull}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="x-close"
          iconSize={16}
          className="ix-modal-close"
          aria-label="Close"
          title="Close (Esc)"
          onClick={onClose}
        />
      </div>
    </div>
  );
}
