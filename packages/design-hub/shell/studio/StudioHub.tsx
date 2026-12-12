import { builtAt, version } from 'virtual:design-hub/build';
import { useHashRoute, useStoredState } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { featureTitle } from '../../core/feature';
import { HANDOFF_START, type Listed } from '../../core/prototype';
import { INTERNAL_SPACE, LIMITS, type Role } from '../../core/review/model';
import { AgentPrompt, ByHand, usePromptCopy } from '../AgentPrompt';
import { Chips, type Facet, type Filters, filtering, matches, useFilterMenu } from '../filters';
import { statusLabel } from '../milestones';
import { CenterPeek, HomeLink, useBehind, useHome } from '../Peek';
import { call, createReviewStore, type MailState, type Me, useReviewState } from '../review/client';
import { type Macs, People } from '../review/People';
import { agoText, headActionOf, macsAsked, managesStudio, sharedText } from '../review/view';
import { Sidebar } from '../Sidebar';
import '../index.css';
import type { Brand } from '../../core/review/brand';
import { type HubLoaded, HubPage, hit, NoMatch, useHubData } from './page';
import {
  CLAUDE_CODE,
  createProjectPrompt,
  githubPrompt,
  internalPrompt,
  newProjectPrompt,
  workPrompt,
} from './prompts';
import { Settings } from './Settings';
import { StudioGuide } from './StudioGuide';
import { FirstTour } from './Tour';

/**
 * What the studio hub shows of a project and a client: the server sends no
 * more. `repo` whether one is recorded (Work on this needs it); `shared` once
 * a share recorded it.
 */
type ListedProject = {
  slug: string;
  name: string;
  built: boolean;
  repo?: boolean;
  shared?: { by: string; at: string };
};
/** A project someone asked the owner for (M5): its id, for Create it, its name, and who asked. */
type Request = { id: string; name: string; by: string };
type ListedClient = {
  slug: string;
  name: string;
  host: string;
  waiting: boolean;
  projects: ListedProject[];
  /** Absent from a studio older than requests. */
  requests?: Request[];
};
/** A client as the list holds it: its slug is its id, which is what its home's address names. */
type Client = ListedClient & { id: string };
/** The internal space, as the list sends it apart from the clients (internal.md): absent until the owner adds it. */
type StudioList = { clients: ListedClient[]; internal?: ListedClient };
/** The internal space, read as a client is, so a project's home and tiles serve both. */
const internalOf = (i: ListedClient): Client => ({ ...i, id: INTERNAL_SPACE, name: 'Internal' });
const isInternal = (client: Pick<Client, 'slug'>) => client.slug === INTERNAL_SPACE;
/** A project as its own home holds it: its id is `<client>/<project>`, as its home's address names it. */
type ProjectAt = { id: string; client: Client; project: ListedProject };
type HomeOf = Client | ProjectAt;
const isProject = (h: HomeOf): h is ProjectAt => 'project' in h;
const projectId = (client: string, project: string) => `${client}/${project}`;

type Loaded = HubLoaded<StudioList>;
type Ready = Extract<Loaded, { status: 'ready' }>;

/**
 * The studio hub's views: its clients, its own people on a page of their
 * own, the Guide to how it all works, and Settings, which the gear at the
 * sidebar's foot opens rather than a link among the views.
 */
const VIEWS = {
  clients: {
    href: '#/',
    title: 'Clients',
    icon: 'briefcase-01',
  },
  internal: {
    href: '#/internal',
    title: 'Internal',
    icon: 'cube-01',
  },
  people: {
    href: '#/people',
    title: 'Team',
    icon: 'users-01',
  },
  guide: {
    href: '#/guide',
    title: 'Guide',
    icon: 'help-circle',
  },
  settings: {
    href: '#/settings',
    title: 'Settings',
    icon: 'settings-02',
  },
} as const;
/** The views the sidebar lists; Settings is the gear at its foot. */
const LISTED = ['clients', 'internal', 'people', 'guide'] as const;
type View = keyof typeof VIEWS;
/** A client's home, over Clients: `#/c/<client>`, and its projects' `#/c/<client>/<project>`. */
const HOME = '#/c/';
/** An internal project's home, over Internal: `#/i/<project>`, its id `internal/<project>`. */
const INTERNAL_HOME = '#/i/';
const INTERNAL_ID = `${INTERNAL_SPACE}/`;
const homeHash = (id: string) =>
  id.startsWith(INTERNAL_ID) ? `${INTERNAL_HOME}${id.slice(INTERNAL_ID.length)}` : `${HOME}${id}`;
const rowId = (slug: string) => `client-${slug}`;
/** Where a home closes to: the view it was opened over. */
const homeAt = (view: View) => ({
  row: rowId,
  href: homeHash,
  closed: view === 'internal' ? VIEWS.internal.href : VIEWS.clients.href,
});

/** A client as the search leaves it: whole when its name, slug or address matches, else only its matching projects. */
function shownOf(client: Client, q: string): Client | null {
  if (!q || hit(q, client.name, client.slug, client.host)) return client;
  const projects = client.projects.filter((p) => hit(q, p.name, p.slug));
  return projects.length ? { ...client, projects } : null;
}

/** The view a hash names: Internal for an internal project's home too, Clients for any it does not. */
const viewOf = (path: string): View =>
  path.startsWith(INTERNAL_HOME)
    ? 'internal'
    : ((Object.keys(VIEWS) as View[]).find((v) => v !== 'clients' && VIEWS[v].href === path) ?? 'clients');

/** The home a hash names: a client's or its project's (`#/c/…`), an internal project's (`#/i/<project>`), or none. */
function homeOf(path: string): string | null {
  if (path.startsWith(HOME)) return path.slice(HOME.length);
  return path.startsWith(INTERNAL_HOME) ? `${INTERNAL_ID}${path.slice(INTERNAL_HOME.length)}` : null;
}

/** What the hash names: `#/people` is Team, `#/guide` the Guide, `#/settings` Settings, `#/internal` Internal, `#/c/<client>` that client's home over Clients, `#/i/<project>` an internal project's over Internal, anything else Clients. The tab's title follows it. */
function useRoute(): { view: View; home: string | null } {
  const { path } = useHashRoute();
  const view = viewOf(path);
  useEffect(() => {
    document.title = VIEWS[view].title;
  }, [view]);
  return { view, home: homeOf(path) };
}

