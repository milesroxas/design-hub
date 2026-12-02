import { useHashRoute } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { Badge, Button } from '@kit/ui';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { HANDOFF_START } from '../../core/prototype';
import { createReviewStore, type Me, useReviewState } from '../review/client';
import { People } from '../review/People';
import { Sidebar, useJump } from '../Sidebar';
import { type HubLoaded, HubPage, hit, NoMatch, useHubData } from './page';

/** What the studio hub shows of a project and a client: the server sends no more. */
type ListedProject = { slug: string; name: string; built: boolean };
type ListedClient = { slug: string; name: string; host: string; waiting: boolean; projects: ListedProject[] };

type Loaded = HubLoaded<{ clients: ListedClient[] }>;

/** The studio hub's two views: its clients, and its own people on a page of their own. */
const VIEWS = {
  clients: {
    href: '#/',
    title: 'Clients',
    icon: 'briefcase-01',
    voice: 'Every client of the studio. Open one to work in its hub, signed in as you.',
  },
  people: {
    href: '#/people',
    title: 'Studio people',
    icon: 'users-01',
    voice: 'The studio’s own people. They sign in here and see every client.',
  },
} as const;
type View = keyof typeof VIEWS;

/** A client as the search leaves it: whole when its name, slug or address matches, else only its matching projects. */
function shownOf(client: ListedClient, q: string): ListedClient | null {
  if (!q || hit(q, client.name, client.slug, client.host)) return client;
  const projects = client.projects.filter((p) => hit(q, p.name, p.slug));
  return projects.length ? { ...client, projects } : null;
}

/** The view the hash names: `#/people` is Studio people, anything else Clients. The tab's title follows it. */
function useView(): View {
  const { path } = useHashRoute();
  const view: View = path === VIEWS.people.href ? 'people' : 'clients';
  useEffect(() => {
    document.title = VIEWS[view].title;
  }, [view]);
  return view;
}

export function StudioHub() {
  const loaded = useHubData<{ clients: ListedClient[] }>('clients');
  const view = useView();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const jump = useJump(view === 'clients', VIEWS.clients.href);
  const clients = loaded.status === 'ready' ? loaded.clients : [];
  // Search finds clients and projects: typing on Studio people goes to Clients, where the matches are.
  const onType = () => {
    if (view !== 'clients') location.hash = VIEWS.clients.href;
  };
  const sidebar = (
    <Sidebar
      label="Search clients and projects"
      search={loaded.status === 'ready' ? { query, setQuery, onType } : undefined}
      views={(Object.keys(VIEWS) as View[]).map((v) => ({
        key: v,
        label: VIEWS[v].title,
        href: VIEWS[v].href,
        icon: VIEWS[v].icon,
        current: v === view,
        empty: Boolean(q) && (v === 'people' || !clients.some((c) => shownOf(c, q))),
        jumps:
          v === 'clients'
            ? clients.map((c) => ({ key: c.slug, label: c.name, hits: Boolean(shownOf(c, q)) }))
            : undefined,
      }))}
      jumpsLabel="Jump to a client"
      onJump={(slug) => jump(`client-${slug}`)}
    />
  );
  return (
    <HubPage
      sidebar={sidebar}
      title={VIEWS[view].title}
      voice={VIEWS[view].voice}
      me={loaded.status === 'ready' ? loaded.me : null}
    >
      <Body loaded={loaded} view={view} query={query} q={q} />
    </HubPage>
  );
}

