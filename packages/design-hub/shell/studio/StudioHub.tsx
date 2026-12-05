import { useHashRoute, useStoredState } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { HANDOFF_START } from '../../core/prototype';
import type { Role } from '../../core/review/model';
import { AgentPrompt } from '../AgentPrompt';
import { CenterPeek, HomeLink, useHome } from '../Peek';
import { createReviewStore, type MailState, type Me, useReviewState } from '../review/client';
import { type Macs, People } from '../review/People';
import { headActionOf, macsAsked, managesStudio } from '../review/view';
import { Sidebar } from '../Sidebar';
import '../index.css';
import { type HubLoaded, HubPage, hit, NoMatch, useHubData } from './page';

/** What the studio hub shows of a project and a client: the server sends no more. */
type ListedProject = { slug: string; name: string; built: boolean };
type ListedClient = { slug: string; name: string; host: string; waiting: boolean; projects: ListedProject[] };
/** A client as the list holds it: its slug is its id, which is what its home's address names. */
type Client = ListedClient & { id: string };

type Loaded = HubLoaded<{ clients: ListedClient[] }>;

/** The studio hub's two views: its clients, and its own people on a page of their own. */
const VIEWS = {
  clients: {
    href: '#/',
    title: 'Clients',
    icon: 'briefcase-01',
  },
  people: {
    href: '#/people',
    title: 'Studio people',
    icon: 'users-01',
  },
} as const;
type View = keyof typeof VIEWS;
/** A client's home, over Clients: `#/c/<client>`. */
const HOME = '#/c/';
const homeHash = (slug: string) => `${HOME}${slug}`;
const rowId = (slug: string) => `client-${slug}`;
const HOME_AT = { row: rowId, href: homeHash, closed: VIEWS.clients.href };

/** A client as the search leaves it: whole when its name, slug or address matches, else only its matching projects. */
function shownOf(client: Client, q: string): Client | null {
  if (!q || hit(q, client.name, client.slug, client.host)) return client;
  const projects = client.projects.filter((p) => hit(q, p.name, p.slug));
  return projects.length ? { ...client, projects } : null;
}

/** What the hash names: `#/people` is Studio people, `#/c/<client>` that client's home over Clients, anything else Clients. The tab's title follows it. */
function useRoute(): { view: View; home: string | null } {
  const { path } = useHashRoute();
  const view: View = path === VIEWS.people.href ? 'people' : 'clients';
  useEffect(() => {
    document.title = VIEWS[view].title;
  }, [view]);
  return { view, home: path.startsWith(HOME) ? path.slice(HOME.length) : null };
}

export function StudioHub() {
  const loaded = useHubData<{ clients: ListedClient[] }>('clients');
  const route = useRoute();
  const { view } = route;
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const clients = useMemo(
    () => (loaded.status === 'ready' ? loaded.clients : []).map((c) => ({ ...c, id: c.slug })),
    [loaded],
  );
  const shown = clients.map((c) => shownOf(c, q)).filter((c) => c !== null);
  const home = useHome(route.home, clients, HOME_AT);
  // The studio's people, held here so the page's head knows how sign-in mail stands.
  const people = useMemo(() => createReviewStore(''), []);
  const { mail } = useReviewState(people);
  // Search finds clients and projects: typing on Studio people goes to Clients, where the matches are.
  const onType = () => {
    if (view !== 'clients') location.hash = VIEWS.clients.href;
  };
  const sidebar = (
    <Sidebar
      label="Search clients and projects"
      search={loaded.status === 'ready' ? { query, setQuery, onType } : undefined}
      who={loaded.status === 'ready' ? loaded.me : null}
      views={(Object.keys(VIEWS) as View[]).map((v) => ({
        key: v,
        label: VIEWS[v].title,
        href: VIEWS[v].href,
        icon: VIEWS[v].icon,
        current: v === view,
        empty: Boolean(q) && (v === 'people' || !shown.length),
        jumps:
          v === 'clients'
            ? clients.map((c) => ({ key: c.slug, label: c.name, hits: Boolean(shownOf(c, q)) }))
            : undefined,
      }))}
      jumpsLabel="Open a client"
      onJump={(slug) => home.show(slug, true)}
    />
  );
  const me = loaded.status === 'ready' ? loaded.me : null;
  return (
    <>
      <div inert={home.open || undefined}>
        <HubPage sidebar={sidebar} title={VIEWS[view].title} action={headAction(view, loaded, mail)}>
          <Body loaded={loaded} view={view} query={query} shown={shown} home={home} people={people} />
        </HubPage>
      </div>
      <CenterPeek
        noun="Client"
        open={home.open}
        instant={home.instant}
        order={shown.map((c) => c.id)}
        id={home.current?.id}
        full={home.full}
        onFull={home.toggleFull}
        onStep={(id) => home.show(id, true)}
        onPrimary={() => document.querySelector<HTMLFormElement>('.ix-modal-foot form')?.requestSubmit()}
        onClose={home.close}
      >
        {home.current ? <ClientHome key={home.current.id} client={home.current} me={me} /> : null}
      </CenterPeek>
    </>
  );
}