/** The page's list, and a way to read it again: after a rename, so every row carries the new name. */
function useClients(): { loaded: Loaded; reload: () => void } {
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { loaded: useHubData<StudioList>('clients', tick), reload };
}

export function StudioHub() {
  const { loaded, reload } = useClients();
  const route = useRoute();
  const { view } = route;
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const { clients, internal, shown, home, order } = useHomes(loaded, route, q);
  const behind = useBehind(home.open);
  // The studio's people, held here so the page's head knows how sign-in mail stands.
  const people = useMemo(() => createReviewStore(''), []);
  const { mail, devices } = useReviewState(people);
  // Search finds clients and projects: typing on Team or the Guide goes to Clients, where the matches are; Internal searches its own.
  const onType = () => {
    if (view !== 'clients' && view !== 'internal') location.hash = VIEWS.clients.href;
  };
  const { me, creates, brand } = whoOf(loaded);
  // A member's own Macs, so a project's home can tell someone who has none yet that Claude Code is needed (M8).
  const member = loaded.status === 'ready' && loaded.role === 'member';
  useEffect(() => {
    if (member) void people.loadDevices(false);
  }, [member, people]);
  const newcomer = member && devices?.length === 0;
  // Only the owner can move the studio to a newer Design Hub, so only their foot checks for one.
  const owns = loaded.status === 'ready' && loaded.role === 'owner';
  const sidebar = (
    <Sidebar
      label="Search clients and projects"
      search={loaded.status === 'ready' ? { query, setQuery, onType } : undefined}
      who={me}
      views={viewsOf(view, q, clients, { clients: !shown.length, internal: !internalHits(internal, q) })}
      jumpsLabel="Open a client"
      onJump={(slug) => home.show(slug, true)}
      build={{ version, builtAt, upgrade: owns }}
      brand={brand}
      settings={{ href: VIEWS.settings.href, current: view === 'settings' }}
    />
  );
  return (
    <>
      {/* On a phone the home leaves the tab bar live, so only the page under it goes inert. */}
      <div inert={behind.wrap}>
        <HubPage
          sidebar={sidebar}
          title={VIEWS[view].title}
          action={headAction(view, loaded, mail)}
          inert={behind.page}
        >
          <Body
            loaded={loaded}
            view={view}
            query={query}
            shown={shown}
            internal={internal}
            home={home}
            people={people}
            onSaved={reload}
          />
        </HubPage>
      </div>
      <HomePeek home={home} order={order} back={VIEWS[view === 'internal' ? 'internal' : 'clients'].title}>
        {(at) => (
          <HomeBody key={at.id} at={at} me={me} creates={creates} newcomer={newcomer} onChanged={reload} />
        )}
      </HomePeek>
      <FirstTour
        me={me}
        who="studio"
        studio={loaded.status === 'ready' ? loaded.studioName : null}
        loading={loaded.status === 'loading'}
      />
    </>
  );
}

/**
 * The page's clients and internal space as the list holds them, those a
 * search leaves, the home that is open, and the order J and K step through:
 * the internal projects on Internal, the shown clients and their projects
 * anywhere else.
 */
function useHomes(loaded: Loaded, route: { view: View; home: string | null }, q: string) {
  const ready = loaded.status === 'ready' ? loaded : null;
  const clients = useMemo(() => (ready?.clients ?? []).map((c) => ({ ...c, id: c.slug })), [ready]);
  const internal = useMemo(() => (ready?.internal ? internalOf(ready.internal) : null), [ready]);
  const shown = clients.map((c) => shownOf(c, q)).filter((c) => c !== null);
  // Each project has a home of its own, beside its client's; an internal project's has no client home above it.
  const homes = useMemo<HomeOf[]>(
    () => [...clients.flatMap((c) => [c, ...projectHomes(c)]), ...projectHomes(internal)],
    [clients, internal],
  );
  const home = useHome(route.home, homes, homeAt(route.view));
  const order =
    route.view === 'internal'
      ? projectHomes(internal)
          .filter((h) => !q || hit(q, h.project.name, h.project.slug))
          .map((h) => h.id)
      : shown.flatMap((c) => [c.id, ...c.projects.map((p) => projectId(c.slug, p.slug))]);
  return { clients, internal, shown, home, order };
}

/** Whether a search finds any internal project. */
const internalHits = (internal: Client | null, q: string) =>
  Boolean(internal?.projects.some((p) => hit(q, p.name, p.slug)));

/** Every project of a client, or of the internal space, as the home it opens. */
const projectHomes = (c: Client | null): ProjectAt[] =>
  c ? c.projects.map((p) => ({ id: projectId(c.slug, p.slug), client: c, project: p })) : [];

/** The sidebar's views: Clients with a jump to each client, Internal, Team and the Guide. A search dims every view it finds nothing in. */
const viewsOf = (view: View, q: string, clients: Client[], none: { clients: boolean; internal: boolean }) =>
  LISTED.map((v) => ({
    key: v,
    label: VIEWS[v].title,
    href: VIEWS[v].href,
    icon: VIEWS[v].icon,
    current: v === view,
    empty: Boolean(q) && (v === 'clients' ? none.clients : v === 'internal' ? none.internal : true),
    jumps:
      v === 'clients'
        ? clients.map((c) => ({ key: c.slug, label: c.name, hits: Boolean(shownOf(c, q)) }))
        : undefined,
  }));

type Home = ReturnType<typeof useHome<HomeOf>>;

/** Who reads the page once it has loaded, and whether they are the one who makes the studio's projects. */
const whoOf = (loaded: Loaded): { me: Me | null; creates: boolean; brand: Brand | null } =>
  loaded.status === 'ready'
    ? { me: loaded.me, creates: managesStudio(loaded.role), brand: loaded.brand }
    : { me: null, creates: false, brand: null };

