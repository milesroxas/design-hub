// PROTOTYPE. One search over everything: prototypes, chats and what the app can do.

import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  acts,
  ago,
  byNeed,
  clientOf,
  gistOf,
  PROTOS,
  projectOf,
  protoOf,
  type State,
  stateOf,
  type Thread,
} from './data.ts';
import { Search } from './icons.tsx';
import type { Act } from './menu.tsx';
import { refocus } from './shared.tsx';

export type Found = {
  id: string;
  group: string;
  label: string;
  note: string;
  when?: string;
  state?: State;
  does: () => void;
};

/** Where a chat is, as the results name it. */
export type Where = (t: { project: string; slug: string | null }) => string;
const byWork: Where = (t) => protoOf(t.slug)?.title ?? projectOf(t.project).name;

const chat = (t: Thread, group: string, where: Where): Found => ({
  id: t.id,
  group,
  label: t.title,
  note: where(t),
  when: ago(t.at),
  state: stateOf(t),
  does: () => acts.open(t.id),
});

/** What matches every word typed; with nothing typed, where the person was. */
export function useFound(
  query: string,
  threads: Thread[],
  current: string,
  actions: Act[],
  places: Found[] = [],
  where: Where = byWork,
): Found[] {
  return useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const said = threads.filter((t) => t.items.length > 0);
    if (words.length === 0)
      return [
        ...said
          .filter((t) => t.id !== current)
          .sort(byNeed)
          .slice(0, 7)
          .map((t) => chat(t, 'Pick up', where)),
        ...places.filter((p) => p.group === 'Clients'),
      ];
    const has = (...texts: string[]) => {
      const all = texts.join(' ').toLowerCase();
      return words.every((w) => all.includes(w));
    };
    return [
      ...places.filter((p) => has(p.label, p.note)),
      ...PROTOS.filter((p) => has(p.title, p.slug, projectOf(p.project).name, clientOf(p.project).name)).map(
        (p) => ({
          id: `p-${p.slug}`,
          group: 'Prototypes',
          label: p.title,
          note: places.length > 0 ? where({ project: p.project, slug: null }) : projectOf(p.project).name,
          does: () => acts.goTo(p.slug),
        }),
      ),
      ...said
        .filter((t) =>
          has(
            t.title,
            gistOf(t),
            protoOf(t.slug)?.title ?? '',
            projectOf(t.project).name,
            clientOf(t.project).name,
          ),
        )
        .sort((a, b) => b.at - a.at)
        .map((t) => chat(t, 'Chats', where)),
      ...actions
        .filter((a) => has(a.label, a.note ?? ''))
        .map((a) => ({
          id: `a-${a.label}`,
          group: 'Actions',
          label: a.label,
          note: a.note ?? '',
          does: a.does,
        })),
    ];
  }, [query, threads, current, actions, places, where]);
}

export const Dot = ({ state }: { state: State }) =>
  state === 'quiet' ? null : (
    <span
      className="dot"
      data-state={state}
      role="img"
      aria-label={{ waiting: 'Waits on you', working: 'Working', done: 'Finished' }[state]}
    />
  );

export function Results({
  found,
  at,
  id,
  hint,
  onAt,
  onPick,
}: {
  found: Found[];
  at: number;
  id: string;
  /** What the keys do, said once at the top. */
  hint?: string;
  /** The pointer picks a row; left out where Return means something else. */
  onAt?: (n: number) => void;
  onPick: (one: Found) => void;
}) {
  return (
    <div className="found" role="listbox" id={id} aria-label="Results">
      {found.map((one, n) => (
        <div key={one.id} role="presentation">
          {one.group !== found[n - 1]?.group && (
            <p className="found__group">
              {one.group}
              {n === 0 && hint && <span>{hint}</span>}
            </p>
          )}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the field above takes the keys */}
          <div
            id={`${id}-${n}`}
            role="option"
            tabIndex={-1}
            aria-selected={n === at}
            className="found__one"
            ref={n === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
            onPointerMove={() => n !== at && onAt?.(n)}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onPick(one)}
          >
            <span className="found__label">{one.label}</span>
            <span className="found__note">{one.note}</span>
            {one.state && <Dot state={one.state} />}
            {one.when && <span className="found__when">{one.when}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The field and what it found: under it, or over it where the field stands at the bottom. */
export function FindBody({
  threads,
  current,
  actions,
  places,
  where,
  up,
  onClose,
}: {
  threads: Thread[];
  current: string;
  actions: Act[];
  /** Clients and projects, where the variant has pages for them. */
  places?: Found[];
  where?: Where;
  up?: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = useFound(query, threads, current, actions, places, where);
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
  const results =
    found.length > 0 ? (
      <Results found={found} at={at} id="find-results" onAt={setAt} onPick={pick} />
    ) : (
      <p className="find__none">Nothing named “{query}”. Try a word Claude said in the chat.</p>
    );
  return (
    <>
      {up && results}
      <label className="find__field">
        <Search />
        <input
          ref={field}
          type="text"
          value={query}
          placeholder={
            places
              ? 'Find a client, a project, a prototype or a chat'
              : 'Find a prototype, a chat or an action'
          }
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
      {!up && results}
    </>
  );
}

/** The search over the window: ⌘K opens it, and Return goes. */
export function Find(props: {
  threads: Thread[];
  current: string;
  actions: Act[];
  places?: Found[];
  where?: Where;
  onClose: () => void;
}) {
  const { onClose } = props;
  return (
    <div className="find" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="find__box" role="dialog" aria-modal="true" aria-label="Find">
        <FindBody {...props} />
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
