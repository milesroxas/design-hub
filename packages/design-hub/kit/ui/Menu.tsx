import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import { afterTransition, placeMenu } from './layer';
import './ui.css';

export type MenuItem = {
  label: string;
  value?: string;
  desc?: string;
  icon?: IconName;
  keys?: (string | { icon: IconName; label: string })[];
  danger?: boolean;
  disabled?: boolean;
  /** One of a set of choices: drawn with a check when true. Several groups can share a menu, unlike `selected`. */
  checked?: boolean;
  onClick?: () => void;
};

/** A label over the items that follow it, for a menu that holds more than one group. */
export type MenuHeading = { heading: string };

export type MenuEntry = MenuItem | MenuHeading | '-';

export type MenuConfig = {
  items: MenuEntry[];
  align?: 'start' | 'end';
  width?: number | ((trigger: HTMLElement) => number);
  header?: string;
  label?: string;
  selected?: string;
  checkable?: boolean;
  role?: 'menu' | 'listbox';
  /** A selector for the card or panel the trigger sits in: the menu opens on the side that stays inside it. */
  within?: string;
  /** Added to the popup, which portals to <body>: the way a layer with its own material and stacking dresses its menus. */
  className?: string;
  /**
   * On a phone-width screen, opens as a sheet from the bottom over a scrim, with rows a thumb can hit,
   * in place of a popover beside its trigger. For the hub's own chrome; a prototype's menus leave it off.
   */
  sheet?: boolean;
  onSelect?: (value: string | undefined, item: MenuItem) => void;
};

type Phase = 'closed' | 'open' | 'closing';

/** Where a `sheet` menu opens as a sheet: too narrow for a popover beside its trigger to read well. */
const SHEET_QUERY = '(max-width: 767px)';

let closeOpen: (() => void) | null = null;

// Spread triggerProps on the trigger; render `menu` anywhere (it portals).
export function useMenu(config: MenuConfig) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>('closed');
  // Whether a pointer opened the menu (a click's detail counts its presses; Enter and Space give 0).
  const byPointer = useRef(false);

  const quietClose = useCallback(() => setPhase((p) => (p === 'open' ? 'closing' : p)), []);

  const close = useCallback(
    (focusTrigger = false) => {
      if (closeOpen === quietClose) closeOpen = null;
      quietClose();
      if (focusTrigger) triggerRef.current?.focus();
    },
    [quietClose],
  );

  const open = useCallback(() => {
    if (closeOpen && closeOpen !== quietClose) closeOpen();
    closeOpen = quietClose;
    setPhase('open');
  }, [quietClose]);

  useEffect(
    () => () => {
      if (closeOpen === quietClose) closeOpen = null;
    },
    [quietClose],
  );

  useEffect(() => {
    if (phase !== 'open') return;
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (popupRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      // A tap on a sheet's scrim is its way out: focus goes back to the trigger, as Escape sends it.
      close((t as Element).classList?.contains('menu-scrim'));
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close(true);
    };
    const onAway = () => close();
    // Only a change of width moves the trigger: a phone's keyboard or URL bar changes the height alone.
    const width = innerWidth;
    const onResize = () => {
      if (innerWidth !== width) close();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    addEventListener('resize', onResize);
    addEventListener('hashchange', onAway);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      removeEventListener('resize', onResize);
      removeEventListener('hashchange', onAway);
    };
  }, [phase, close]);

  const onExited = useCallback(() => {
    byPointer.current = false;
    setPhase((p) => (p === 'closing' ? 'closed' : p));
  }, []);
  const isOpen = phase === 'open';

  const triggerProps = {
    ref: (el: HTMLElement | null) => {
      triggerRef.current = el;
    },
    onClick: (e: { detail: number }) => {
      byPointer.current = e.detail > 0;
      if (isOpen) close();
      else open();
    },
    'aria-haspopup': config.role === 'listbox' ? ('listbox' as const) : ('menu' as const),
    'aria-expanded': isOpen,
  };

  const menu =
    phase === 'closed'
      ? null
      : createPortal(
          <MenuPopup
            config={config}
            phase={phase}
            triggerRef={triggerRef}
            popupRef={popupRef}
            byPointer={byPointer}
            close={close}
            onExited={onExited}
          />,
          document.body,
        );

  return { triggerProps, menu, isOpen, open, close };
}

