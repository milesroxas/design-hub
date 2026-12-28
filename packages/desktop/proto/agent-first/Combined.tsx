// PROTOTYPE. The window: many clients, each with many projects. The app opens on the last chat of
// any client. A client narrows the list and is never a step on the way to a chat; pictures are a
// client's or a project's own page; the search holds all of it. It is laid out as Surface lays out a
// window: the list is the window's own paper, and the chat and the work are panels set into it.

import { type ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Chevron, Close, Folder, Grid } from '../../src/icons.tsx';
import { SidePanel, setOpen, useOpen } from '../../src/panels.tsx';
import {
  acts,
  ago,
  byNeed,
  CLIENTS,
  clientOf,
  dayOf,
  PROJECTS,
  PROTOS,
  type Project,
  type Proto,
  projectOf,
  protoOf,
  stateOf,
  type Thread,
  useStore,
} from './data.ts';
import { faceOf } from './faces.ts';
import { Find, type Found, Stands, useFindKey, type Where } from './find.tsx';
import { More, NewChat, Panel, Search, Side } from './icons.tsx';
import { type Act, type Group, Menu } from './menu.tsx';
import { inTerminal, openFolder, useBeside, useRefocus } from './shared.tsx';
import { Asks, Box, Talk } from './talk.tsx';
import { Tools, useWork, Variants, WorkView } from './work.tsx';

/** What a page of pictures is of: every client, one client, or one project. */
type Place = { client: string; project: string };

const placeOf: Where = (t) => `${clientOf(t.project).name} · ${projectOf(t.project).label}`;
const said = (t: Thread) => t.items.length > 0;
const newest = (threads: Thread[]) => threads.reduce((most, t) => Math.max(most, t.at), 0);
const ofClient = (threads: Thread[], client: string) =>
  threads.filter((t) => said(t) && (client === '' || projectOf(t.project).client === client));

const groupOf = (t: Thread) => (stateOf(t) === 'waiting' ? 'Needs you' : dayOf(t.at));
const GROUPS = ['Needs you', 'Today', 'This week', 'Earlier'];

/** A client's latest work, small, so the menu shows whose list each one is before the name is read. */
function Mark({ threads, client }: { threads: Thread[]; client: string }) {
  const [last] = ofClient(threads, client)
    .filter((t) => faceOf(t.slug))
    .sort((a, b) => b.at - a.at);
  const face = client === '' ? undefined : faceOf(last?.slug ?? null);
  return <span className="client__mark">{face ? <img src={face} alt="" /> : <Grid />}</span>;
}

/** The client the list is narrowed to. Picking one goes on where the person left it. */
function Switch({
  threads,
  client,
  onClient,
}: {
  threads: Thread[];
  client: string;
  onClient: (id: string) => void;
}) {
  const waits = (id: string) => ofClient(threads, id).filter((t) => stateOf(t) === 'waiting').length;
  const act = (id: string, label: string): Act => {
    const count = waits(id);
    return {
      label,
      mark: <Mark threads={threads} client={id} />,
      on: client === id,
      note: count > 0 && id !== '' ? `${count} ${count === 1 ? 'needs' : 'need'} you` : undefined,
      does: () => onClient(id),
    };
  };
  const byLast = [...CLIENTS].sort(
    (a, b) => newest(ofClient(threads, b.id)) - newest(ofClient(threads, a.id)),
  );
  return (
    <Menu
      label="Client"
      align="start"
      select
      className="client"
      groups={[
        { acts: [act('', 'All clients')] },
        { name: 'Clients', acts: byLast.map((c) => act(c.id, c.name)) },
        { acts: [openFolder] },
      ]}
    >
      <span className="client__name">
        <span className="sr-only">Client: </span>
        {CLIENTS.find((c) => c.id === client)?.name ?? 'All clients'}
      </span>
      <Chevron />
    </Menu>
  );
}