/** The home that is open, a client's or a project's, over the list (../Peek.tsx). */
function HomePeek({
  home,
  order,
  back,
  children,
}: {
  home: Home;
  order: string[];
  back: string;
  children: (at: HomeOf) => ReactNode;
}) {
  const at = home.current;
  return (
    <CenterPeek
      noun={at && isProject(at) ? 'Project' : 'Client'}
      back={back}
      open={home.open}
      instant={home.instant}
      order={order}
      id={at?.id}
      full={home.full}
      onFull={home.toggleFull}
      onStep={(id) => home.show(id, true)}
      onPrimary={() => document.querySelector<HTMLButtonElement>('.ix-modal-foot .btn-primary')?.click()}
      onClose={home.close}
    >
      {at ? children(at) : null}
    </CenterPeek>
  );
}

/** Team, Settings and Internal: the views of the signed-in studio itself, not its clients. */
function ownPage(
  view: View,
  loaded: Ready,
  {
    people,
    onSaved,
    internal,
    query,
  }: { people: PeopleStore; onSaved: () => void; internal: Client | null; query: string },
) {
  if (view === 'internal')
    return <InternalBody internal={internal} query={query} owner={managesStudio(loaded.role)} />;
  if (view === 'people') return <StudioPeople store={people} me={loaded.me} role={loaded.role} />;
  if (view === 'settings')
    return <Settings me={loaded.me} role={loaded.role} brand={loaded.brand} studio onSaved={onSaved} />;
  return null;
}

/** A home's contents: a project's (direction 2) or a client's. */
function HomeBody({
  at,
  me,
  creates,
  newcomer,
  onChanged,
}: {
  at: HomeOf;
  me: Me | null;
  creates: boolean;
  newcomer: boolean;
  onChanged: () => void;
}) {
  if (isProject(at)) return <ProjectHome at={at} newcomer={newcomer} onChanged={onChanged} />;
  // Only the owner makes a project someone asked for, so only the owner sees the request.
  return <ClientHome client={at} me={me} requests={creates ? (at.requests ?? []) : []} />;
}

function Body({
  loaded,
  view,
  query,
  shown,
  internal,
  home,
  people,
  onSaved,
}: {
  loaded: Loaded;
  view: View;
  query: string;
  shown: Client[];
  internal: Client | null;
  home: Home;
  people: PeopleStore;
  onSaved: () => void;
}) {
  const [folds, setFolds] = useStoredState<Record<string, boolean>>('studio-folds', {});
  // The Guide needs nothing from the server: it shows at once, whatever the list is doing.
  if (view === 'guide') return <StudioGuide host={location.host} />;
  if (loaded.status === 'loading') return <Loading />;
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
  const own = ownPage(view, loaded, { people, onSaved, internal, query });
  if (own) return own;
  if (!loaded.clients.length)
    return (
      <section className="hub-empty">
        <h2>No clients yet</h2>
        <p>Claude adds the first. It shows here as soon as it is added.</p>
        {managesStudio(loaded.role) ? <NewClientPrompt /> : null}
      </section>
    );
  if (!shown.length) return <NoMatch query={query} />;
  // Only the owner makes a project someone asked for, so only the owner sees the requests; a search hides them.
  const asks = !query.trim() && managesStudio(loaded.role);
  return (
    <div className="ix-scope studio-clients">
      {shown.map((c) => (
        <ClientGroup
          key={c.slug}
          client={c}
          requests={asks ? (c.requests ?? []) : []}
          currentId={home.open ? home.current?.id : undefined}
          onProject={(slug, byKeyboard) => home.show(projectId(c.slug, slug), byKeyboard)}
          // A search shows why a client matched: its projects stay in view.
          folded={!query.trim() && Boolean(folds[c.slug])}
          current={home.open && home.current?.id === c.slug}
          // During a search nothing folds, so the fold is not offered.
          onFold={query.trim() ? undefined : () => setFolds({ ...folds, [c.slug]: !folds[c.slug] })}
          onPeek={(byKeyboard) => home.show(c.slug, byKeyboard)}
        />
      ))}
    </div>
  );
}

/**
 * The Internal view (internal.md, I10): the studio's own projects as tiles,
 * each opening its home, then the owner's requests and New project, as a
 * client's home has them. A search keeps the projects it matches.
 */
function InternalBody({
  internal,
  query,
  owner,
}: {
  internal: Client | null;
  query: string;
  owner: boolean;
}) {
  if (!internal || internal.waiting) return <InternalSetup waiting={Boolean(internal)} owner={owner} />;
  const q = query.trim().toLowerCase();
  const projects = q ? internal.projects.filter((p) => hit(q, p.name, p.slug)) : internal.projects;
  if (q && !projects.length) return <NoMatch query={query} />;
  return (
    <div className="studio-internal">
      <p className="studio-internal-lead">The studio’s own work. Only the studio’s people can open it.</p>
      <HomeProjects
        client={{ ...internal, projects }}
        requests={owner && !q ? (internal.requests ?? []) : []}
      />
    </div>
  );
}

/** Internal before its address is proven: the owner gets the prompt that sets it up, a member is told who does. */
function InternalSetup({ waiting, owner }: { waiting: boolean; owner: boolean }) {
  return (
    <section className="hub-empty">
      <h2>{waiting ? 'Internal is almost ready' : 'Internal is not set up yet'}</h2>
      <p>
        {waiting
          ? 'Its address is not proven yet.'
          : 'A place for the studio’s own projects, for no client. Only the studio’s people can open it.'}{' '}
        {owner
          ? waiting
            ? 'Claude can finish it.'
            : 'Claude can set it up.'
          : 'The studio’s owner sets it up.'}
      </p>
      {owner ? (
        <AgentPrompt
          prompt={internalPrompt(location.host, waiting)}
          kind="primary"
          label={waiting ? 'Copy a prompt to finish it' : 'Copy a prompt to set it up'}
        />
      ) : null}
    </section>
  );
}

/** Loads a section's people, saying whether the last load failed and whether one is under way. */
function usePeopleLoad(store: PeopleStore) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    await store.loadPeople().then(
      () => setFailed(false),
      () => setFailed(true),
    );
    setBusy(false);
  }, [store]);
  return { busy, failed, load };
}

type PeopleStore = ReturnType<typeof createReviewStore>;

/**
 * What a People panel holds: the People controls; a load that failed, in
 * place, with Try again; or, once the session ended, the hub's signed-out card.
 */
