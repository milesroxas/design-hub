// PROTOTYPE variant "Command": the work has the window, and one field does the rest. Words go
// to Claude; the same field finds things. There is no list, no tab and no second panel.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Chevron } from '../../src/icons.tsx';
import { acts, askOf, byNeed, gistOf, projectOf, stateOf, useStore } from './data.ts';
import { Dot, FindBody, Results, useFindKey, useFound } from './find.tsx';
import type { Act } from './menu.tsx';
import { Empty, inTerminal, openFolder, ProjectPick, useRefocus } from './shared.tsx';
import { AskBar, Box, Talk } from './talk.tsx';
import { Tools, useWork, Variants, WorkView } from './work.tsx';

/** As many as fit over the field without hiding the work. */
const OFFERED = 4;

export function Command() {
  const { threads, current } = useStore();
  const thread = threads.find((t) => t.id === current) ?? threads[0];
  const work = useWork(thread);
  // Which chat is open over the work: going to another one closes it.
  const [open, setOpen] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [at, setAt] = useState(-1);
  const talking = open === thread.id;
  useFindKey(() => setFinding((f) => !f));
  useRefocus(`${talking}${finding}`, 'ask');
  const top = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!finding) return;
    const away = (event: PointerEvent) => {
      const on = event.target as Node;
      if (!dock.current?.contains(on) && !top.current?.contains(on)) setFinding(false);
    };
    // A press inside the work's page is heard only as the window losing focus.
    const off = () => setFinding(false);
    addEventListener('pointerdown', away, true);
    addEventListener('blur', off);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('blur', off);
    };
  }, [finding]);

  const actions = useMemo<Act[]>(
    () => [
      {
        label: 'New chat',
        note: work.title,
        does: () => acts.fresh(thread.project, thread.slug),
      },
      { label: 'New chat in a project', does: () => setOpen(acts.fresh(thread.project, null)) },
      openFolder,
      inTerminal,
    ],
    [thread.project, thread.slug, work.title],
  );
  // A few short words can be the name of something: it is offered, and Return still asks Claude.
  const words = thread.draft.trim().split(/\s+/);
  const query =
    words.length <= 3 && thread.draft.trim().length > 1 && !thread.draft.startsWith('/') ? thread.draft : '';
  const all = useFound(query, threads, thread.id, actions);
  const offered = query ? all.slice(0, OFFERED) : [];
  const go = (n: number) => {
    acts.draft(thread.id, '');
    setAt(-1);
    offered[n]?.does();
  };

  const others = threads
    .filter((t) => t.id !== thread.id && ['waiting', 'done'].includes(stateOf(t)))
    .sort(byNeed);
  const running = thread.running && !askOf(thread);

  return (
    <div className="cmd">
      <header className="strip strip--lights strip--bare">
        <button
          ref={top}
          type="button"
          className="cmd__here"
          aria-expanded={finding}
          onClick={() => setFinding((f) => !f)}
          data-tip="Find (⌘K)"
        >
          <span>{work.title}</span>
          <span className="cmd__project">{projectOf(thread.project).name}</span>
        </button>
        <span className="strip__space" />
        <Variants work={work} />
        <Tools work={work} more={[{ name: 'Chat', acts: [actions[0], inTerminal] }]} />
      </header>
      <WorkView work={work} />
      <footer className="dock">
        <div className="dock__side">
          {others[0] && (
            <button type="button" className="elsewhere" onClick={() => acts.open(others[0].id)}>
              <Dot state={stateOf(others[0])} />
              <span>{others[0].title}</span>
              {others.length > 1 && <span className="elsewhere__more">+{others.length - 1}</span>}
            </button>
          )}
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape, wherever the focus is in it */}
        <div
          ref={dock}
          className="dock__in"
          data-open={talking || finding || undefined}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented || !(talking || finding)) return;
            event.preventDefault();
            if (finding) setFinding(false);
            else setOpen(null);
          }}
        >
          {finding ? (
            <FindBody
              up
              threads={threads}
              current={thread.id}
              actions={actions}
              onClose={() => setFinding(false)}
            />
          ) : (
            <>
              {talking && (
                <>
                  <header className="dock__head">
                    <h1>{thread.title}</h1>
                    <button
                      type="button"
                      className="icon-button dock__shut"
                      onClick={() => setOpen(null)}
                      aria-label="Close the chat"
                      data-tip="Close (Esc)"
                      data-tip-align="end"
                    >
                      <Chevron />
                    </button>
                  </header>
                  <Talk thread={thread} empty={<Empty thread={thread} />} />
                </>
              )}
              {offered.length > 0 && !talking && (
                <Results
                  found={offered}
                  at={at}
                  id="offered"
                  hint="↓ to pick one, Return asks Claude"
                  onPick={(one) => go(offered.indexOf(one))}
                />
              )}
              <AskBar thread={thread} onOpen={talking ? undefined : () => setOpen(thread.id)} />
              {!talking && !askOf(thread) && offered.length === 0 && thread.items.length > 0 && (
                <button
                  type="button"
                  className="last"
                  onClick={() => setOpen(thread.id)}
                  aria-label="Open the chat"
                >
                  <span className="last__words" data-live={running || undefined}>
                    {gistOf(thread)}
                  </span>
                  <Chevron />
                </button>
              )}
              <Box
                bare
                escStops={!talking}
                thread={thread}
                selected={work.labels}
                onUnpick={work.stage.unpick}
                onPoint={work.stage.setPointed}
                placeholder="Ask Claude, or type a name to go there"
                over={
                  talking && thread.items.length === 0 ? (
                    <div className="dock__pick">
                      <ProjectPick thread={thread} />
                    </div>
                  ) : null
                }
                onKey={(event) => {
                  if (event.key === 'Escape' && at >= 0) setAt(-1);
                  else if (event.key === 'Escape' && talking) setOpen(null);
                  else if (event.key === 'ArrowUp' && thread.draft === '' && !talking) setOpen(thread.id);
                  else if (offered.length > 0 && !talking && event.key === 'ArrowDown')
                    setAt(Math.min(at + 1, offered.length - 1));
                  else if (at >= 0 && event.key === 'ArrowUp') setAt(at - 1);
                  else if (at >= 0 && at < offered.length && event.key === 'Enter') go(at);
                  else {
                    if (event.key.length === 1) setAt(-1);
                    return false;
                  }
                  return true;
                }}
              />
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
