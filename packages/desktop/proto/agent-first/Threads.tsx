// PROTOTYPE variant "Threads": the conversation is the thing. Every chat of every project is in
// one list, each with the work it is about; the app opens on the last one.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Close } from '../../src/icons.tsx';
import { acts, ago, dayOf, projectOf, protoOf, stateOf, type Thread, useStore } from './data.ts';
import { Dot, Find, useFindKey } from './find.tsx';
import { More, Panel, Search, Side, Write } from './icons.tsx';
import { type Act, Menu } from './menu.tsx';
import { Empty, inTerminal, openFolder, ProjectPick, useBeside, useRefocus } from './shared.tsx';
import { AskBar, Box, Talk } from './talk.tsx';
import { Tools, useWork, Variants, WorkView } from './work.tsx';

const groupOf = (t: Thread) => (stateOf(t) === 'waiting' ? 'Needs you' : dayOf(t.at));

function List({
  threads,
  current,
  onFind,
  onHide,
  onNew,
}: {
  threads: Thread[];
  current: string;
  onFind: () => void;
  onHide: () => void;
  onNew: () => void;
}) {
  const groups = useMemo(() => {
    const by = new Map<string, Thread[]>([
      ['Needs you', []],
      ['Today', []],
      ['This week', []],
      ['Earlier', []],
    ]);
    for (const t of threads.filter((t) => t.items.length > 0).sort((a, b) => b.at - a.at))
      by.get(groupOf(t))?.push(t);
    return [...by].filter(([, all]) => all.length > 0);
  }, [threads]);
  return (
    <nav className="threads__list" aria-label="Chats">
      <header className="strip strip--lights">
        <span className="strip__space" />
        <button
          type="button"
          className="icon-button"
          data-focus="list"
          onClick={onHide}
          aria-label="Hide the list"
          data-tip="Hide the list (⌘B)"
        >
          <Side />
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={onNew}
          aria-label="New chat"
          data-tip="New chat"
          data-tip-align="end"
        >
          <Write />
        </button>
      </header>
      <button type="button" className="threads__find" onClick={onFind}>
        <Search />
        <span>Find</span>
        <kbd>⌘K</kbd>
      </button>
      <div className="threads__scroll">
        {groups.map(([name, all]) => (
          <section key={name}>
            <h3>{name}</h3>
            {all.map((t) => (
              <button
                key={t.id}
                type="button"
                className="row"
                aria-current={t.id === current ? 'page' : undefined}
                onClick={() => acts.open(t.id)}
              >
                <span className="row__title">{t.title}</span>
                <Dot state={stateOf(t)} />
                <span className="row__note">{protoOf(t.slug)?.title ?? projectOf(t.project).name}</span>
                <span className="row__when">{ago(t.at)}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </nav>
  );
}

export function Threads() {
  const { threads, current } = useStore();
  const thread = threads.find((t) => t.id === current) ?? threads[0];
  const work = useWork(thread);
  const { beside, setBeside } = useBeside(thread);
  const [list, setList] = useState(true);
  useRefocus(beside, 'beside');
  useRefocus(list, 'list');
  // In a narrow window the properties take the list's place, and give it back.
  const { rail } = work;
  const gave = useRef(false);
  useEffect(() => {
    if (rail && innerWidth < 1280) {
      setList((had) => {
        gave.current ||= had;
        return false;
      });
    } else if (!rail && gave.current) {
      gave.current = false;
      setList(true);
    }
  }, [rail]);
  const [finding, setFinding] = useState(false);
  useFindKey(() => setFinding((f) => !f));
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'b' || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setList((l) => !l);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const fresh = useCallback(() => acts.fresh(thread.project, null), [thread.project]);
  const actions = useMemo<Act[]>(() => [{ label: 'New chat', does: fresh }, openFolder, inTerminal], [fresh]);
  return (
    <div className="threads" data-list={list || undefined} data-beside={beside || undefined}>
      {list && (
        <List
          threads={threads}
          current={thread.id}
          onFind={() => setFinding(true)}
          onHide={() => setList(false)}
          onNew={fresh}
        />
      )}
      <section className="pane pane--talk" aria-label="Chat">
        <header className={list ? 'strip' : 'strip strip--lights'}>
          {!list && (
            <button
              type="button"
              className="icon-button"
              data-focus="list"
              onClick={() => setList(true)}
              aria-label="Show the list"
              data-tip="Show the list (⌘B)"
              data-tip-align="start"
            >
              <Side />
            </button>
          )}
          <h1 className="strip__title">{thread.title}</h1>
          <Menu
            label="More"
            icon={<More />}
            groups={[
              {
                acts: [
                  ...(thread.slug
                    ? [
                        {
                          label: `New chat about ${protoOf(thread.slug)?.title}`,
                          does: () => acts.fresh(thread.project, thread.slug),
                        },
                      ]
                    : []),
                  inTerminal,
                ],
              },
            ]}
          />
          {!beside && (
            <button
              type="button"
              className="icon-button"
              data-focus="beside"
              onClick={() => setBeside(true)}
              aria-label={`Show ${work.title}`}
              data-tip={`Show ${work.title}`}
              data-tip-align="end"
            >
              <Panel />
            </button>
          )}
        </header>
        <Talk thread={thread} empty={<Empty thread={thread} />} />
        <div className="pane__foot">
          <AskBar thread={thread} />
          <Box
            thread={thread}
            selected={work.labels}
            onUnpick={work.stage.unpick}
            onPoint={work.stage.setPointed}
            beside={<ProjectPick thread={thread} />}
          />
        </div>
      </section>
      {beside && (
        <section className="pane pane--work" aria-label={work.title}>
          <header className="strip">
            <h2 className="strip__title">{work.title}</h2>
            <Variants work={work} />
            <Tools work={work} />
            <button
              type="button"
              className="icon-button"
              data-focus="beside"
              onClick={() => setBeside(false)}
              aria-label={`Close ${work.title}`}
              data-tip="Close"
              data-tip-align="end"
            >
              <Close />
            </button>
          </header>
          <WorkView work={work} />
        </section>
      )}
      {finding && (
        <Find threads={threads} current={thread.id} actions={actions} onClose={() => setFinding(false)} />
      )}
    </div>
  );
}
