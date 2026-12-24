// PROTOTYPE variant "Desk": the prototype is the thing. The app opens on what you are making, as
// pictures, each with where it stands; its chats come with it when it opens.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Chevron, Grid } from '../../src/icons.tsx';
import { Pick } from '../../src/Pick.tsx';
import {
  acts,
  ago,
  byNeed,
  gistOf,
  PROJECTS,
  projectOf,
  protoOf,
  stateOf,
  type Thread,
  useStore,
} from './data.ts';
import { faceOf } from './faces.ts';
import { Dot, Find, useFindKey } from './find.tsx';
import { More, Panel, Search } from './icons.tsx';
import { type Act, Menu } from './menu.tsx';
import { inTerminal, openFolder, ProjectPick, useBeside, useRefocus } from './shared.tsx';
import { AskBar, Box, Talk } from './talk.tsx';
import { Tools, useWork, Variants, WorkView } from './work.tsx';

/** One thing on the desk: a prototype and its chats, or a chat that is about none. */
type Piece = { key: string; threads: Thread[] };
const keyOf = (t: Thread) => t.slug ?? t.id;
function piecesOf(threads: Thread[], project: string): Piece[] {
  const by = new Map<string, Thread[]>();
  for (const t of threads
    .filter((t) => t.items.length > 0 && (project === '' || t.project === project))
    .sort(byNeed))
    by.set(keyOf(t), [...(by.get(keyOf(t)) ?? []), t]);
  return [...by].map(([key, all]) => ({ key, threads: all }));
}

function Card({ piece, moving, onOpen }: { piece: Piece; moving: boolean; onOpen: () => void }) {
  const [one] = piece.threads;
  const face = faceOf(one.slug);
  const state = stateOf(one);
  return (
    <button type="button" className="card" data-piece={piece.key} onClick={onOpen}>
      <span className="card__face" style={moving ? { viewTransitionName: 'work' } : undefined}>
        {face ? (
          <img src={face} alt="" width={1280} height={800} />
        ) : (
          <span className="card__words">{gistOf(one)}</span>
        )}
      </span>
      <span className="card__title">{protoOf(one.slug)?.title ?? one.title}</span>
      <span className="card__when">
        {piece.threads.length > 1 && `${piece.threads.length} chats, `}
        {ago(one.at)}
      </span>
      <span className="card__line" data-state={state}>
        <Dot state={state} />
        <span>{face ? (state === 'waiting' ? gistOf(one) : one.title) : projectOf(one.project).name}</span>
      </span>
    </button>
  );
}

/** The card grows into the work and back, where the window can draw that. */
function move(to: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return to();
  document.startViewTransition(() => flushSync(to));
}