/** A small picture of the work: the eye knows the client before it reads the name. */
function Thumb({ slug }: { slug: string | null }) {
  const face = faceOf(slug);
  return <span className="thumb">{face ? <img src={face} alt="" /> : <Folder />}</span>;
}

/** With more projects than this, the list lets the person fold them away. */
const FEW = 2;

function List({
  threads,
  current,
  client,
  place,
  folded,
  onFold,
  onClient,
  onPlace,
  onFind,
  onNew,
}: {
  threads: Thread[];
  /** The open chat, or none while a page of pictures is open. */
  current: string;
  client: string;
  place: Place | null;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onClient: (id: string) => void;
  onPlace: (to: Place) => void;
  onFind: () => void;
  onNew: () => void;
}) {
  const here = ofClient(threads, client).sort((a, b) => b.at - a.at);
  const groups = GROUPS.map((name) => ({ name, all: here.filter((t) => groupOf(t) === name) }));
  const projects = client === '' ? [] : PROJECTS.filter((p) => p.client === client);
  const folds = projects.length > FEW;
  const shown = folds && folded ? [] : projects;
  return (
    <nav className="side" aria-label="Chats">
      {/* Beside the Mac's own buttons, so the list starts one row down and not three. */}
      <div className="side__acts">
        <button
          type="button"
          className="icon-button"
          onClick={onNew}
          aria-label="New chat"
          data-tip="New chat"
          data-tip-align="end"
        >
          <NewChat />
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={onFind}
          aria-label="Search"
          aria-keyshortcuts="Meta+K"
          data-tip="Search (⌘K)"
          data-tip-align="end"
        >
          <Search />
        </button>
      </div>
      <Switch threads={threads} client={client} onClient={onClient} />
      <div className="side__scroll">
        {projects.length > 0 && (
          <section>
            <h2>
              {folds ? (
                <button
                  type="button"
                  className="fold"
                  aria-expanded={!folded}
                  onClick={() => onFold(!folded)}
                >
                  Projects
                  <Chevron />
                  {folded && <span className="fold__count">{projects.length}</span>}
                </button>
              ) : (
                'Projects'
              )}
            </h2>
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                className="side__row"
                aria-current={place?.project === p.id ? 'page' : undefined}
                onClick={() => onPlace({ client, project: p.id })}
              >
                <Folder />
                <span>{p.label}</span>
              </button>
            ))}
          </section>
        )}
        {groups
          .filter((g) => g.all.length > 0)
          .map(({ name, all }) => (
            <section key={name}>
              <h2>{name}</h2>
              {all.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="row"
                  aria-current={t.id === current ? 'page' : undefined}
                  onClick={() => acts.open(t.id)}
                >
                  <Thumb slug={t.slug} />
                  <span className="row__title">{t.title}</span>
                  <span className="row__note">
                    {client === ''
                      ? placeOf(t)
                      : [projectOf(t.project).label, protoOf(t.slug)?.title].filter(Boolean).join(' · ')}
                  </span>
                  <span className="row__when">
                    {/* The heading over it says that a chat needs the person. */}
                    {['working', 'done'].includes(stateOf(t)) && <Stands state={stateOf(t)} />}
                    {stateOf(t) !== 'done' && ago(t.at)}
                  </span>
                </button>
              ))}
            </section>
          ))}
      </div>
    </nav>
  );
}

