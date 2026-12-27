// The chat with the person's own Claude Code: its rows, and the composer under them.

import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Claude, call, type Offers, type Opened, type Selection, words } from './api.ts';
import { ClaudeGate } from './ClaudeGate.tsx';
import { Composer } from './Composer.tsx';
import { Rows } from './Items.tsx';
import { Clock, Close, Grid, Plus, Terminal } from './icons.tsx';
import { Pick } from './Pick.tsx';
import { Tabs } from './Tabs.tsx';
import type { Chats } from './useChats.ts';

type Props = {
  project: Opened;
  claude: Claude | null;
  onClaude: () => Promise<unknown>;
  onClose: () => void;
  /** The project's prototypes, shown in place of the chat when the person switches to them. */
  prototypes: ReactNode;
  chats: Chats;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  /** Why the last thing asked was not done. */
  failed: string | null;
  onFailed: (why: string | null) => void;
  /** What is selected on the canvas, which a message is about. */
  selection: Selection | null;
  onUnpick: (n: number) => void;
  onPoint: (n: number | null) => void;
};

const NOTHING: string[] = [];

export type PanelTab = 'chat' | 'prototypes';
const TABS: { id: PanelTab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'prototypes', label: 'Prototypes' },
];

const said = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export const Chat = memo(function Chat(props: Props) {
  const { project, claude, onClaude, onClose, prototypes, chats, selection, onUnpick, onPoint } = props;
  const { tab, onTab, failed, onFailed: setFailed } = props;
  const { chat: view, open, past } = chats;
  const { id: chat } = view;
  const [offers, setOffers] = useState<Offers | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  const ready = claude?.installed && (claude.signed_in || claude.has_key);
  useEffect(() => {
    if (ready) call('claude_offers').then(setOffers);
  }, [ready]);

  // Another chat opens at its newest row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another chat shows
  useLayoutEffect(() => {
    pinned.current = true;
    setFailed(null);
  }, [chat]);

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

  const run = useCallback(
    async (does: () => Promise<unknown>) => {
      setFailed(null);
      try {
        await does();
      } catch (why) {
        setFailed(words(why));
      }
    },
    [setFailed],
  );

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
        <Tabs label="Left panel" tabs={TABS} tab={tab} onTab={onTab} />
        <span className="chat__space" />
        <div className="chat__tools" hidden={tab !== 'chat'}>
          <Pick
            label="Earlier chats"
            icon={<Clock />}
            options={past.map((p) => ({ value: p.id, label: p.title, note: said(p.at) }))}
            value=""
            disabled={past.length === 0}
            onPick={(id) => run(() => chats.show(id))}
          />
          <button
            type="button"
            className="icon-button"
            onClick={() => run(() => call('chat_terminal', { chat }))}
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
            onClick={() => run(chats.start)}
            disabled={empty}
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
        {open.length > 1 && (
          <ul className="threads" aria-label="Open chats">
            {open.map((one) => (
              <li key={one.id} data-current={one.id === chat || undefined}>
                <button
                  type="button"
                  className="threads__one"
                  aria-current={one.id === chat || undefined}
                  onClick={() => run(() => chats.show(one.id))}
                >
                  {one.view.running && <span className="threads__runs" role="img" aria-label="Working" />}
                  <span>{one.view.title}</span>
                </button>
                <button
                  type="button"
                  className="threads__close"
                  aria-label={`Close ${one.view.title}`}
                  onClick={() => run(() => chats.close(one.id))}
                >
                  <Close />
                </button>
              </li>
            ))}
          </ul>
        )}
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
              onAnswer={(id, allow) => run(() => call('chat_answer', { chat, id, allow }))}
              onRevert={(turn) => run(() => call('chat_revert', { chat, turn }))}
              onOpen={(id, n, reveal) => run(() => call('open_file', { chat, id, n, reveal }))}
            />
          )}
        </div>
        {failed && (
          <p className="chat__failed" role="alert">
            {failed}
          </p>
        )}
        {open.map((one) => (
          // Each chat keeps the message being written in it.
          <div key={one.id} hidden={one.id !== chat}>
            <Composer
              onEdit={() => setFailed(null)}
              offers={offers}
              view={one.view}
              shown={one.id === chat}
              disabled={!ready}
              selected={selection?.labels ?? NOTHING}
              onUnpick={onUnpick}
              onPoint={onPoint}
              onSend={(text, images, model, effort) => {
                pinned.current = true;
                return run(() => call('chat_send', { chat: one.id, text, images, model, effort, selection }));
              }}
              onStop={() => run(() => call('chat_stop', { chat: one.id }))}
            />
          </div>
        ))}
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