export function Desk() {
  const { threads, current, went } = useStore();
  const [home, setHome] = useState(true);
  const [moving, setMoving] = useState('');
  const [project, setProject] = useState('');
  const [finding, setFinding] = useState(false);
  useFindKey(() => setFinding((f) => !f));
  const blank = threads.find((t) => t.items.length === 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again once the last one was used
  useEffect(() => acts.blank(), [blank]);
  const pieces = useMemo(() => piecesOf(threads, project), [threads, project]);

  // Back on the desk where it was left, at the card that was opened.
  const scroller = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  const last = useRef('');
  useLayoutEffect(() => {
    if (home && scroller.current) scroller.current.scrollTop = left.current;
  }, [home]);
  useEffect(() => {
    if (!home || !last.current) return;
    // After the composer, which takes the focus as it arrives.
    const wait = setTimeout(() =>
      document.querySelector<HTMLElement>(`[data-piece="${last.current}"]`)?.focus({ preventScroll: true }),
    );
    return () => clearTimeout(wait);
  }, [home]);

  const open = (t: Thread) => {
    flushSync(() => setMoving(keyOf(t)));
    move(() => {
      acts.open(t.id);
      setHome(false);
    });
  };
  const back = () => {
    const key = keyOf(threads.find((t) => t.id === current) ?? threads[0]);
    last.current = key;
    move(() => {
      setMoving(key);
      setHome(true);
    });
  };
  const actions: Act[] = [openFolder, ...(home ? [] : [inTerminal])];
  const find = finding && (
    <Find
      threads={threads}
      current={home ? '' : current}
      actions={actions}
      onClose={() => setFinding(false)}
    />
  );
  // Found, not clicked: the work of what was found opens.
  const [at, setAt] = useState(went);
  if (at !== went) {
    setAt(went);
    if (home) setHome(false);
  }

  if (!home) return <Open onBack={back} find={find} />;
  return (
    <div className="desk">
      <header className="strip strip--lights strip--bare">
        <span className="strip__space" />
        <Pick
          label="Project"
          value={project}
          options={[
            { value: '', label: 'All projects' },
            ...PROJECTS.map((p) => ({ value: p.id, label: p.name })),
          ]}
          onPick={setProject}
        />
        <button
          type="button"
          className="icon-button"
          onClick={() => setFinding(true)}
          aria-label="Find"
          data-tip="Find (⌘K)"
          data-tip-align="end"
        >
          <Search />
        </button>
        <Menu label="More" icon={<More />} groups={[{ acts: [openFolder] }]} />
      </header>
      <div
        className="desk__scroll"
        ref={scroller}
        onScroll={(event) => {
          left.current = event.currentTarget.scrollTop;
        }}
      >
        <div className="desk__in">
          {blank && (
            <Box
              thread={blank}
              placeholder="What do you want to make?"
              beside={<ProjectPick thread={blank} />}
              onSent={() => {
                acts.open(blank.id);
                setHome(false);
              }}
            />
          )}
          <div className="cards">
            {pieces.map((piece) => (
              <Card
                key={piece.key}
                piece={piece}
                moving={moving === piece.key}
                onOpen={() => open(piece.threads[0])}
              />
            ))}
          </div>
        </div>
      </div>
      {find}
    </div>
  );
}

function Open({ onBack, find }: { onBack: () => void; find: React.ReactNode }) {
  const { threads, current } = useStore();
  const thread = threads.find((t) => t.id === current) ?? threads[0];
  const work = useWork(thread);
  const { beside, setBeside } = useBeside(thread);
  const here = threads.filter((t) => t.slug !== null && t.slug === thread.slug && t.items.length > 0);
  useRefocus(beside, 'beside');
  const [calls] = threads
    .filter((t) => t.id !== thread.id && ['waiting', 'done'].includes(stateOf(t)))
    .sort(byNeed);
  return (
    <div className="open" data-beside={beside || undefined}>
      <section className="pane pane--talk" aria-label="Chat">
        <header className="strip strip--lights">
          <button type="button" className="back" onClick={onBack}>
            <Grid />
            Desk
            {calls && <Dot state={stateOf(calls)} />}
          </button>
          <Menu
            label="Chats"
            align="start"
            className="which"
            groups={[
              ...(here.length > 1
                ? [
                    {
                      name: 'Chats here',
                      acts: here.map((t) => ({
                        label: t.title,
                        on: t.id === thread.id,
                        does: () => acts.open(t.id),
                      })),
                    },
                  ]
                : []),
              {
                acts: [
                  { label: 'New chat', does: () => acts.fresh(thread.project, thread.slug) },
                  inTerminal,
                ],
              },
            ]}
          >
            <span>{thread.title}</span>
            <Chevron />
          </Menu>
          <span className="strip__space" />
          {!beside && (
            <button
              type="button"
              className="icon-button"
              onClick={() => setBeside(true)}
              aria-label={`Show ${work.title}`}
              data-tip={`Show ${work.title}`}
              data-tip-align="end"
            >
              <Panel />
            </button>
          )}
        </header>
        <Talk thread={thread} />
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
            <h1 className="strip__title">{work.title}</h1>
            <Variants work={work} />
            <Tools work={work} />
          </header>
          <div className="open__work">
            <WorkView work={work} />
          </div>
        </section>
      )}
      {find}
    </div>
  );
}
