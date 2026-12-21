// The chat with the person's own Claude Code: its rows, and the composer under them.

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  type Change,
  type Claude,
  call,
  type Item,
  type Offers,
  type Opened,
  on,
  type View,
  words,
} from './api.ts';
import { ClaudeGate } from './ClaudeGate.tsx';
import { Composer } from './Composer.tsx';
import { Rows } from './Items.tsx';
import { Grid, Plus, Terminal } from './icons.tsx';

type Props = {
  project: Opened;
  claude: Claude | null;
  onClaude: () => Promise<unknown>;
  onClose: () => void;
  /** The project's prototypes, shown in place of the chat when the person switches to them. */
  prototypes: ReactNode;
};

type Tab = 'chat' | 'prototypes';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'prototypes', label: 'Prototypes' },
];

type Told = { told: 'view'; view: View } | { told: 'changes'; changes: Change[] };

function apply(view: View, told: Told): View {
  if (told.told === 'view') return told.view;
  let items = view.items;
  for (const change of told.changes) {
    if (change.change === 'item') {
      const at = items.findIndex((i) => i.id === change.item.id);
      items = at < 0 ? [...items, change.item] : items.map((i, n) => (n === at ? change.item : i));
    } else if (change.change === 'delta') {
      items = items.map(
        (i): Item => (i.id === change.id && 'text' in i ? { ...i, text: i.text + change.text } : i),
      );
    } else {
      items = items.filter((i) => i.id !== change.id);
    }
  }
  return { ...view, items };
}

export function Chat({ project, claude, onClaude, onClose, prototypes }: Props) {
  const [tab, setTab] = useState<Tab>('chat');
  const [view, tell] = useReducer(apply, project.chat);
  const [offers, setOffers] = useState<Offers | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => on('chat://told', tell), []);

  const ready = claude?.installed && (claude.signed_in || claude.has_key);
  useEffect(() => {
    if (ready) call('claude_offers').then(setOffers);
  }, [ready]);

  // Stay at the newest row while it streams, unless the person scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows change
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [view.items, tab]);

  // The same when the room for the rows changes: the composer grows, or a notice shows.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const run = useCallback(async (does: () => Promise<unknown>) => {
    setFailed(null);
    try {
      await does();
    } catch (why) {
      setFailed(words(why));
    }
  }, []);

  const empty = view.items.length === 0;

  return (
    <aside className="chat" aria-label={project.name}>
      <header className="chat__head" data-tauri-drag-region>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="All projects"
          data-tip="All projects"
          data-tip-align="start"
        >
          <Grid />
        </button>
        <div className="segments" role="tablist" aria-label="Left panel">
          {TABS.map((one, n) => (
            <button
              key={one.id}
              type="button"
              role="tab"
              id={`tab-${one.id}`}
              aria-selected={tab === one.id}
              aria-controls={`panel-${one.id}`}
              tabIndex={tab === one.id ? 0 : -1}
              className="segments__one"
              onClick={() => setTab(one.id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                const next = TABS[(n + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                setTab(next.id);
                document.getElementById(`tab-${next.id}`)?.focus();
              }}
            >
              {one.label}
            </button>
          ))}
        </div>
        <span className="chat__space" />
        <div className="chat__tools" hidden={tab !== 'chat'}>
          <button
            type="button"
            className="icon-button"
            onClick={() => run(() => call('chat_terminal'))}
            disabled={!view.session || view.running}
            aria-label="Open this chat in Terminal"
            data-tip={
              view.running
                ? 'Wait for Claude to finish'
                : view.session
                  ? 'Open this chat in Terminal'
                  : 'Send a message first'
            }
          >
            <Terminal />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => run(() => call('chat_new'))}
            disabled={empty || view.running}
            aria-label="Start a new chat"
            data-tip="New chat"
            data-tip-align="end"
          >
            <Plus />
          </button>
        </div>
      </header>
      <div
        className="chat__panel"
        role="tabpanel"
        id="panel-chat"
        aria-labelledby="tab-chat"
        hidden={tab !== 'chat'}
      >
        <div
          className="chat__scroll"
          ref={scroller}
          onScroll={(event) => {
            const el = event.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
        >
          {claude && !ready ? (
            <ClaudeGate claude={claude} onCheck={onClaude} />
          ) : empty ? (
            <div className="chat__empty">
              <h3>Ask Claude to change this project</h3>
              <p>
                It is your own Claude Code, working in {project.name}’s folder with the project’s skills. It
                asks before it pushes, shares or deletes.
              </p>
            </div>
          ) : (
            <Rows
              view={view}
              showCost={Boolean(
                claude && (claude.has_key || (claude.auth !== null && claude.auth !== 'claude.ai')),
              )}
              onAnswer={(id, allow) => run(() => call('chat_answer', { id, allow }))}
              onRevert={(turn) => run(() => call('chat_revert', { turn }))}
            />
          )}
        </div>
        {failed && (
          <p className="chat__failed" role="alert">
            {failed}
          </p>
        )}
        <Composer
          onEdit={() => setFailed(null)}
          offers={offers}
          view={view}
          disabled={!ready}
          onSend={(text, images, model, effort) => {
            pinned.current = true;
            return run(() => call('chat_send', { text, images, model, effort }));
          }}
          onStop={() => run(() => call('chat_stop'))}
        />
      </div>
      <div
        className="chat__panel chat__panel--list"
        role="tabpanel"
        id="panel-prototypes"
        aria-labelledby="tab-prototypes"
        hidden={tab !== 'prototypes'}
      >
        {prototypes}
      </div>
    </aside>
  );
}
