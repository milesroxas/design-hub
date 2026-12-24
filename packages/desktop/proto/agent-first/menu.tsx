// PROTOTYPE. A menu of actions behind one button: what is needed now and then lives here,
// so it is on no bar.

import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Check } from '../../src/icons.tsx';

export type Act = { label: string; note?: string; keys?: string; on?: boolean; does: () => void };
export type Group = { name?: string; acts: Act[] };

export function Menu({
  label,
  icon,
  groups,
  side = 'under',
  align = 'end',
  children,
  className = 'icon-button',
}: {
  label: string;
  icon?: ReactNode;
  groups: Group[];
  side?: 'under' | 'over';
  align?: 'start' | 'end';
  children?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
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
  }, [open]);

  const show = () => {
    const at = button.current?.getBoundingClientRect();
    if (!at) return;
    setPlace({
      ...(side === 'under' ? { top: at.bottom + 6 } : { bottom: innerHeight - at.top + 6 }),
      ...(align === 'end' ? { right: innerWidth - at.right } : { left: at.left }),
      maxHeight: (side === 'under' ? innerHeight - at.bottom : at.top) - 24,
      transformOrigin: `${side === 'under' ? 'top' : 'bottom'} ${align === 'end' ? 'right' : 'left'}`,
    });
    setOpen(true);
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
              {group.acts.map((act) => (
                // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is set only on a menuitemradio
                <button
                  key={act.label}
                  type="button"
                  role={act.on === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={act.on}
                  className="menu__act"
                  onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
                  onClick={() => {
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
