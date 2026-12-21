// A choice among a few named options: a button that opens a list where there is room for it.
// The app's own, so it looks the same in both themes and never shows the system's menu.

import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Check, Sort } from './icons.tsx';

export type Option = { value: string; label: string; note?: string | null; swatch?: string };

type Props = {
  /** What the choice is, for a screen reader: "Model". */
  label: string;
  options: Option[];
  value: string;
  disabled?: boolean;
  /** An icon in place of the chosen option's name, and the tip that names it. */
  icon?: ReactNode;
  /** The size of the properties' controls, with each option on one line. */
  compact?: boolean;
  /** The id of what explains it. */
  describedBy?: string;
  onPick: (value: string) => void;
};

/** A color as it looks, on a checked ground so one that is see-through reads as that. */
export const Swatch = ({ color }: { color: string }) => (
  <span className="swatch" aria-hidden="true">
    <span style={{ background: color }} />
  </span>
);

const LIST_WIDTH = 300;
const LIST_HEIGHT = 320;
const EDGE = 8;

/** Where the list goes: under the button when it fits there, else over it, and always in the window. */
function placeFor(button: DOMRect, options: number, row: number): CSSProperties {
  const wanted = Math.min(LIST_HEIGHT, options * row + EDGE);
  const under = innerHeight - button.bottom - 2 * EDGE;
  const over = button.top - 2 * EDGE;
  const below = under >= wanted || under >= over;
  const toLeft = button.left + LIST_WIDTH > innerWidth - EDGE;
  return {
    maxHeight: Math.min(LIST_HEIGHT, below ? under : over),
    ...(below ? { top: button.bottom + 6 } : { bottom: innerHeight - button.top + 6 }),
    ...(toLeft ? { right: Math.max(EDGE, innerWidth - button.right) } : { left: button.left }),
    transformOrigin: `${below ? 'top' : 'bottom'} ${toLeft ? 'right' : 'left'}`,
  };
}

export function Pick({ label, options, value, disabled, icon, compact, describedBy, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const chosen = options.find((o) => o.value === value) ?? (icon ? undefined : options[0]);

  // A click anywhere else closes it, and so does anything that moves its button.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const off = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('.pick__list'))) setOpen(false);
    };
    // Capture: the canvas takes a press for itself, and a scroll does not bubble.
    addEventListener('pointerdown', away, true);
    addEventListener('scroll', off, true);
    addEventListener('resize', off);
    addEventListener('blur', off);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('scroll', off, true);
      removeEventListener('resize', off);
      removeEventListener('blur', off);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const show = () => {
    if (button.current)
      setPlace(placeFor(button.current.getBoundingClientRect(), options.length, compact ? 24 : 36));
    setAt(Math.max(0, chosen ? options.indexOf(chosen) : 0));
    setOpen(true);
  };

  const pick = (option: Option) => {
    setOpen(false);
    // Before the pick, which may move the focus on.
    button.current?.focus();
    onPick(option.value);
  };

  const onKey = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        show();
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setAt((at + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setAt(event.key === 'Home' ? 0 : options.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(options[at]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={compact ? 'pick pick--compact' : 'pick'} ref={root}>
      <button
        ref={button}
        type="button"
        className={icon ? 'icon-button' : 'pick__button'}
        {...(icon && !open ? { 'data-tip': label, 'data-tip-align': 'end' } : {})}
        role="combobox"
        aria-label={label}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${at}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {icon ?? (
          <>
            {chosen?.swatch && <Swatch color={chosen.swatch} />}
            <span>{chosen?.label}</span>
            <Sort />
          </>
        )}
      </button>
      {open && (
        <div className="pick__list" id={id} role="listbox" aria-label={label} style={place}>
          {options.map((option, n) => (
            <div
              key={option.value}
              id={`${id}-${n}`}
              role="option"
              tabIndex={-1}
              aria-selected={option.value === chosen?.value}
              data-active={n === at || undefined}
              className="pick__option"
              ref={n === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onPointerMove={() => setAt(n)}
              onClick={() => pick(option)}
              // The button keeps the focus, and the keys with it.
              onPointerDown={(event) => event.preventDefault()}
              onKeyDown={onKey}
            >
              {option.swatch && <Swatch color={option.swatch} />}
              <span className="pick__words">
                <span>{option.label}</span>
                {option.note && <span className="pick__note">{option.note}</span>}
              </span>
              <span className="pick__check">{option.value === chosen?.value && <Check />}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
