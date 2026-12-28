// PROTOTYPE. The chat: a turn is what was asked, one line for the work,
// and the answer. What waits on the person stands over the composer, never up in the scroll.

import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Item } from '../../src/api.ts';
import { Rows } from '../../src/Items.tsx';
import { ArrowUp, Chevron, Close, Plus, Stop } from '../../src/icons.tsx';
import { acts, askOf, askWords, type Thread, type ToolItem, viewOf } from './data.ts';
import { Menu } from './menu.tsx';
import { refocus } from './shared.tsx';

const took = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

type Turn = { n: number; said: Item[]; steps: Item[]; end: Item[]; ms: number | null };
function turnsOf(items: Item[]): Turn[] {
  const turns: Turn[] = [];
  for (const n of [...new Set(items.map((i) => i.turn))]) {
    const all = items.filter((i) => i.turn === n && !(i.kind === 'tool' && i.ask === 'waiting'));
    const last = all.findLast((i) => i.kind === 'text');
    const isStep = (i: Item) =>
      i.kind === 'tool' ||
      i.kind === 'thinking' ||
      (i.kind === 'text' && i !== last && all.some((a) => a.kind === 'tool'));
    const result = all.find((i) => i.kind === 'result');
    turns.push({
      n,
      said: all.filter((i) => i.kind === 'user' || i.kind === 'edited'),
      steps: all.filter(isStep),
      end: all.filter((i) => !isStep(i) && !['user', 'edited', 'result'].includes(i.kind)),
      ms: result?.kind === 'result' ? result.duration_ms : null,
    });
  }
  return turns;
}