function PeopleBody({
  store,
  me,
  client,
  failed,
  busy,
  onRetry,
  manages,
  macs,
}: {
  store: PeopleStore;
  me: Me | null;
  client?: string;
  failed: boolean;
  busy: boolean;
  onRetry: () => void;
  manages?: boolean;
  macs?: Macs;
}) {
  const s = useReviewState(store);
  if (s.status === 'guest') return <Failed signedOut />;
  if (failed && s.people === null)
    return (
      <section className="hub-empty" role="alert">
        <h2>The people did not load</h2>
        <p>{s.error ?? 'Try again in a minute.'}</p>
        <Button kind="secondary" size="sm" label="Try again" busy={busy} onClick={onRetry} />
      </section>
    );
  return (
    <>
      {s.error ? (
        <div className="studio-people-error" role="alert">
          <p>{s.error}</p>
          <Button kind="tertiary" size="sm" label="Dismiss" onClick={store.clearError} />
        </div>
      ) : null}
      <People
        store={store}
        me={me}
        // Held until the Macs arrive too, so no row grows under the reader as they land; a failed load settles as none.
        people={macs?.devices === null ? null : s.people}
        access={s.access}
        mail={s.mail}
        only={client ? 'client' : 'studio'}
        menuClassName=""
        manages={manages}
        macs={macs}
      />
    </>
  );
}

/**
 * The studio's own people, who sign in here and see every client: a view of
 * their own, so the People controls show at once, loaded on arrival, with no
 * button to open them. Each row lists the person's Macs: the owner sees
 * everyone's, anyone else only their own. A member sees none of the owner's
 * controls, each of which would be refused (M13).
 */
function StudioPeople({ store, me, role }: { store: PeopleStore; me: Me | null; role: Role | null }) {
  const { busy, failed, load } = usePeopleLoad(store);
  const { devices, waiting, githubChanges, githubGiven, githubOrg } = useReviewState(store);
  const everyone = macsAsked(role);
  // What each person waits for on GitHub, and the prompt that gives it now: the owner's alone (M6).
  const owner = role === 'owner';
  useEffect(() => {
    void load();
    void store.loadDevices(everyone);
    if (owner) void store.loadWaiting();
  }, [load, store, everyone, owner]);
  const macs = useMemo<Macs>(
    () => ({
      // Held until the owner's GitHub waits arrive too, so no row grows under the reader.
      devices: owner && waiting === null ? null : devices,
      remove: store.removeDevice,
      waiting: owner ? (p: Me) => waiting?.[p.id] ?? 0 : undefined,
      githubPrompt: owner ? githubPrompt(location.host) : undefined,
      githubChanges: owner ? githubChanges : undefined,
      given: owner ? (p: Me) => githubGiven.includes(p.id) : undefined,
      org: owner ? githubOrg : undefined,
    }),
    [devices, waiting, githubChanges, githubGiven, githubOrg, store, owner],
  );
  return (
    <div className="studio-people is-page">
      <PeopleBody
        store={store}
        me={me}
        failed={failed}
        busy={busy}
        onRetry={() => {
          void load();
          void store.loadDevices();
          if (owner) void store.loadWaiting();
        }}
        manages={managesStudio(role)}
        macs={macs}
      />
    </div>
  );
}

/** A client's people, in its home: the People controls, loaded when the home opens. */
function ClientPeople({ client, me }: { client: string; me: Me | null }) {
  const store = useMemo(() => createReviewStore('', client), [client]);
  const { busy, failed, load } = usePeopleLoad(store);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="studio-people is-home">
      <PeopleBody store={store} me={me} client={client} failed={failed} busy={busy} onRetry={load} />
    </div>
  );
}

/** Two clients' shape while the list loads, a row and its project each, so nothing moves when it arrives. */
function Loading() {
  return (
    <ul className="hub-list" aria-busy="true" aria-label="Loading clients">
      <li className="hub-skeleton studio-skeleton-row" />
      <li className="hub-skeleton studio-skeleton-row" />
    </ul>
  );
}

/**
 * An Open: a form the browser posts to the studio's host, which answers with
 * the client's host to go to. Only the slugs go; the address comes from the server.
 * It opens in a new tab, every time, so the studio stays where it was.
 */
function Opener({
  client,
  project,
  prototype,
  className = 'studio-open',
  children,
}: {
  client: string;
  project?: string;
  prototype?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <form className={className} method="post" action={HANDOFF_START} target="_blank" rel="noopener">
      <input type="hidden" name="client" value={client} />
      {project ? <input type="hidden" name="project" value={project} /> : null}
      {project && prototype ? <input type="hidden" name="prototype" value={prototype} /> : null}
      {children}
    </form>
  );
}

/** Work on this (M8), the primary of a project with a repo: copies the prompt that gets the project onto this Mac, or back to it. */
function WorkOn({ client, project, name }: { client: string; project: string; name: string }) {
  return (
    <AgentPrompt
      prompt={workPrompt(location.host, client, project)}
      kind="primary"
      label="Work on this"
      copiedLabel="Copied"
      about={name}
      hint="Copies a prompt to paste into Claude Code"
      buttonClassName="studio-work"
    />
  );
}

/** How long a tile says Copied before it can be pressed again. */
const COPIED_MS = 1600;
const PROMPT_HINT = 'Copies a prompt to paste into a new Claude session';

/** A tile's two lines: the name, then one quiet detail and what a press does (the arrow, unless the tile says). */
function TileBody({ name, detail, action }: { name: string; detail: string; action?: ReactNode }) {
  return (
    <>
      <span className="hub-tile-name">{name}</span>
      <span className="hub-tile-foot">
        <span className="hub-meta">{detail}</span>
        {action ?? <Icon name="arrow-right" size={16} className="hub-tile-arrow" />}
      </span>
    </>
  );
}

/** The owner's answer to a project someone asked for: the whole tile copies the prompt that makes it, by the request's id. */
function AskedTile({ client, request }: { client: string; request: Request }) {
  const [copied, copy] = usePromptCopy(createProjectPrompt(location.host, client, request.id), COPIED_MS);
  if (copied === 'by hand')
    return (
      <li className="hub-tile-by-hand agent-prompt">
        <ByHand prompt={createProjectPrompt(location.host, client, request.id)} />
      </li>
    );
  return (
    <li>
      <button
        type="button"
        className="hub-card hub-tile is-button"
        title={PROMPT_HINT}
        aria-label={`Start ${request.name}, asked for by ${request.by}`}
        aria-description={PROMPT_HINT}
        onClick={copy}
      >
        <TileBody
          name={request.name}
          detail={`Asked by ${request.by}`}
          action={
            <span className="hub-tile-act" aria-live="polite">
              {copied === 'yes' ? 'Copied' : 'Start'}
              <Icon name={copied === 'yes' ? 'check' : 'arrow-right'} size={16} className="hub-tile-arrow" />
            </span>
          }
        />
      </button>
    </li>
  );
}