function MenuPopup({
  config,
  phase,
  triggerRef,
  popupRef,
  byPointer,
  close,
  onExited,
}: {
  config: MenuConfig;
  phase: Phase;
  triggerRef: RefObject<HTMLElement | null>;
  popupRef: RefObject<HTMLDivElement | null>;
  byPointer: RefObject<boolean>;
  close: (focusTrigger?: boolean) => void;
  onExited: () => void;
}) {
  const { items, align = 'end', header, selected, checkable, role = 'menu', onSelect } = config;
  const [shown, setShown] = useState(false);
  // Decided once, on open: a sheet stays a sheet until it closes, whatever the window does meanwhile.
  const { asSheet, scrimRef } = useSheet(config.sheet, popupRef);
  useSheetDrag(asSheet, popupRef, scrimRef, () => close(true));
  const typed = useRef({ text: '', at: 0 });

  const enabled = () => [
    ...(popupRef.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not([disabled])') ?? []),
  ];

  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once, on open
  useLayoutEffect(() => {
    const menu = popupRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    if (!asSheet)
      place(
        menu,
        trigger,
        typeof config.width === 'function' ? config.width(trigger) : config.width,
        align,
        config.within,
      );
    const frame = requestAnimationFrame(() => setShown(true));
    // A sheet a finger opened takes focus itself, so no row is lit before the finger picks one (an arrow key still
    // reaches the first); opened from the keyboard, focus goes to the first row, as a menu button's does.
    const focus = setTimeout(() => {
      const picked = selected != null ? menu.querySelector<HTMLElement>('.menu-item.is-selected') : null;
      (picked ?? (asSheet && byPointer.current ? menu : enabled()[0]))?.focus({ preventScroll: true });
    }, 20);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(focus);
    };
  }, []);

  useEffect(() => {
    if (phase === 'closing') afterTransition(popupRef.current, asSheet ? 200 : 120).then(onExited);
  }, [phase, onExited, popupRef, asSheet]);

  // Type to jump: letters typed within half a second build one query, matched from the item after focus.
  const typeahead = (e: KeyboardEvent<HTMLDivElement>, list: HTMLButtonElement[], i: number) => {
    const now = Date.now();
    const text = (now - typed.current.at < 500 ? typed.current.text : '') + e.key.toLowerCase();
    typed.current = { text, at: now };
    const hit = [...list.slice(i + 1), ...list.slice(0, i + 1)].find((b) =>
      b.dataset.label?.toLowerCase().startsWith(text),
    );
    if (!hit) return;
    e.preventDefault();
    hit.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = enabled();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const step = STEP[e.key];
    if (step) {
      e.preventDefault();
      list[(step(i, list.length - 1) + list.length) % list.length]?.focus();
    } else if (e.key === 'Tab') close(true);
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) typeahead(e, list, i);
  };

  const pick = (item: MenuItem) => {
    if (item.disabled) return;
    close(true);
    item.onClick?.();
    onSelect?.(item.value, item);
  };

  const state = stateClass(shown, phase);

  return (
    <>
      {asSheet ? <div ref={scrimRef} className={`menu-scrim${state}`} aria-hidden="true" /> : null}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: role is menu or listbox, both interactive */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: menu and listbox both take aria-label */}
      <div
        ref={popupRef}
        className={`menu${asSheet ? ' is-sheet' : ''}${config.className ? ` ${config.className}` : ''}${state}`}
        role={role}
        tabIndex={-1}
        aria-label={config.label ?? header}
        onKeyDown={onKeyDown}
      >
        {asSheet ? <div className="menu-grabber" aria-hidden="true" /> : null}
        <MenuHead header={header} title={asSheet ? config.label : undefined} />
        {items.map((item, n) => {
          // biome-ignore lint/a11y/useSemanticElements: an <hr> brings borders the menu rule does not want
          // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity; the list is fixed while open
          if (item === '-') return <div key={`sep-${n}`} className="menu-sep" role="separator" />;
          if ('heading' in item)
            return (
              <div key={`head-${item.heading}`} className="menu-header" role="presentation">
                {item.heading}
              </div>
            );
          return (
            <MenuRow
              key={`${item.label}-${item.value ?? n}`}
              item={item}
              role={rowRole(role, checkable || item.checked !== undefined)}
              selected={item.checked ?? (selected != null && selected === item.value)}
              onPick={pick}
            />
          );
        })}
      </div>
    </>
  );
}

