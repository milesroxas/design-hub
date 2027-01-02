// A menu of actions behind one button: what is needed now and then lives here, so it is on no
// bar.

import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { clamp } from './fold.ts';
import { Check } from './icons.tsx';

export type Act = {
  label: string;
  note?: string;
  keys?: string;
  on?: boolean;
  /** Not now: its note says why. */
  off?: boolean;
  does: () => void;
};
export type Group = { name?: string; acts: Act[] };

/** The nearest a menu comes to the window's sides. */
const EDGE = 8;
/** Between a menu and its button. */
const GAP = 6;

export function Menu({
  label,
  icon,
  groups,
  side = 'under',
  align = 'end',
  children,
  className = 'icon-button',
  select = false,
  onOpen,
}: {
  label: string;
  icon?: ReactNode;
  groups: Group[];
  side?: 'under' | 'over';
  align?: 'start' | 'end';
  children?: ReactNode;
  className?: string;
  /** The button is a field that shows the pick: the list is as wide, and opens on that pick. */
  select?: boolean;
  /** It opens: what it shows may have to be asked for. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  // Placed once its width is known and before it is painted: level with one edge of its button, or with the
  // other where it would come too near the window's side, and growing from the button either way.
  useLayoutEffect(() => {
    const at = button.current?.getBoundingClientRect();
    if (!open || !at || !list.current) return;
    const width = list.current.offsetWidth;
    const last = innerWidth - width - EDGE;
    const fits = (left: number) => left >= EDGE && left <= last;
    const [wanted, other] = align === 'end' ? [at.right - width, at.left] : [at.left, at.right - width];
    // In a window too narrow for either, it is at least whole.
    const left = fits(wanted) ? wanted : fits(other) ? other : clamp(wanted, EDGE, last);
    const under = side === 'under';
    setPlace((was) => ({
      ...was,
      left,
      ...(under ? { top: at.bottom + GAP } : { bottom: innerHeight - at.top + GAP }),
      maxHeight: (under ? innerHeight - at.bottom : at.top) - 24,
      transformOrigin: `${at.left + at.width / 2 - left}px ${under ? `${-GAP}px` : `calc(100% + ${GAP}px)`}`,
    }));
  }, [open, side, align]);

  useEffect(() => {
    if (!open) return;
    const now = select && list.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (now) now.focus();
    else list.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const off = () => setOpen(false);
    addEventListener('pointerdown', away, true);
    addEventListener('resize', off);
    addEventListener('blur', off);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('resize', off);
      removeEventListener('blur', off);
    };
  }, [open, select]);

  const show = () => {
    const at = button.current?.getBoundingClientRect();
    if (!at) return;
    // At the window's side its words have all the room there is, so its width is the one it keeps.
    setPlace({ left: 0, ...(select ? { width: at.width } : {}) });
    setOpen(true);
    onOpen?.();
  };
  const onKey = (event: KeyboardEvent) => {
    if (!open) return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const now = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: now + 1, ArrowUp: now - 1 + all.length, Home: 0, End: all.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      all[to % all.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    } else if (event.key === 'Tab') setOpen(false);
    else if (select && /^\S$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // A letter goes to the next name that starts with it, and is no key of the window.
      event.preventDefault();
      event.stopPropagation();
      const starts = (el: HTMLElement) =>
        el.querySelector('.menu__label')?.textContent?.toLowerCase().startsWith(event.key.toLowerCase());
      [...all.slice(now + 1), ...all.slice(0, now + 1)].find(starts)?.focus();
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the menu inside it
    <div className="menu" ref={root} onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={children ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        {...(children || open
          ? {}
          : {
              'data-tip': label,
              'data-tip-align': align,
              ...(side === 'over' ? { 'data-tip-side': 'top' } : {}),
            })}
      >
        {icon}
        {children}
      </button>
      {open && (
        <div className="menu__list" role="menu" id={id} aria-label={label} ref={list} style={place}>
          {groups.map((group, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a menu's groups never reorder
            // biome-ignore lint/a11y/useSemanticElements: a group of menu items
            <div key={n} role="group" aria-label={group.name} className="menu__group">
              {group.name && <p className="menu__name">{group.name}</p>}
              {group.acts.map((act, at) => (
                // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is set only on a menuitemradio
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: nor do its acts, and two can have one name
                  key={at}
                  type="button"
                  role={act.on === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={act.on}
                  className="menu__act"
                  aria-disabled={act.off}
                  onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
                  onClick={() => {
                    if (act.off) return;
                    setOpen(false);
                    button.current?.focus();
                    act.does();
                  }}
                >
                  <span className="menu__label">{act.label}</span>
                  {act.note && <span className="menu__note">{act.note}</span>}
                  {act.keys && <kbd>{act.keys}</kbd>}
                  {act.on && <Check />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