/** New project, the last tile, for a client the studio already has (M1, M5): the prompt that makes it, or asks the owner for it. */
function NewTile({ client }: { client: string }) {
  const [copied, copy] = usePromptCopy(newProjectPrompt(location.host, client), COPIED_MS);
  if (copied === 'by hand')
    return (
      <li className="hub-tile-by-hand agent-prompt">
        <ByHand prompt={newProjectPrompt(location.host, client)} />
      </li>
    );
  return (
    <li>
      <button
        type="button"
        className="hub-card hub-tile-new"
        title={PROMPT_HINT}
        aria-description={PROMPT_HINT}
        onClick={copy}
      >
        <Icon name={copied === 'yes' ? 'check' : 'plus'} size={20} />
        <span aria-live="polite">{copied === 'yes' ? 'Prompt copied' : 'New project'}</span>
      </button>
    </li>
  );
}

/** What a row's press does, said in the note's place under the pointer and on focus. */
const CUE = (
  <span className="ix-cue" aria-hidden="true">
    Open
    <Icon name="arrow-right" size={14} />
  </span>
);

/**
 * A client and its projects: each is one row with a home, which it opens
 * (../Peek.tsx). A row holds no other control: what can be done to a client
 * or a project is in its home.
 */
function ClientGroup({
  client,
  requests,
  folded,
  current,
  currentId,
  onFold,
  onPeek,
  onProject,
}: {
  client: Client;
  /** Projects someone asked for (M5), the owner's alone to see: each a still row, until the owner makes it from the client's home. */
  requests: Request[];
  folded: boolean;
  current: boolean;
  /** The home that is open, a project's among them. */
  currentId?: string;
  onFold?: () => void;
  onPeek: (byKeyboard: boolean) => void;
  onProject: (slug: string, byKeyboard: boolean) => void;
}) {
  return (
    <ul className="ix-rows studio-rows" aria-label={client.name}>
      <li className="ix-item ix-ms" data-current={current || undefined}>
        {client.projects.length && onFold ? (
          <button
            type="button"
            className="ix-fold"
            aria-expanded={!folded}
            aria-label={`${client.name} projects`}
            title={folded ? 'Show projects' : 'Hide projects'}
            onClick={onFold}
          >
            <Icon name="chevron-down" size={16} />
          </button>
        ) : null}
        <HomeLink id={rowId(client.slug)} href={homeHash(client.slug)} onPeek={onPeek}>
          <span className="ix-title">{client.name}</span>
          <ClientState client={client} />
          {CUE}
        </HomeLink>
      </li>
      {folded ? null : (
        <>
          {client.projects.map((p) => {
            const id = projectId(client.slug, p.slug);
            return (
              <li
                key={p.slug}
                className="ix-item studio-homed"
                data-child
                data-current={currentId === id || undefined}
              >
                <HomeLink
                  id={rowId(id)}
                  href={homeHash(id)}
                  className="ix-row ix-link"
                  onPeek={(byKeyboard) => onProject(p.slug, byKeyboard)}
                >
                  <span className="ix-lead">
                    <span className="ix-title">{p.name}</span>
                  </span>
                  <span className="ix-note">{noteOf(client, p)}</span>
                  {CUE}
                </HomeLink>
              </li>
            );
          })}
          {requests.map((r) => (
            <li key={r.id} className="ix-item" data-child>
              <div className="ix-row ix-link is-static">
                <span className="ix-lead">
                  <span className="ix-title">{r.name}</span>
                </span>
                <span className="ix-note">{r.by} asked for this</span>
              </div>
            </li>
          ))}
        </>
      )}
    </ul>
  );
}

/** Whether a project has anywhere to open: shared, on a client whose address is proven. */
const opens = (client: Client, project: ListedProject) => project.built && !client.waiting;

/**
 * What a project's row says at its end: who shared it and when (M10), or that
 * it is not shared yet. Nothing for a share from before shares were recorded.
 * `brief` leaves the name out, where the row is narrow.
 */
function noteOf(client: Client, project: ListedProject, brief = false): string {
  if (!opens(client, project)) return 'Not shared yet';
  if (!project.shared) return '';
  return brief ? `Shared ${agoText(project.shared.at, new Date())}` : sharedText(project.shared, new Date());
}

/** Where a client stands, in the list: its address, or that it still waits for one. */
function ClientState({ client }: { client: Client }) {
  return client.waiting ? (
    <span className="ix-status" data-status="ready">
      Waiting for its address
    </span>
  ) : (
    <span className="ix-note studio-host">{client.host}</span>
  );
}

/**
 * What Studio pastes into a new Claude session, in any folder, to start a
 * new client: its project, the client on the studio, the link and the first
 * share. It names the studio by this host, so Claude finds the studio's
 * folder by its apex; every answer is asked with the question tool.
 */
const newClientPrompt = (host: string) =>
  [
    `Set up a new client in my Design Hub studio at ${host}: a new project for them, the client added to the studio, the project linked to the client and shared.`,
    'Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y',
    'Ask me every question with the question tool, with choices wherever there are any, before you create anything.',
  ].join('\n\n');

/** The page's head action (headActionOf): the owner's, so a member sees none. */
const headAction = (view: View, loaded: Loaded, mail: MailState | null) => {
  if (view === 'guide' || view === 'settings' || view === 'internal') return undefined;
  const ready = loaded.status === 'ready';
  const action = headActionOf(view, {
    loading: loaded.status === 'loading',
    clients: ready ? loaded.clients.length : 0,
    mail,
    manages: ready ? managesStudio(loaded.role) : true,
  });
  if (action === 'mail') return <MailPrompt />;
  return action === 'newClient' ? <NewClientPrompt /> : undefined;
};