/** ' is-open' once shown and open, ' is-closing' on the way out: appended to the popup's and the scrim's class. */
const stateClass = (shown: boolean, phase: Phase) =>
  shown && phase === 'open' ? ' is-open' : phase === 'closing' ? ' is-closing' : '';

/**
 * Whether a `sheet` menu opens as a sheet, decided once on open so it stays one until it closes, and the
 * scrim under it: one step under the menu, whatever layer dresses it (the review panel's is near the top).
 * While a sheet is open the page under it does not scroll.
 */
function useSheet(sheet: boolean | undefined, popupRef: RefObject<HTMLDivElement | null>) {
  const [asSheet] = useState(() => Boolean(sheet) && matchMedia(SHEET_QUERY).matches);
  const scrimRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = popupRef.current;
    if (!asSheet || !scrimRef.current || !menu) return;
    scrimRef.current.style.zIndex = String((Number(getComputedStyle(menu).zIndex) || 50) - 1);
    // The page under a sheet holds still: its own class, so a dialog closing meanwhile never lifts it.
    document.body.classList.add('has-sheet');
    return () => document.body.classList.remove('has-sheet');
  }, [asSheet, popupRef]);
  return { asSheet, scrimRef };
}

/** How far down, or how fast, a sheet must be pulled to let go of it: a quarter of its height, or a flick. */
const DISMISS_SHARE = 0.25;
const DISMISS_SPEED = 0.5; // px per ms
/** How far a finger travels before a press on a sheet becomes a drag, so a tap on a row still picks it. */
const DRAG_SLOP = 6;
/** How much of a drag's end its release speed is read over. */
const FLICK_WINDOW = 100; // ms

/** Keeps a dragged sheet's moves coming to it when the finger leaves it; a pointer already up has none to keep. */
function capture(el: HTMLElement, pointerId: number) {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // No longer down: the drag still follows its moves.
  }
}

/**
 * A sheet follows a finger pulled down and closes when let go far enough or fast enough, as a native sheet does;
 * let go short of that, it settles back on its own curve. A sheet whose rows all fit is dragged from anywhere on
 * it (`touch-action: none` there, set by `data-fits`); one that scrolls only from its grabber, so its list still
 * scrolls. A drag that ends over a row never picks it.
 */
