// The chat with the person's own Claude Code: its rows, and the composer under them.

import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Claude, call, type Offers, type Opened, type Selection, type View, words } from './api.ts';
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
  view: View;
  /** What is selected on the canvas, which a message is about. */
  selection: Selection | null;
  onUnpick: (n: number) => void;
  onPoint: (n: number | null) => void;
};

const NOTHING: string[] = [];

type Tab = 'chat' | 'prototypes';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'prototypes', label: 'Prototypes' },
];

export const Chat = memo(function Chat(props: Props) {
  const { project, claude, onClaude, onClose, prototypes, view, selection, onUnpick, onPoint } = props;
  const [tab, setTab] = useState<Tab>('chat');
  const [offers, setOffers] = useState<Offers | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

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
          selected={selection?.labels ?? NOTHING}
          onUnpick={onUnpick}
          onPoint={onPoint}
          onSend={(text, images, model, effort) => {
            pinned.current = true;
            return run(() => call('chat_send', { text, images, model, effort, selection }));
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
});