/** What Studio pastes to Claude to turn email sign-in on (the miles-deploy skill runs `design-hub studio email`). */
const MAIL_PROMPT =
  'Turn on email sign-in for my Design Hub studio, so people with an email can sign in with a code. Use the miles-deploy skill. Ask me first for the sender’s name and address, a file holding a full-access Resend API key, and an address for the test mail.';

/** Team's action while email sign-in is off: the prompt that turns it on, as New client hands over its own. */
function MailPrompt() {
  return (
    <AgentPrompt
      prompt={MAIL_PROMPT}
      kind="primary"
      label="Turn on email sign-in"
      hint="Copies a prompt to paste into a new Claude session"
    />
  );
}

function NewClientPrompt() {
  return (
    <AgentPrompt
      prompt={newClientPrompt(location.host)}
      kind="primary"
      icon="plus"
      label="New client"
      hint="Copies a prompt to paste into a new Claude session"
    />
  );
}

/** What Studio pastes to Claude to finish a client whose address is not proven yet (DNS record, then `client add` again). */
const finishClientPrompt = (client: Client) =>
  `Finish adding the client ${client.slug} to my Design Hub studio: its address, ${client.host}, is not proven yet. Use the miles-deploy skill, and tell me if a DNS record is mine to add.`;

/**
 * A client's home, over the list: its projects, its people and its address.
 * The list shows only the projects; the people are here. The one primary
 * opens the client's hub.
 */
function ClientHome({ client, me, requests }: { client: Client; me: Me | null; requests: Request[] }) {
  return (
    <>
      <div className="ix-modal-body">
        <article className="ix-read" aria-labelledby="ix-peek-title">
          <h2 id="ix-peek-title" className="ix-read-title">
            {client.name}
          </h2>
          {client.waiting ? (
            <>
              <p className="ix-read-summary">Its address is not proven yet. Claude can finish adding it.</p>
              <AgentPrompt prompt={finishClientPrompt(client)} />
            </>
          ) : null}
          <section className="ix-home-group" aria-labelledby="studio-home-projects">
            <h3 id="studio-home-projects">Projects</h3>
            <HomeProjects client={client} requests={requests} />
          </section>
          {/* A client still waiting for its address has no people op to run: its host is not proven yet. */}
          {client.waiting ? null : (
            <section className="ix-home-group" aria-labelledby="studio-home-people">
              <h3 id="studio-home-people">People</h3>
              <ClientPeople client={client.slug} me={me} />
            </section>
          )}
        </article>
        <dl className="ix-facts" aria-label="Details">
          <div>
            <dt>Address</dt>
            <dd className="studio-host">{client.host}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <span className="ix-status" data-status={client.waiting ? 'ready' : 'decided'}>
                {client.waiting ? 'Waiting for its address' : 'Open'}
              </span>
            </dd>
          </div>
        </dl>
      </div>
      <footer className="ix-modal-foot">
        {client.waiting ? (
          <p className="ix-foot-note">No hub until its address is proven</p>
        ) : (
          <Opener client={client.slug}>
            <button type="submit" className="btn btn-primary btn-sm ix-open">
              Open hub
              <span className="ix-kbd-on" aria-hidden="true">
                ↵
              </span>
            </button>
          </Opener>
        )}
      </footer>
    </>
  );
}

/** A client's projects, in its home: a tile each, then the owner's requests, then New project. */
function HomeProjects({ client, requests }: { client: Client; requests: Request[] }) {
  if (client.waiting && !client.projects.length && !requests.length)
    return <p className="studio-none">No projects yet.</p>;
  return (
    <ul className="hub-tile-grid">
      {client.projects.map((p) => (
        <li key={p.slug}>
          <a
            className="hub-card hub-tile"
            // On Internal the tiles are the list, so a home's close and J/K find them; a client's home has its rows for that.
            id={isInternal(client) ? rowId(projectId(client.slug, p.slug)) : undefined}
            href={homeHash(projectId(client.slug, p.slug))}
          >
            <TileBody name={p.name} detail={noteOf(client, p, true)} />
          </a>
        </li>
      ))}
      {requests.map((q) => (
        <AskedTile key={q.id} client={client.slug} request={q} />
      ))}
      {client.waiting ? null : <NewTile client={client.slug} />}
    </ul>
  );
}

/**
 * A project's home, over the list: what it takes to work on it, who shared
 * it and where it lives. Work on this is the primary of a project with a
 * repo; without one, Open is.
 */