/** Claude's steps in one line: the one it is on, or how much it took. */
function Steps({ turn, live, rows }: { turn: Turn; live: boolean; rows: (items: Item[]) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const tools = turn.steps.filter((i): i is ToolItem => i.kind === 'tool');
  const files = new Set(
    tools.filter((t) => t.name === 'Edit').map((t) => (t.input as { file_path: string }).file_path),
  ).size;
  if (tools.length === 0 && !live) return null;
  const now = tools.findLast((t) => !t.result);
  const done =
    files > 0
      ? `Changed ${files} ${files === 1 ? 'file' : 'files'}`
      : tools.length === 1
        ? tools[0].summary
        : `${tools.length} steps`;
  return (
    <div className="steps">
      <button
        type="button"
        className="steps__line"
        aria-expanded={open}
        disabled={tools.length === 0}
        onClick={() => setOpen((o) => !o)}
      >
        {live && <span className="live" />}
        <span className="steps__what" role={live ? 'status' : undefined}>
          {live ? (now?.summary ?? 'Working') : done}
        </span>
        {!live && turn.ms !== null && <span className="steps__took">{took(turn.ms)}</span>}
        <Chevron />
      </button>
      {open && <div className="steps__all">{rows(turn.steps)}</div>}
    </div>
  );
}

export function Talk({ thread, empty }: { thread: Thread; empty: ReactNode }) {
  const turns = useMemo(() => turnsOf(thread.items), [thread.items]);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const waiting = askOf(thread) !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another chat opens at its end
  useLayoutEffect(() => {
    pinned.current = true;
  }, [thread.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows change
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [thread.items, thread.id]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const rows = (items: Item[]) => (
    <Rows
      view={{
        ...viewOf(thread, items),
        running: false,
        checkpoints: thread.running ? [] : viewOf(thread).checkpoints,
      }}
      showCost={false}
      onAnswer={() => {}}
      onRevert={(turn) => acts.revert(thread.id, turn)}
      onOpen={() => {}}
    />
  );
  return (
    <div
      className="talk"
      ref={scroller}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a long chat scrolls by key too
      tabIndex={0}
      role="log"
      aria-label={thread.title}
      onScroll={(event) => {
        const el = event.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
    >
      <div className="talk__in">
        {turns.length === 0 && empty}
        {turns.map((turn, n) => {
          const live = thread.running && !waiting && n === turns.length - 1;
          return (
            <section key={turn.n} className="turn">
              {turn.said.length > 0 && rows(turn.said)}
              {!(live && turn.end.length > 0) && <Steps turn={turn} live={live} rows={rows} />}
              {turn.end.length > 0 && rows(turn.end)}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** What each answer says, in its own words: a button says the answer it gives. */
const answersTo = (command: string) =>
  command.includes('push')
    ? { yes: 'Push it', no: 'Don’t push' }
    : command.includes('share')
      ? { yes: 'Share it', no: 'Don’t share' }
      : { yes: 'Go ahead', no: 'Don’t' };

/** What Claude asks before it does it, on Claude's own surface over the composer. */
export function Asks({ thread }: { thread: Thread }) {
  const ask = askOf(thread);
  if (!ask) return null;
  const command = String((ask.input as { command: string }).command);
  const says = answersTo(command);
  const answer = (allow: boolean) => {
    acts.answer(thread.id, ask.id, allow);
    setTimeout(refocus);
  };
  return (
    <section className="asks" role="status" aria-label="Claude needs you">
      <h2>{askWords(ask)}</h2>
      <code>{command}</code>
      <div className="asks__answers">
        <button type="button" className="button button--primary" onClick={() => answer(true)}>
          {says.yes}
        </button>
        <button type="button" className="button" onClick={() => answer(false)}>
          {says.no}
        </button>
      </div>
    </section>
  );
}

const SKILLS = [
  { name: 'miles-prototype', what: 'Start or change a prototype in this project.' },
  { name: 'miles-review', what: 'Pull review comments and act on them.' },
  { name: 'miles-paper-to-prototype', what: 'Turn a Paper or Figma comp into a prototype.' },
  { name: 'miles-implement', what: 'Hand a decided prototype to the product’s repo.' },
];
const MODELS = ['Default', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'];
const EFFORTS = ['Default', 'Low', 'Medium', 'High'];
// Chosen once, and the same in every chat until it is changed.
const chosen = { model: 'Default', effort: 'Default' };

const asUrl = (file: File) =>
  new Promise<string>((done) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.readAsDataURL(file);
  });

export function Box({
  thread,
  selected = [],
  onUnpick,
  onPoint,
  beside,
}: {
  thread: Thread;
  selected?: readonly string[];
  onUnpick?: (n: number) => void;
  onPoint?: (n: number | null) => void;
  /** What stands by the plus, such as the project of a new chat. */
  beside?: ReactNode;
}) {
  const text = thread.draft;
  const area = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const { images } = thread;
  const setImages = (to: (had: string[]) => string[]) => acts.images(thread.id, to);
  const asked = askOf(thread) !== null;
  const busy = thread.running && !asked;
  const [at, setAt] = useState(0);
  const [shut, setShut] = useState(false);
  const [, redraw] = useState(0);
  const typed = /^\/(\S*)$/.exec(text)?.[1];
  const skills =
    typed === undefined || shut ? [] : SKILLS.filter((s) => s.name.includes(typed.toLowerCase()));

  // biome-ignore lint/correctness/useExhaustiveDependencies: each chat opens ready to type in
  useEffect(() => {
    const el = area.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [thread.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const attach = async (list: Iterable<File>) => {
    const next = await Promise.all([...list].filter((f) => f.type.startsWith('image/')).map(asUrl));
    setImages((had) => [...had, ...next].slice(0, 8));
  };
  const can = !busy && (text.trim() !== '' || images.length > 0);
  const send = () => {
    if (!can) return;
    acts.send(thread.id, text, [...selected], images);
  };
  const take = (name: string) => {
    acts.draft(thread.id, `/${name} `);
    area.current?.focus();
  };
  const press = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (skills.length > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step || ['Enter', 'Tab', 'Escape'].includes(event.key)) {
        event.preventDefault();
        if (step) setAt((at + step + skills.length) % skills.length);
        else if (event.key === 'Escape') setShut(true);
        else take(skills[Math.min(at, skills.length - 1)].name);
        return;
      }
    }
    if (event.key === 'Escape' && thread.running) {
      event.preventDefault();
      acts.stop(thread.id);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const more = (
    <Menu
      label="Add, and choose the model"
      icon={<Plus />}
      side="over"
      align="start"
      groups={[
        {
          acts: [
            { label: 'Attach images', does: () => files.current?.click() },
            {
              label: 'Use a skill',
              keys: '/',
              does: () => {
                setShut(false);
                acts.draft(thread.id, '/');
                area.current?.focus();
              },
            },
          ],
        },
        {
          name: 'Model',
          acts: MODELS.map((m) => ({
            label: m,
            on: chosen.model === m,
            does: () => {
              chosen.model = m;
              redraw((n) => n + 1);
            },
          })),
        },
        {
          name: 'Effort',
          acts: EFFORTS.map((e) => ({
            label: e,
            on: chosen.effort === e,
            does: () => {
              chosen.effort = e;
              redraw((n) => n + 1);
            },
          })),
        },
      ]}
    />
  );
  // Said only when it is not what Claude Code does by itself.
  const how = [
    chosen.model === 'Default' ? '' : chosen.model,
    chosen.effort === 'Default' ? '' : `${chosen.effort} effort`,
  ]
    .filter(Boolean)
    .join(', ');
  const go = busy ? (
    <button
      key="stop"
      type="button"
      className="send send--stop"
      onClick={() => acts.stop(thread.id)}
      aria-label="Stop Claude"
      data-tip="Stop (Esc)"
      data-tip-side="top"
      data-tip-align="end"
    >
      <Stop />
    </button>
  ) : (
    <button key="send" type="submit" className="send" disabled={!can} aria-label="Send">
      <ArrowUp />
    </button>
  );
  const field = (
    <textarea
      ref={area}
      id="ask"
      rows={1}
      value={text}
      onChange={(event) => {
        acts.draft(thread.id, event.target.value);
        setShut(false);
        setAt(0);
      }}
      onKeyDown={press}
      onPaste={(event) => {
        if (event.clipboardData.files.length === 0) return;
        event.preventDefault();
        void attach(event.clipboardData.files);
      }}
      aria-label="Message Claude"
      autoCorrect="off"
      placeholder={
        asked
          ? 'Or say what to do instead'
          : selected.length > 0
            ? 'What should change here?'
            : 'Ask for a change'
      }
    />
  );
  return (
    <form
      className="box"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void attach(event.dataTransfer.files);
      }}
    >
      {skills.length > 0 && (
        <div className="slash" role="listbox" aria-label="Skills">
          {skills.map((s, n) => (
            <button
              key={s.name}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={n === Math.min(at, skills.length - 1)}
              className="slash__item"
              onMouseMove={() => setAt(n)}
              onClick={() => take(s.name)}
            >
              <span className="slash__name">/{s.name}</span>
              <span className="slash__what">{s.what}</span>
            </button>
          ))}
        </div>
      )}
      {(selected.length > 0 || images.length > 0) && (
        <div className="box__with">
          {selected.map((label, n) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: two elements can have one name
              key={n}
              className="chip"
              onPointerEnter={() => onPoint?.(n)}
              onPointerLeave={() => onPoint?.(null)}
            >
              <span>{label}</span>
              <button
                type="button"
                onClick={() => {
                  onUnpick?.(n);
                  setTimeout(refocus);
                }}
                aria-label={`Let go of ${label}`}
              >
                <Close />
              </button>
            </span>
          ))}
          {images.map((src, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: images only leave by their own button
            <span key={n} className="box__image">
              <img src={src} alt="Attached" width={40} height={40} />
              <button
                type="button"
                className="composer__remove"
                aria-label="Remove the image"
                onClick={() => {
                  setImages((had) => had.filter((_, i) => i !== n));
                  setTimeout(refocus);
                }}
              >
                <Close />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        ref={files}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        onChange={(event) => {
          void attach(event.target.files ?? []);
          event.target.value = '';
        }}
      />
      {field}
      <div className="box__bar">
        {more}
        {beside}
        {how && <span className="box__how">{how}</span>}
        <span className="box__space" />
        {go}
      </div>
    </form>
  );
}
