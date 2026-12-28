// One search over everything: clients, projects, prototypes, chats and what the app can do. ⌘K opens
// it, and Return goes.

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { refocus } from './focus.ts';
import { Search } from './icons.tsx';
import { type Found, matching } from './library.ts';
import { Stands } from './Marks.tsx';

function Results({
  found,
  at,
  onAt,
  onPick,
}: {
  found: Found[];
  at: number;
  onAt: (n: number) => void;
  onPick: (one: Found) => void;
}) {
  return (
    <div className="found" role="listbox" id="find-results" aria-label="Results">
      {found.map((one, n) => (
        <div key={one.id} role="presentation">
          {one.group !== found[n - 1]?.group && <p className="found__group">{one.group}</p>}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the field above takes the keys */}
          <div
            id={`find-results-${n}`}
            role="option"
            tabIndex={-1}
            aria-selected={n === at}
            className="found__one"
            ref={n === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
            onPointerMove={() => n !== at && onAt(n)}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onPick(one)}
          >
            <span className="found__label">{one.label}</span>
            <span className="found__note">{one.note}</span>
            {one.state && <Stands state={one.state} />}
            {one.when && <span className="found__when">{one.when}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Find({
  all,
  first,
  onClose,
}: {
  all: readonly Found[];
  /** What shows before anything is typed: where the person was. */
  first: readonly Found[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = query.trim() === '' ? [...first] : matching(query, all);
  const field = useRef<HTMLInputElement>(null);
  const was = useRef<Element | null>(null);
  useEffect(() => {
    if (!was.current) was.current = document.activeElement;
    const back = was.current;
    field.current?.focus({ preventScroll: true });
    return () => {
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) refocus(back);
      else refocus();
    };
  }, []);
  const pick = (one: Found | undefined) => {
    if (!one) return;
    onClose();
    one.does();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && found.length > 0) setAt((at + step + found.length) % found.length);
    else if (event.key === 'Enter') pick(found[at]);
    else if (event.key === 'Escape') onClose();
    else if (event.key !== 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="find" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="find__box" role="dialog" aria-modal="true" aria-label="Find">
        <label className="find__field">
          <Search />
          <input
            ref={field}
            type="text"
            value={query}
            placeholder="Find a client, a project, a prototype or a chat"
            onChange={(event) => {
              setQuery(event.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
            role="combobox"
            aria-label="Find"
            aria-expanded={found.length > 0}
            aria-controls="find-results"
            aria-activedescendant={found[at] ? `find-results-${at}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        {found.length > 0 ? (
          <Results found={found} at={at} onAt={setAt} onPick={pick} />
        ) : (
          <p className="find__none">
            {query.trim() === ''
              ? 'Your projects and chats are found here.'
              : `Nothing named “${query}”. Try a word Claude said in the chat.`}
          </p>
        )}
      </div>
    </div>
  );
}

/** ⌘K, wherever the person is in the window. */
export function useFindKey(does: () => void) {
  const latest = useRef(does);
  latest.current = does;
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'k' || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      latest.current();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
}
