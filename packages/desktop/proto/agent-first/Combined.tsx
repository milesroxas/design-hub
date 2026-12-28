// PROTOTYPE variant "Combined": many clients, each with many projects. The app opens on the last
// chat of any client. A client narrows the list and is never a step on the way to a chat; pictures
// are a client's or a project's own page; the search holds all of it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chevron, Close, Folder, Grid } from '../../src/icons.tsx';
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
import { Dot, Find, type Found, useFindKey, type Where } from './find.tsx';
import { More, Panel, Pick, Search, Side, Write } from './icons.tsx';
import { type Act, type Group, Menu } from './menu.tsx';
import { inTerminal, openFolder, useBeside, useRefocus } from './shared.tsx';
import { AskBar, Box, Talk } from './talk.tsx';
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

/** A client's latest work, small, so the select shows whose list this is before the name is read. */
function Mark({ threads, client }: { threads: Thread[]; client: string }) {
  const [last] = ofClient(threads, client)
    .filter((t) => faceOf(t.slug))
    .sort((a, b) => b.at - a.at);
  const face = client === '' ? undefined : faceOf(last?.slug ?? null);
  return <span className="thumb mark">{face ? <img src={face} alt="" /> : <Grid />}</span>;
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
      <Mark threads={threads} client={client} />
      <span className="client__name">
        <span className="sr-only">Client: </span>
        {CLIENTS.find((c) => c.id === client)?.name ?? 'All clients'}
      </span>
      <Pick />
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
  onHide,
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
  onHide: () => void;
  onNew: () => void;
}) {
  const here = ofClient(threads, client).sort((a, b) => b.at - a.at);
  const groups = GROUPS.map((name) => ({ name, all: here.filter((t) => groupOf(t) === name) }));
  const projects = client === '' ? [] : PROJECTS.filter((p) => p.client === client);
  const folds = projects.length > FEW;
  const shown = folds && folded ? [] : projects;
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
      <Switch threads={threads} client={client} onClient={onClient} />
      <button type="button" className="threads__find" onClick={onFind}>
        <Search />
        <span>Find</span>
        <kbd>⌘K</kbd>
      </button>
      <div className="threads__scroll">
        {projects.length > 0 && (
          <section>
            <h3>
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
            </h3>
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                className="place"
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
              <h3>{name}</h3>
              {all.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="row row--faced"
                  aria-current={t.id === current ? 'page' : undefined}
                  onClick={() => acts.open(t.id)}
                >
                  <Thumb slug={t.slug} />
                  <span className="row__title">{t.title}</span>
                  <Dot state={stateOf(t)} />
                  <span className="row__note">
                    {client === ''
                      ? placeOf(t)
                      : [projectOf(t.project).label, protoOf(t.slug)?.title].filter(Boolean).join(' · ')}
                  </span>
                  <span className="row__when">{ago(t.at)}</span>
                </button>
              ))}
            </section>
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
      <span className="card__line" data-state={one && stateOf(one)}>
        {one && <Dot state={stateOf(one)} />}
        <span>{one?.title ?? 'No chat yet'}</span>
      </span>
    </button>
  );
}

/** The pictures of a client or a project, under the names one step down. */
function Pictures({
  place,
  threads,
  lights,
  onPlace,
  onList,
  onNew,
}: {
  place: Place;
  threads: Thread[];
  lights: boolean;
  onPlace: (to: Place) => void;
  onList: () => void;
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
    <section className="pane" aria-label="Prototypes">
      <header className={lights ? 'strip strip--lights' : 'strip'}>
        {lights && <ShowList onShow={onList} />}
        <h1 className="strip__title crumbs">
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
        <button type="button" className="button button--small" onClick={onNew}>
          New chat
        </button>
      </header>
      <div className="desk__scroll" key={`${place.client}/${place.project}`}>
        <div className="desk__in pictures">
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

const ShowList = ({ onShow }: { onShow: () => void }) => (
  <button
    type="button"
    className="icon-button"
    data-focus="list"
    onClick={onShow}
    aria-label="Show the list"
    data-tip="Show the list (⌘B)"
    data-tip-align="start"
  >
    <Side />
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
      <Dot state="working" />
      Starting the project. You can write now.
    </p>
  </div>
);

export function Combined() {
  const { threads, current, went } = useStore();
  const thread = threads.find((t) => t.id === current) ?? threads[0];
  const work = useWork(thread);
  const started = useStarted(thread.project);
  const { beside: open, setBeside } = useBeside(thread);
  const beside = open && thread.slug !== null;
  const [list, setList] = useState(true);
  const [client, setClient] = useState('');
  const [place, setPlace] = useState<Place | null>(null);
  const [folded, setFolded] = useState(false);
  const [finding, setFinding] = useState(false);
  useRefocus(beside, 'beside');
  useRefocus(list, 'list');

  // Going to a chat leaves the pictures, and a list that would not show the chat opens up again.
  // So does moving a new chat to another client's project.
  const here = `${went} ${thread.project}`;
  const [at, setAt] = useState(here);
  if (at !== here) {
    setAt(here);
    setPlace(null);
    if (client !== '' && client !== projectOf(thread.project).client) setClient('');
  }

  // In a narrow window the properties take the list's place, and give it back.
  const rail = work.rail && place === null;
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

  return (
    <div
      className="threads threads--faced"
      data-list={list || undefined}
      data-beside={(beside && !place) || undefined}
    >
      {list && (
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
          onHide={() => setList(false)}
          onNew={fresh}
        />
      )}
      {place ? (
        <Pictures
          place={place}
          threads={threads}
          lights={!list}
          onPlace={go}
          onList={() => setList(true)}
          onNew={fresh}
        />
      ) : (
        <>
          <section className="pane pane--talk" aria-label="Chat">
            <header className={list ? 'strip' : 'strip strip--lights'}>
              {!list && <ShowList onShow={() => setList(true)} />}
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
                <div className="blank">
                  <h2>
                    {thread.slug
                      ? `A new chat about ${protoOf(thread.slug)?.title}`
                      : 'What do you want to make?'}
                  </h2>
                  <p>For {placeOf(thread)}. Claude asks before it pushes, shares or deletes.</p>
                </div>
              }
            />
            <div className="pane__foot">
              <AskBar thread={thread} />
              <Box
                thread={thread}
                selected={work.labels}
                onUnpick={work.stage.unpick}
                onPoint={work.stage.setPointed}
                beside={<ProjectMenu thread={thread} />}
              />
            </div>
          </section>
          {beside && (
            <section className="pane pane--work" aria-label={work.title}>
              <header className="strip">
                <h2 className="strip__title">{work.title}</h2>
                {started && <Variants work={work} />}
                {started && <Tools work={work} hub={false} />}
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
