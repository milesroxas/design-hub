// One value a person types: it shows on the page as soon as it reads as CSS, the arrow keys
// step a number, and Escape puts back what was there.

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { isTooTall, stepped, tokenIn, withUnit } from './values.ts';

type Props = {
  label: string;
  /** The property it must read as. */
  prop: string;
  value: string;
  /** What the browser made of it: shown when nothing sets it, and what a token steps from. */
  computed: string;
  changed: boolean;
  /** Take the focus when it first shows. */
  focus?: boolean;
  /** A value that reads, or null for the one the source has. */
  onChange: (to: string | null) => void;
};

export function ValueField({ label, prop, value, computed, changed, focus, onChange }: Props) {
  // What is typed and may not read as a value yet.
  const [text, setText] = useState<string | null>(null);
  const start = useRef(value);
  const dropped = useRef(false);
  const [focused, setFocused] = useState(false);
  // The source changed under the field (a revert, Claude): what was typed is over.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (text?.trim() && text.trim() !== value) setText(null);
  }
  const shown = text ?? value;
  // A token reads as its name until the person types in the field.
  const token = focused ? null : tokenIn(shown);
  const typed = shown.trim();
  const reads = (one: string) => CSS.supports(prop, one) && !isTooTall(prop, one);
  // A bare number is a value on its way: it gets its unit when the person is done.
  const bad = text !== null && typed !== '' && !reads(typed) && !withUnit(typed);
  const input = useRef<HTMLInputElement>(null);
  const first = useRef(focus);
  useEffect(() => {
    if (first.current) input.current?.focus();
  }, []);

  const say = (to: string) => {
    setText(to);
    const next = to.trim();
    if (!next) onChange(null);
    else if (reads(next)) onChange(next);
  };

  /** Done typing: a bare number gets its unit, and what does not read is let go. */
  const commit = () => {
    const full = text !== null && !reads(typed) ? withUnit(typed, value, computed) : null;
    if (full && reads(full)) onChange(full);
    setText(null);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const by = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1);
      const next = stepped(prop, shown, computed, by);
      event.preventDefault();
      if (next !== null) {
        say(next);
        // A whole value, with no words half typed.
        if (reads(next)) setText(null);
      }
    } else if (event.key === 'Enter') {
      commit();
      const { currentTarget } = event;
      requestAnimationFrame(() => currentTarget.select());
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      onChange(start.current || null);
      setText(null);
      dropped.current = true;
      event.currentTarget.blur();
    }
  };

  return (
    <input
      ref={input}
      className="value"
      type="text"
      aria-label={label}
      aria-invalid={bad || undefined}
      data-changed={changed || undefined}
      data-settled={text === null || undefined}
      data-token={token ? '' : undefined}
      value={token?.slice(2) ?? shown}
      placeholder={computed}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      onFocus={(event) => {
        start.current = value;
        setFocused(true);
        // After the value is its source again.
        const { currentTarget } = event;
        requestAnimationFrame(() => currentTarget.select());
      }}
      onChange={(event) => say(event.target.value)}
      onKeyDown={onKey}
      onBlur={() => {
        // Escape blurs too, and keeps nothing.
        if (!dropped.current) commit();
        dropped.current = false;
        setFocused(false);
      }}
    />
  );
}