type Home = ReturnType<typeof useHome<Client>>;

function Body({
  loaded,
  view,
  query,
  shown,
  home,
  people,
}: {
  loaded: Loaded;
  view: View;
  query: string;
  shown: Client[];
  home: Home;
  people: PeopleStore;
}) {
  const [folds, setFolds] = useStoredState<Record<string, boolean>>('studio-folds', {});
  if (loaded.status === 'loading') return <Loading />;
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
  if (view === 'people') return <StudioPeople store={people} me={loaded.me} role={loaded.role} />;
  if (!loaded.clients.length)
    return (
      <section className="hub-empty">
        <h2>No clients yet</h2>
        <p>Claude adds the first. It shows here as soon as it is added.</p>
        {managesStudio(loaded.role) ? <NewClientPrompt /> : null}
      </section>
    );
  if (!shown.length) return <NoMatch query={query} />;
  return (
    <div className="ix-scope studio-clients">
      {shown.map((c) => (
        <ClientGroup
          key={c.slug}
          client={c}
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
  const { devices } = useReviewState(store);
  const everyone = macsAsked(role);
  useEffect(() => {
    void load();
    void store.loadDevices(everyone);
  }, [load, store, everyone]);
  const macs = useMemo<Macs>(() => ({ devices, remove: store.removeDevice }), [devices, store]);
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
function Opener({ client, project, children }: { client: string; project?: string; children: ReactNode }) {
  return (
    <form className="studio-open" method="post" action={HANDOFF_START} target="_blank" rel="noopener">
      <input type="hidden" name="client" value={client} />
      {project ? <input type="hidden" name="project" value={project} /> : null}
      {children}
    </form>
  );
}

/** A client is the one row with a home: it opens it. The rows under it are its projects, and each opens that project. */
function ClientGroup({
  client,
  folded,
  current,
  onFold,
  onPeek,
}: {
  client: Client;
  folded: boolean;
  current: boolean;
  onFold?: () => void;
  onPeek: (byKeyboard: boolean) => void;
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
          <span className="ix-cue" aria-hidden="true">
            Open
            <Icon name="arrow-right" size={14} />
          </span>
        </HomeLink>
      </li>
      {folded
        ? null
        : client.projects.map((p) => (
            <li key={p.slug} className="ix-item" data-child>
              <ProjectRow client={client} project={p} className="ix-row ix-link">
                <span className="ix-lead">
                  <span className="ix-title">{p.name}</span>
                </span>
              </ProjectRow>
            </li>
          ))}
    </ul>
  );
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
 * One project, as a row that opens it: on the list and in the client's home.
 * A project not shared yet, or a client still waiting for its address, has
 * nowhere to open, so its row says so and is no control.
 */
function ProjectRow({
  client,
  project,
  className,
  children,
}: {
  client: Client;
  project: ListedProject;
  className: string;
  children: ReactNode;
}) {
  if (!project.built || client.waiting)
    return (
      <div className={`${className} is-static`}>
        {children}
        <span className="ix-note">Not shared yet</span>
      </div>
    );
  return (
    <Opener client={client.slug} project={project.slug}>
      <button type="submit" className={className} aria-label={`Open ${project.name}`}>
        {children}
        <span className="ix-note studio-slug">/{project.slug}/</span>
      </button>
    </Opener>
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

/** Studio people's action while email sign-in is off: the prompt that turns it on, as New client hands over its own. */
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
function ClientHome({ client, me }: { client: Client; me: Me | null }) {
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
            <HomeProjects client={client} />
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

function HomeProjects({ client }: { client: Client }) {
  if (!client.projects.length) return <p className="studio-none">No projects yet.</p>;
  return (
    <ul>
      {client.projects.map((p) => (
        <li key={p.slug} className="ix-home-row">
          <ProjectRow client={client} project={p} className="ix-home-link">
            <span className="ix-home-title">{p.name}</span>
          </ProjectRow>
        </li>
      ))}
    </ul>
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
