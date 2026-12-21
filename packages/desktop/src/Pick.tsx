// A choice among a few named options: a button that opens a list above it. The app's own, so
// it looks the same in both themes and never shows the system's menu.

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Check, Sort } from './icons.tsx';

type Option = { value: string; label: string; note?: string | null };

type Props = {
  /** What the choice is, for a screen reader: "Model". */
  label: string;
  options: Option[];
  value: string;
  disabled?: boolean;
  onPick: (value: string) => void;
};

export function Pick({ label, options, value, disabled, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const chosen = options.find((o) => o.value === value) ?? options[0];

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const show = () => {
    setAt(Math.max(0, options.indexOf(chosen)));
    setOpen(true);
  };

  const pick = (option: Option) => {
    onPick(option.value);
    setOpen(false);
    button.current?.focus();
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
    <div className="pick" ref={root}>
      <button
        ref={button}
        type="button"
        className="pick__button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${at}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        <span>{chosen?.label}</span>
        <Sort />
      </button>
      {open && (
        <div className="pick__list" id={id} role="listbox" aria-label={label}>
          {options.map((option, n) => (
            <div
              key={option.value}
              id={`${id}-${n}`}
              role="option"
              tabIndex={-1}
              aria-selected={option.value === chosen?.value}
              data-active={n === at || undefined}
              className="pick__option"
              onPointerMove={() => setAt(n)}
              onClick={() => pick(option)}
              // The button keeps the focus, and the keys with it.
              onPointerDown={(event) => event.preventDefault()}
              onKeyDown={onKey}
            >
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