/** What is left of the list once it is folded: its two buttons, and the chats as their pictures. */
function ListStrip({
  threads,
  current,
  client,
  onFind,
  onNew,
}: {
  threads: Thread[];
  current: string;
  client: string;
  onFind: () => void;
  onNew: () => void;
}) {
  const here = ofClient(threads, client).sort((a, b) => b.at - a.at);
  const waits = here.filter((t) => stateOf(t) === 'waiting');
  return (
    <nav className="strip" aria-label="Chats">
      <button type="button" className="icon-button" onClick={onNew} aria-label="New chat">
        <NewChat />
      </button>
      <button type="button" className="icon-button" onClick={onFind} aria-label="Search">
        <Search />
      </button>
      <div className="strip__chats">
        {[...waits, ...here.filter((t) => !waits.includes(t))].map((t) => (
          <button
            key={t.id}
            type="button"
            className="strip__chat"
            aria-label={`${t.title}, ${placeOf(t)}`}
            aria-current={t.id === current ? 'page' : undefined}
            onClick={() => acts.open(t.id)}
          >
            <Thumb slug={t.slug} />
            {stateOf(t) !== 'quiet' && <i data-state={stateOf(t)} />}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Card({ proto, threads }: { proto: Proto; threads: Thread[] }) {
  const [one] = threads.filter((t) => t.slug === proto.slug && said(t)).sort(byNeed);
  return (
    <button type="button" className="card" onClick={() => acts.goTo(proto.slug)}>
      <span className="card__face">
        <img src={faceOf(proto.slug)} alt="" width={1280} height={800} />
      </span>
      <span className="card__title">{proto.title}</span>
      <span className="card__when">{one && ago(one.at)}</span>
      <span className="card__line">
        <span>{one?.title ?? 'No chat yet'}</span>
        {one && <Stands state={stateOf(one)} />}
      </span>
    </button>
  );
}

/** The pictures of a client or a project, under the names one step down. */
function Pictures({
  place,
  threads,
  fold,
  onPlace,
  onNew,
}: {
  place: Place;
  threads: Thread[];
  /** The button that hides the list, or shows it. */
  fold: ReactNode;
  onPlace: (to: Place) => void;
  onNew: () => void;
}) {
  const lastOf = (projects: Project[]) =>
    newest(threads.filter((t) => said(t) && projects.some((p) => p.id === t.project)));
  const client = CLIENTS.find((c) => c.id === place.client);
  const project = PROJECTS.find((p) => p.id === place.project);
  const parts = project
    ? [{ id: project.id, name: '', projects: [project], to: null }]
    : client
      ? PROJECTS.filter((p) => p.client === client.id).map((p) => ({
          id: p.id,
          name: p.label,
          projects: [p],
          to: { client: client.id, project: p.id },
        }))
      : CLIENTS.map((c) => ({
          id: c.id,
          name: c.name,
          projects: PROJECTS.filter((p) => p.client === c.id),
          to: { client: c.id, project: '' },
        }));
  return (
    <section className="panel" aria-label="Prototypes">
      <header className="bar bar--first">
        {fold}
        <h1 className="bar__title crumbs">
          {client && project ? (
            <>
              <button type="button" onClick={() => onPlace({ client: client.id, project: '' })}>
                {client.name}
              </button>
              <span aria-hidden="true">/</span>
              {project.label}
            </>
          ) : (
            (client?.name ?? 'All clients')
          )}
        </h1>
        <button type="button" className="button" onClick={onNew}>
          New chat
        </button>
      </header>
      <div className="pictures" key={`${place.client}/${place.project}`}>
        <div className="pictures__in">
          {parts
            .sort((a, b) => lastOf(b.projects) - lastOf(a.projects))
            .map((part) => (
              <section key={part.id}>
                {part.to && (
                  <h2>
                    <button type="button" onClick={() => part.to && onPlace(part.to)}>
                      {part.name}
                      <Chevron />
                    </button>
                  </h2>
                )}
                <div className="cards">
                  {PROTOS.filter((p) => part.projects.some((one) => one.id === p.project)).map((p) => (
                    <Card key={p.slug} proto={p} threads={threads} />
                  ))}
                </div>
              </section>
            ))}
        </div>
      </div>
    </section>
  );
}

/** The first button of the page's bar, in one place whether the list shows or not. */
const Fold = ({ list, onList }: { list: boolean; onList: (to: boolean) => void }) => (
  <button
    type="button"
    className="icon-button"
    onClick={() => onList(!list)}
    aria-label={list ? 'Hide the list' : 'Show the list'}
    aria-expanded={list}
    data-tip={list ? 'Hide the list (⌘B)' : 'Show the list (⌘B)'}
    data-tip-align="start"
  >
    <Side list={list} />
  </button>
);

/** The project of a new chat, under its client's name. */
function ProjectMenu({ thread }: { thread: Thread }) {
  if (said(thread) || thread.slug) return null;
  const groups: Group[] = CLIENTS.map((c) => ({
    name: c.name,
    acts: PROJECTS.filter((p) => p.client === c.id).map((p) => ({
      label: p.label,
      on: p.id === thread.project,
      does: () => {
        acts.project(thread.id, p.id);
        // The next thing is the message, so the cursor goes back to it.
        document.getElementById('ask')?.focus();
      },
    })),
  }));
  return (
    <Menu label="Project" side="over" align="start" className="which" groups={groups}>
      <span>{placeOf(thread)}</span>
      <Chevron />
    </Menu>
  );
}

/** A project's server takes a moment the first time. Made up here: every project shares one. */
const START = 2500;
function useStarted(project: string) {
  const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set([project]));
  const is = ready.has(project);
  useEffect(() => {
    if (is) return;
    const wait = setTimeout(() => setReady((had) => new Set([...had, project])), START);
    return () => clearTimeout(wait);
  }, [is, project]);
  return is;
}

const Starting = ({ slug }: { slug: string | null }) => (
  <div className="starting">
    <img className="work__face" src={faceOf(slug)} alt="" />
    <p role="status">
      <span className="live" />
      Starting the project. You can write now.
    </p>
  </div>
);

/** Under this width the list and the properties do not both fit beside the work. */
const NARROW = matchMedia('(max-width: 1279px)');
const useNarrow = () =>
  useSyncExternalStore(
    (tell) => {
      NARROW.addEventListener('change', tell);
      return () => NARROW.removeEventListener('change', tell);
    },
    () => NARROW.matches,
  );

export function Combined() {
  const { threads, current, went } = useStore();
  const thread = threads.find((t) => t.id === current) ?? threads[0];
  const work = useWork(thread);
  const started = useStarted(thread.project);
  const { beside: open, setBeside } = useBeside(thread);
  const beside = open && thread.slug !== null;
  const listKept = useOpen('list');
  const chatOpen = useOpen('chat');
  const [client, setClient] = useState('');
  const [place, setPlace] = useState<Place | null>(null);
  const [folded, setFolded] = useState(false);
  const [finding, setFinding] = useState(false);
  useRefocus(beside, 'beside');

  // Going to a chat leaves the pictures, and a list that would not show the chat opens up again.
  // So does moving a new chat to another client's project.
  const here = `${went} ${thread.project}`;
  const [at, setAt] = useState(here);
  if (at !== here) {
    setAt(here);
    setPlace(null);
    if (client !== '' && client !== projectOf(thread.project).client) setClient('');
  }

  // In a narrow window the properties need the list's room, and give it back.
  const narrow = useNarrow();
  const held = work.rail && place === null && narrow;
  const list = listKept && !held;

  useFindKey(() => setFinding((f) => !f));
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'b' || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setOpen('list', !list);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [list]);

  const go = useCallback((to: Place) => {
    setPlace(to);
    // The list follows to a client's page, so its projects stand beside it.
    setClient(to.client);
  }, []);
  const pickClient = (id: string) => {
    setClient(id);
    if (place) return setPlace({ client: id, project: '' });
    if (id === '' || projectOf(thread.project).client === id) return;
    const [last] = ofClient(threads, id).sort((a, b) => b.at - a.at);
    if (last) acts.open(last.id);
  };
  // Where the person is, or was last in the client they look at.
  const target = useMemo(() => {
    if (place?.project) return place.project;
    const wanted = place?.client ?? '';
    if (wanted === '' || projectOf(thread.project).client === wanted) return thread.project;
    const [last] = ofClient(threads, wanted).sort((a, b) => b.at - a.at);
    return last?.project ?? thread.project;
  }, [place, thread.project, threads]);
  const fresh = useCallback(() => void acts.fresh(target, null), [target]);

  const actions = useMemo<Act[]>(() => [{ label: 'New chat', does: fresh }, openFolder, inTerminal], [fresh]);
  const places = useMemo<Found[]>(
    () => [
      ...CLIENTS.map((c) => ({
        id: `c-${c.id}`,
        group: 'Clients',
        label: c.name,
        note: PROJECTS.filter((p) => p.client === c.id)
          .map((p) => p.label)
          .join(', '),
        does: () => go({ client: c.id, project: '' }),
      })),
      ...PROJECTS.map((p) => ({
        id: `j-${p.id}`,
        group: 'Projects',
        label: p.label,
        note: clientOf(p.id).name,
        does: () => go({ client: p.client, project: p.id }),
      })),
    ],
    [go],
  );

  const fold = <Fold list={list} onList={(to) => setOpen('list', to)} />;
  const chatFolds = beside && !place;
  return (
    <div className="frame">
      <SidePanel
        id="list"
        name="the list"
        held={held}
        strip={
          <ListStrip
            threads={threads}
            current={place ? '' : thread.id}
            client={client}
            onFind={() => setFinding(true)}
            onNew={fresh}
          />
        }
      >
        <List
          threads={threads}
          current={place ? '' : thread.id}
          client={client}
          place={place}
          folded={folded}
          onFold={setFolded}
          onClient={pickClient}
          onPlace={go}
          onFind={() => setFinding(true)}
          onNew={fresh}
        />
      </SidePanel>
      {place ? (
        <Pictures place={place} threads={threads} fold={fold} onPlace={go} onNew={fresh} />
      ) : (
        <>
          <SidePanel
            id="chat"
            name="the chat"
            folds={chatFolds}
            strip={
              <div className="panel strip strip--chat">
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setOpen('chat', true)}
                  aria-label="Show the chat"
                >
                  <Side list={false} />
                </button>
                <span aria-hidden="true">{thread.title}</span>
              </div>
            }
          >
            <section className="panel" aria-label="Chat">
              <header className="bar bar--first">
                {fold}
                <div className="named">
                  <h1>{thread.title}</h1>
                  <button
                    type="button"
                    onClick={() => go({ client: projectOf(thread.project).client, project: thread.project })}
                    aria-label={`Open ${placeOf(thread)}`}
                  >
                    {placeOf(thread)}
                  </button>
                </div>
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
                                does: () => void acts.fresh(thread.project, thread.slug),
                              },
                            ]
                          : []),
                        inTerminal,
                      ],
                    },
                  ]}
                />
                {!beside && thread.slug && (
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
              <Talk
                thread={thread}
                empty={
                  <div className="start">
                    <h2>
                      {thread.slug
                        ? `A new chat about ${protoOf(thread.slug)?.title}`
                        : 'What do you want to make?'}
                    </h2>
                    <p>For {placeOf(thread)}. Claude asks before it pushes, shares or deletes.</p>
                  </div>
                }
              />
              <div className="foot">
                <Asks thread={thread} />
                <Box
                  thread={thread}
                  selected={work.labels}
                  onUnpick={work.stage.unpick}
                  onPoint={work.stage.setPointed}
                  beside={<ProjectMenu thread={thread} />}
                />
              </div>
            </section>
          </SidePanel>
          {beside && (
            <section className="panel" aria-label={work.title}>
              <header className={chatOpen ? 'bar' : 'bar bar--first'}>
                {!chatOpen && fold}
                <h2 className="bar__title">{work.title}</h2>
                {started && <Variants work={work} />}
                {started && <Tools work={work} />}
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
              {started ? <WorkView work={work} /> : <Starting slug={thread.slug} />}
            </section>
          )}
        </>
      )}
      {finding && (
        <Find
          threads={threads}
          current={place ? '' : thread.id}
          actions={actions}
          places={places}
          where={placeOf}
          onClose={() => setFinding(false)}
        />
      )}
    </div>
  );
}