function useSheetDrag(
  asSheet: boolean,
  popupRef: RefObject<HTMLDivElement | null>,
  scrimRef: RefObject<HTMLDivElement | null>,
  dismiss: () => void,
) {
  const done = useRef(dismiss);
  done.current = dismiss;
  useEffect(() => {
    const menu = popupRef.current;
    if (!asSheet || !menu) return;
    if (menu.scrollHeight <= menu.clientHeight) menu.dataset.fits = '';
    let id: number | null = null;
    let startY = 0;
    let dy = 0;
    let dragging = false;
    // The last moves, so a flick is judged by its speed as the finger leaves, not its average since the press.
    let trail: { y: number; t: number }[] = [];
    const follow = (y: number) => {
      dy = Math.max(0, y);
      menu.style.transform = `translateY(${dy}px)`;
      if (scrimRef.current) scrimRef.current.style.opacity = String(1 - Math.min(1, dy / menu.offsetHeight));
    };
    const hold = () => {
      for (const el of [menu, scrimRef.current]) el?.style.setProperty('transition', 'none');
    };
    const settle = () => {
      for (const el of [menu, scrimRef.current]) el?.style.removeProperty('transition');
      menu.style.removeProperty('transform');
      scrimRef.current?.style.removeProperty('opacity');
      id = null;
      // The click a drag ends on, dispatched right after this, is the drag's: the flag outlives it by one task.
      setTimeout(() => {
        dragging = false;
      });
    };
    const onDown = (e: PointerEvent) => {
      const grab = menu.hasAttribute('data-fits') || (e.target as Element).closest('.menu-grabber');
      id = grab && e.isPrimary ? e.pointerId : null;
      startY = e.clientY;
      dy = 0;
      trail = [{ y: e.clientY, t: e.timeStamp }];
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      if (!dragging && e.clientY - startY < DRAG_SLOP) return;
      if (!dragging) {
        dragging = true;
        capture(menu, e.pointerId);
        hold();
      }
      trail = [...trail.filter((p) => e.timeStamp - p.t < FLICK_WINDOW), { y: e.clientY, t: e.timeStamp }];
      follow(e.clientY - startY - DRAG_SLOP);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== id || !dragging) {
        id = null;
        return;
      }
      const from = trail[0];
      const fast = (e.clientY - from.y) / Math.max(1, e.timeStamp - from.t) > DISMISS_SPEED;
      const far = dy > menu.offsetHeight * DISMISS_SHARE;
      settle();
      if (fast || far) done.current();
    };
    // The system took the pointer (an edge swipe, a call): the sheet settles back and stays.
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === id && dragging) settle();
      else id = null;
    };
    const onClick = (e: MouseEvent) => {
      if (!dragging) return;
      e.stopPropagation();
      e.preventDefault();
    };
    menu.addEventListener('pointerdown', onDown);
    menu.addEventListener('pointermove', onMove);
    menu.addEventListener('pointerup', onUp);
    menu.addEventListener('pointercancel', onCancel);
    menu.addEventListener('click', onClick, true);
    return () => {
      menu.removeEventListener('pointerdown', onDown);
      menu.removeEventListener('pointermove', onMove);
      menu.removeEventListener('pointerup', onUp);
      menu.removeEventListener('pointercancel', onCancel);
      menu.removeEventListener('click', onClick, true);
    };
  }, [asSheet, popupRef, scrimRef]);
}

/** The menu's own header, or on a sheet its label as a title, since the trigger that named it is out of view. */
function MenuHead({ header, title }: { header?: string; title?: string }) {
  if (header)
    return (
      <div className="menu-header" aria-hidden="true">
        {header}
      </div>
    );
  if (!title) return null;
  return (
    <div className="menu-title" aria-hidden="true">
      {title}
    </div>
  );
}

const STEP: Record<string, (i: number, last: number) => number> = {
  ArrowDown: (i) => i + 1,
  ArrowUp: (i) => i - 1,
  Home: () => 0,
  End: (_, last) => last,
};

/** Puts the menu where `placeMenu` says, for its trigger and the container it should stay inside. */
function place(
  menu: HTMLElement,
  trigger: HTMLElement,
  width: number | undefined,
  align: 'start' | 'end',
  within: string | undefined,
) {
  if (width) menu.style.width = `${width}px`;
  const at = placeMenu(
    trigger.getBoundingClientRect(),
    { width: width || menu.offsetWidth, height: menu.offsetHeight },
    { width: innerWidth, height: innerHeight },
    align,
    within ? trigger.closest(within)?.getBoundingClientRect() : null,
  );
  menu.dataset.side = at.side;
  menu.style.top = `${at.top + scrollY}px`;
  menu.style.left = `${at.left + scrollX}px`;
  menu.style.transformOrigin = at.origin;
}