function Body({ loaded, view, query, q }: { loaded: Loaded; view: View; query: string; q: string }) {
  if (loaded.status === 'loading') return <Loading />;
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
  if (view === 'people') return <StudioPeople me={loaded.me} />;
  if (!loaded.clients.length)
    return (
      <section className="hub-empty">
        <h2>No clients yet</h2>
        <p>
          Add the first from the studio folder with <code>design-hub client add</code>. It shows here as soon
          as it is added.
        </p>
      </section>
    );
  const shown = loaded.clients.map((c) => shownOf(c, q)).filter((c) => c !== null);
  if (!shown.length) return <NoMatch query={query} />;
  return (
    <div className="studio-clients">
      {shown.map((c) => (
        <ClientSection key={c.slug} client={c} me={loaded.me} />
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

/**
 * A section's People: its button, and the panel it opens below the section's
 * rows with the review panel's People controls, for one client's people or
 * the studio's own. The people load first, the button busy, so the panel
 * opens once, filled; focus moves into it, and back to the button when it
 * closes, so Tab never has to pass the section's projects to reach it.
 */
function usePeopleSection(me: Me | null, client?: string): { toggle: ReactNode; panel: ReactNode } {
  const store = useMemo(() => createReviewStore('', client), [client]);
  const [open, setOpen] = useState(false);
  const { busy, failed, load } = usePeopleLoad(store);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, [open]);
  const onToggle = () => {
    if (!open) return void load().then(() => setOpen(true));
    setOpen(false);
    button.current?.focus();
  };
  const toggle = (
    <Button
      ref={button}
      kind="tertiary"
      size="sm"
      icon="users-01"
      iconSize={16}
      label="People"
      busy={busy && !open}
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      onClick={onToggle}
    />
  );
  const body = (
    <PeopleBody store={store} me={me} client={client} failed={failed} busy={busy} onRetry={load} />
  );
  return {
    toggle,
    panel: open ? (
      <div id={id} ref={panel} className="studio-people">
        {body}
      </div>
    ) : null,
  };
}

type PeopleStore = ReturnType<typeof createReviewStore>;

/**
 * What a section's panel holds: the People controls; a load that failed, in
 * place, with Try again; or, once the session ended, the hub's signed-out card.
 */
function PeopleBody({
  store,
  me,
  client,
  failed,
  busy,
  onRetry,
}: {
  store: PeopleStore;
  me: Me | null;
  client?: string;
  failed: boolean;
  busy: boolean;
  onRetry: () => void;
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
        people={s.people}
        access={s.access}
        mail={s.mail}
        only={client ? 'client' : 'studio'}
        menuClassName=""
      />
    </>
  );
}

/**
 * The studio's own people, who sign in here and see every client: a view of
 * their own, so the People controls show at once, loaded on arrival, with no
 * button to open them.
 */
function StudioPeople({ me }: { me: Me | null }) {
  const store = useMemo(() => createReviewStore(''), []);
  const { busy, failed, load } = usePeopleLoad(store);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="studio-people is-page">
      <PeopleBody store={store} me={me} failed={failed} busy={busy} onRetry={load} />
    </div>
  );
}

/** One client section's shape while the list loads, its head and two rows, so nothing moves when it arrives. */
function Loading() {
  return (
    <section className="studio-clients" aria-busy="true" aria-label="Loading clients">
      <div className="studio-client">
        <div className="studio-client-head">
          <span className="studio-skeleton-name" />
          <span className="studio-skeleton-open" />
        </div>
        <ul className="hub-list">
          <li className="hub-skeleton studio-skeleton-row" />
          <li className="hub-skeleton studio-skeleton-row" />
        </ul>
      </div>
    </section>
  );
}

/**
 * An Open: a form the browser posts to the studio's host, which answers with
 * the client's host to go to. Only the slugs go; the address comes from the server.
 */
function Opener({ client, project, children }: { client: string; project?: string; children: ReactNode }) {
  return (
    <form className="studio-open" method="post" action={HANDOFF_START}>
      <input type="hidden" name="client" value={client} />
      {project ? <input type="hidden" name="project" value={project} /> : null}
      {children}
    </form>
  );
}

function ClientSection({ client, me }: { client: ListedClient; me: Me | null }) {
  const titleId = `client-${client.slug}`;
  const people = usePeopleSection(me, client.slug);
  return (
    <section className="studio-client" aria-labelledby={titleId}>
      <div className="studio-client-head">
        <div className="studio-client-name">
          <h2 id={titleId} tabIndex={-1}>
            {client.name}
          </h2>
          <p className="studio-host">{client.host}</p>
        </div>
        {/* A client still waiting for its address has no people op to run: its host is not proven yet. */}
        {client.waiting ? (
          <Badge tone="warning" dot>
            Waiting for its address
          </Badge>
        ) : (
          <div className="studio-actions">
            {people.toggle}
            <Opener client={client.slug}>
              <Button kind="secondary" size="sm" type="submit" label="Open hub" />
            </Opener>
          </div>
        )}
      </div>
      <Projects client={client} />
      {client.waiting ? null : people.panel}
    </section>
  );
}

function Projects({ client }: { client: ListedClient }) {
  if (!client.projects.length)
    return (
      <p className="studio-none">
        {client.waiting ? 'Run client add again to finish it.' : 'No projects yet.'}
      </p>
    );
  return (
    <ul className="hub-list">
      {client.projects.map((p) => (
        <li key={p.slug}>
          <ProjectRow client={client} project={p} />
        </li>
      ))}
    </ul>
  );
}

function ProjectRow({ client, project }: { client: ListedClient; project: ListedProject }) {
  const label = (
    <span className="studio-project">
      <span className="hub-name">{project.name}</span>
      <span className="studio-slug">/{project.slug}/</span>
    </span>
  );
  if (!project.built || client.waiting)
    return (
      <div className="hub-row is-static">
        {label}
        <span className="studio-none">Not shared yet</span>
      </div>
    );
  return (
    <Opener client={client.slug} project={project.slug}>
      <button type="submit" className="hub-row" aria-label={`Open ${project.name}`}>
        {label}
        <Icon name="arrow-right" size={16} className="hub-arrow" />
      </button>
    </Opener>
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