function ProjectHome({
  at: { client, project },
  newcomer,
  onChanged,
}: {
  at: ProjectAt;
  newcomer: boolean;
  onChanged: () => void;
}) {
  const open = opens(client, project);
  const work = project.repo === true;
  return (
    <>
      <div className="ix-modal-body">
        <article className="ix-read" aria-labelledby="ix-peek-title">
          <ProjectName client={client.slug} project={project} onChanged={onChanged} />
          {open ? null : <NotShared client={client} />}
          {work ? newcomer ? <FirstVisit /> : null : <NoRepo />}
          <Prototypes
            key={`${client.slug}/${project.slug}`}
            client={client.slug}
            project={project.slug}
            shared={open}
          />
        </article>
        <dl className="ix-facts" aria-label="Details">
          <WhoFact client={client} />
          {open && project.shared ? (
            <div>
              <dt>Shared by</dt>
              <dd>
                {project.shared.by}, {agoText(project.shared.at, new Date())}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>Address</dt>
            <dd className="studio-host">
              <SlashBreaks text={`${client.host}/${project.slug}/`} />
            </dd>
          </div>
        </dl>
      </div>
      <footer className="ix-modal-foot">
        {open ? (
          <Opener client={client.slug} project={project.slug}>
            <OpenButton primary={!work} />
          </Opener>
        ) : work ? null : (
          <p className="ix-foot-note">Nothing to open until it is shared</p>
        )}
        {work ? <WorkOn client={client.slug} project={project.slug} name={project.name} /> : null}
      </footer>
    </>
  );
}

/** An address that wraps only after a slash, never inside a name: an internal project's runs long. */
function SlashBreaks({ text }: { text: string }) {
  const parts = text.split('/');
  return parts.map((part, i) => (
    <Fragment key={parts.slice(0, i + 1).join('/')}>
      {part}
      {i < parts.length - 1 ? (
        <>
          /<wbr />
        </>
      ) : null}
    </Fragment>
  ));
}

/** A project not shared yet, in its home: a client's cannot be opened by the client; an internal one by nobody. */
function NotShared({ client }: { client: Client }) {
  return (
    <p className="ix-read-summary">
      {isInternal(client) ? 'Not shared yet.' : 'Not shared yet, so the client cannot open it.'}
    </p>
  );
}

/** Whom a project is for, in its home's details: its client, or, for an internal one, the studio's people. */
function WhoFact({ client }: { client: Client }) {
  const internal = isInternal(client);
  return (
    <div>
      <dt>{internal ? 'Open to' : 'Client'}</dt>
      <dd>{internal ? 'The studio’s people' : client.name}</dd>
    </div>
  );
}

type Renaming = { client: string; project: ListedProject; onChanged: () => void };

/**
 * Renaming a project where its name stands: the name as last saved here,
 * whether its field is open, and the save. A name left empty or as it was
 * closes the field; a refusal keeps it open and says why.
 */
function useRename({ client, project, onChanged }: Renaming) {
  // The name as last saved here, until the list read again carries it.
  const [saved, setSaved] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = saved ?? project.name;
  const close = () => {
    setEditing(false);
    setError('');
  };
  const save = async (typed: string) => {
    const next = typed.trim();
    if (busy) return;
    if (!next || next === name) return close();
    setBusy(true);
    try {
      const done = await call<{ project: { name: string } }>('project.rename', {
        client,
        project: project.slug,
        name: next,
      });
      setSaved(done.project.name);
      onChanged();
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The name was not saved. Try again.');
    }
    setBusy(false);
  };
  return { name, editing, busy, error, open: () => setEditing(true), close, save, clear: () => setError('') };
}

/**
 * A project's name, the home's title, renamed in place: a press on it turns
 * it into a field of the same type on the same spot. Enter, or leaving the
 * field, keeps the name; Escape leaves it as it was. The studio changes the
 * name alone; the address under it stays.
 */
function ProjectName(props: Renaming) {
  const r = useRename(props);
  const field = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  const was = useRef(false);
  // Escape leaves the name as it was, whatever the field's last blur carries.
  const left = useRef(false);
  // Focus follows the field: into it when it opens, selected to type over; back to the name when it closes.
  useEffect(() => {
    if (r.editing) {
      left.current = false;
      field.current?.focus();
      field.current?.select();
    } else if (was.current) title.current?.focus();
    was.current = r.editing;
  }, [r.editing]);
  // A refusal puts the caret back in the field it is about.
  useEffect(() => {
    if (r.error) field.current?.focus();
  }, [r.error]);
  if (!r.editing)
    return (
      <h2 id="ix-peek-title" className="ix-read-title studio-name">
        <button ref={title} type="button" title="Rename" aria-label={`${r.name}, rename`} onClick={r.open}>
          {r.name}
          <Icon name="edit-02" size={16} />
        </button>
      </h2>
    );
  return (
    <form
      className="ix-read-title studio-name"
      onSubmit={(e) => {
        e.preventDefault();
        void r.save(field.current?.value ?? '');
      }}
      onKeyDown={(e) => {
        // Escape leaves the field, not the project's home; a save under way finishes first.
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (r.busy) return;
        left.current = true;
        r.close();
      }}
    >
      <h2 id="ix-peek-title" className="sr-only">
        {r.name}
      </h2>
      <input
        ref={field}
        name="name"
        aria-label="Project name"
        aria-describedby={r.error ? errorId : undefined}
        aria-invalid={r.error ? true : undefined}
        aria-busy={r.busy || undefined}
        readOnly={r.busy}
        defaultValue={r.name}
        maxLength={LIMITS.name}
        enterKeyHint="done"
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore=""
        onChange={() => r.error && r.clear()}
        // Leaving the field keeps what was typed, as Enter does; after a refusal it stays open.
        onBlur={(e) => {
          if (!r.error && !left.current) void r.save(e.currentTarget.value);
        }}
      />
      {r.error ? (
        <p id={errorId} className="studio-name-error" role="alert">
          {r.error}
        </p>
      ) : null}
    </form>
  );
}

/** A project's prototypes as its live build lists them: loading, none listed (a build from before lists), or the list. */
type Listing = { status: 'loading' } | { status: 'ready'; prototypes: Listed[] | null } | { status: 'error' };

/**
 * The prototypes in a shared project's live build, each opening on the client's
 * site, as Open does. A build shared before builds listed them says to share
 * again; a failed read says nothing, the rest of the home still works.
 */
function Prototypes({ client, project, shared }: { client: string; project: string; shared: boolean }) {
  const [listing, setListing] = useState<Listing>({ status: 'loading' });
  useEffect(() => {
    let current = true;
    setListing({ status: 'loading' });
    // Not shared, nothing to list: the home already says so.
    if (!shared) return;
    call<{ prototypes?: Listed[] | null }>('project.prototypes', undefined, { client, project }).then(
      ({ prototypes = null }) => current && setListing({ status: 'ready', prototypes }),
      () => current && setListing({ status: 'error' }),
    );
    return () => {
      current = false;
    };
  }, [client, project, shared]);
  if (!shared || listing.status !== 'ready') return null;
  const { prototypes } = listing;
  if (prototypes?.length) return <PrototypeTable client={client} project={project} list={prototypes} />;
  return (
    <section className="ix-protos" aria-labelledby="ix-protos-title">
      <ProtosHead />
      <p className="ix-protos-note">
        {prototypes === null
          ? 'Share it again to list its prototypes here.'
          : 'This share has no prototypes.'}
      </p>
    </section>
  );
}

type ProtoFilters = Filters<'feature' | 'status'>;
const NO_PROTO_FILTERS: ProtoFilters = { feature: [], status: [] };
/** Rows a long list shows before View more: a list two longer than this shows whole. */
const FIRST_ROWS = 6;
const milestoneOf = (feature: string) => (feature ? featureTitle(feature) : 'No milestone');

/** What a project's prototypes can be narrowed by: their milestones and statuses, each offered only when there are two or more. */
function protoFacets(list: Listed[]): Facet<keyof ProtoFilters>[] {
  const features = [...new Set(list.map((p) => p.feature))];
  const statuses = [...new Set(list.map((p) => p.status).filter(Boolean))];
  const facets: Facet<keyof ProtoFilters>[] = [
    { key: 'feature', label: 'Milestone', values: features.map((f) => [f, milestoneOf(f)]) },
    { key: 'status', label: 'Status', values: statuses.map((s) => [s, statusLabel(s, true)]) },
  ];
  return facets.filter((f) => f.values.length > 1);
}

/**
 * The index's list, for one project: a row a prototype, its title and summary, its milestone (when it has
 * more than one) and its status, with Filter and its chips over it. A long list shows its first rows and
 * View more; what View more adds fades in under them.
 */
function PrototypeTable({ client, project, list }: { client: string; project: string; list: Listed[] }) {
  const [filters, setFilters] = useState<ProtoFilters>(NO_PROTO_FILTERS);
  const [more, setMore] = useState(false);
  const facets = protoFacets(list);
  const filter = useFilterMenu(facets, filters, setFilters);
  const matched = list.filter((p) => matches(filters, (k) => p[k]));
  const folds = matched.length > FIRST_ROWS + 2;
  const milestones = new Set(list.map((p) => p.feature)).size > 1;
  return (
    <section className="ix-protos" aria-labelledby="ix-protos-title">
      <ProtosHead
        count={filtering(filters) ? `${matched.length} of ${list.length}` : list.length}
        filter={facets.length ? filter : null}
      />
      <Chips
        facets={facets}
        filters={filters}
        onFilters={setFilters}
        onClear={() => setFilters(NO_PROTO_FILTERS)}
      />
      {filter.menu}
      {matched.length ? (
        <ul className="ix-protos-rows" data-milestones={milestones || undefined}>
          {(folds && !more ? matched.slice(0, FIRST_ROWS) : matched).map((p, i) => (
            <PrototypeRow key={p.slug} at={{ client, project }} p={p} i={i} milestone={milestones} />
          ))}
        </ul>
      ) : (
        <p className="ix-protos-note">No prototypes match these filters.</p>
      )}
      {folds ? <ViewMore more={more} hidden={matched.length - FIRST_ROWS} onMore={setMore} /> : null}
    </section>
  );
}

/** Under a long list: View more, and once it is open, Show fewer. The chevron turns with it. */
function ViewMore({
  more,
  hidden,
  onMore,
}: {
  more: boolean;
  hidden: number;
  onMore: (more: boolean) => void;
}) {
  return (
    <Button
      kind="tertiary"
      size="sm"
      className="ix-protos-more"
      label={more ? 'Show fewer' : `View ${hidden} more`}
      trailing={<Icon name="chevron-down" size={16} />}
      data-more={more || undefined}
      onClick={() => onMore(!more)}
    />
  );
}

/** The list's head: its name, how many it holds, and Filter when there is something to narrow by. */
function ProtosHead({
  count,
  filter,
}: {
  count?: ReactNode;
  filter?: ReturnType<typeof useFilterMenu> | null;
}) {
  return (
    <div className="ix-protos-head">
      <h3 id="ix-protos-title" className="ix-protos-title">
        Prototypes
        {count == null ? null : <span className="ix-protos-count">{count}</span>}
      </h3>
      {filter ? (
        <Button
          kind="tertiary"
          size="sm"
          icon="filter-lines"
          iconSize={16}
          label="Filter"
          aria-label="Filter"
          {...filter.triggerProps}
        />
      ) : null}
    </div>
  );
}

/** One prototype, opening on the client's site. A row View more added carries its place after the first ones, for its fade. */
function PrototypeRow({
  at: { client, project },
  p,
  i,
  milestone,
}: {
  at: { client: string; project: string };
  p: Listed;
  i: number;
  milestone: boolean;
}) {
  return (
    <li
      data-more={i >= FIRST_ROWS || undefined}
      style={{ '--i': Math.max(0, i - FIRST_ROWS) } as CSSProperties}
    >
      <Opener client={client} project={project} prototype={p.slug} className="ix-proto">
        <button type="submit" className="ix-proto-row" title={p.summary || undefined}>
          <span className="ix-proto-lead">
            <span className="ix-proto-title">{p.title}</span>
            {p.summary ? <span className="ix-proto-summary">{p.summary}</span> : null}
          </span>
          {milestone ? <span className="ix-proto-milestone">{milestoneOf(p.feature)}</span> : null}
          <span className="ix-status" data-status={p.status}>
            {statusLabel(p.status, true)}
          </span>
          <Icon name="arrow-up-right" size={16} className="ix-proto-cue" />
        </button>
      </Opener>
    </li>
  );
}

/**
 * A project with no repo on record (shared before it was linked): Work on this
 * needs one, so the home says why the button is missing and how to add it.
 */
function NoRepo() {
  return (
    <p className="ix-read-summary">
      No GitHub repo is linked yet, so Work on this is off. To add it, open the project's folder in Claude
      Code and say “Link this project to the studio.”
    </p>
  );
}

/** A member with no Mac yet, in a project's home: what Work on this does and what it needs (M8). */
function FirstVisit() {
  return (
    <p className="ix-read-summary">
      Work on this copies a prompt. Paste it into Claude Code.{' '}
      <a href={CLAUDE_CODE} target="_blank" rel="noopener">
        Get Claude Code
        <Icon name="arrow-up-right" size={14} />
      </a>
    </p>
  );
}

/** Open, in a project's home: its primary, with Return, unless Work on this is. */
function OpenButton({ primary }: { primary: boolean }) {
  return primary ? (
    <button type="submit" className="btn btn-primary btn-sm ix-open">
      Open
      <span className="ix-kbd-on" aria-hidden="true">
        ↵
      </span>
    </button>
  ) : (
    <button type="submit" className="btn btn-secondary btn-sm">
      Open
    </button>
  );
}

/** A failure in plain words: a reload brings the sign-in page back, or tries the list again. */
function Failed({ signedOut }: { signedOut: boolean }) {
  return (
    <section className="hub-empty" role="alert">
      <h2>{signedOut ? 'You are signed out' : 'The clients did not load'}</h2>
      <p>{signedOut ? 'Reload the page to see how to sign in again.' : 'Try again in a minute.'}</p>
      <Button
        kind="secondary"
        size="sm"
        label={signedOut ? 'Reload' : 'Try again'}
        onClick={() => location.reload()}
      />
    </section>
  );
}