function MenuKeys({ keys }: { keys: NonNullable<MenuItem['keys']> }) {
  return (
    <span className="menu-keys">
      {keys.map((k) => (
        <kbd key={typeof k === 'string' ? k : k.label} className="kbd">
          {typeof k === 'string' ? k : <Icon name={k.icon} size={12} label={k.label} />}
        </kbd>
      ))}
    </span>
  );
}

const rowRole = (role: 'menu' | 'listbox', checkable: boolean | undefined) =>
  role === 'listbox' ? 'option' : checkable ? 'menuitemradio' : 'menuitem';

const rowClass = (item: MenuItem, selected: boolean) =>
  ['menu-item', item.danger && 'is-danger', item.disabled && 'is-disabled', selected && 'is-selected']
    .filter(Boolean)
    .join(' ');

function MenuRow({
  item,
  role,
  selected,
  onPick,
}: {
  item: MenuItem;
  role: 'option' | 'menuitemradio' | 'menuitem';
  selected: boolean;
  onPick: (item: MenuItem) => void;
}) {
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked only on menuitemradio, aria-selected only on option
    <button
      type="button"
      className={rowClass(item, selected)}
      role={role}
      aria-checked={role === 'menuitemradio' ? selected : undefined}
      aria-selected={role === 'option' ? selected : undefined}
      aria-disabled={item.disabled || undefined}
      disabled={item.disabled}
      data-label={item.label}
      onClick={() => onPick(item)}
      // The pointer takes the highlight from the keyboard, so one row is lit, never two.
      onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
    >
      {item.icon ? (
        <span className="menu-glyph">
          <Icon name={item.icon} size={16} />
        </span>
      ) : null}
      <span className="menu-text">
        <span className="menu-label">{item.label}</span>
        {item.desc ? <span className="menu-desc">{item.desc}</span> : null}
      </span>
      {item.keys ? <MenuKeys keys={item.keys} /> : null}
      {selected ? (
        <span className="menu-check">
          <Icon name="check" size={16} />
        </span>
      ) : null}
    </button>
  );
}

/** `desc` is a second, quieter line in the list; the closed control shows the label alone. */
const selectValueClass = (set: boolean, picked: boolean) =>
  ['select-value', !set && 'is-placeholder', picked && 'is-picked'].filter(Boolean).join(' ');

export type SelectOption = { value: string; label: string; desc?: string };

export function Select({
  value,
  options,
  onChange,
  width,
  className,
  menuClassName,
  placeholder = 'Select',
  labelId,
  'aria-label': ariaLabel,
  sheet,
}: {
  value: string | null;
  options: SelectOption[];
  onChange: (value: string) => void;
  width?: number;
  className?: string;
  menuClassName?: string;
  placeholder?: string;
  labelId?: string;
  'aria-label'?: string;
  /** Opens as a sheet on a phone-width screen: see `MenuConfig.sheet`. */
  sheet?: boolean;
}) {
  const valueId = useId();
  // Set on the first pick, so the value settles in when it changes and not when the control mounts.
  const picked = useRef(false);
  const current = options.find((o) => o.value === value);
  const menu = useMenu({
    role: 'listbox',
    align: 'start',
    items: options.map((o) => ({ label: o.label, value: o.value, desc: o.desc })),
    selected: value ?? undefined,
    label: ariaLabel,
    className: menuClassName,
    sheet,
    width: (trigger) => Math.max(trigger.offsetWidth, width || 0),
    onSelect: (v) => {
      if (v == null || v === value) return;
      picked.current = true;
      onChange(v);
    },
  });
  return (
    <>
      <button
        type="button"
        className={className ? `select ${className}` : 'select'}
        style={width ? { width } : undefined}
        aria-label={labelId ? undefined : ariaLabel}
        aria-labelledby={labelId ? `${labelId} ${valueId}` : undefined}
        {...menu.triggerProps}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          if (!menu.isOpen) menu.open();
        }}
      >
        <span key={value} id={valueId} className={selectValueClass(!!current, picked.current)}>
          {current ? current.label : placeholder}
        </span>
        <Icon name="chevron-down" size={20} className="select-chevron" />
      </button>
      {menu.menu}
    </>
  );
}
