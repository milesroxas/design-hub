import { Icon } from '@kit/Icon';
import { Badge, Button } from '@kit/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { HANDOFF_START } from '../../core/prototype';
import { call, type Me } from '../review/client';

/** What the studio hub shows of a project and a client: the server sends no more. */
type ListedProject = { slug: string; name: string; built: boolean };
type ListedClient = { slug: string; name: string; host: string; waiting: boolean; projects: ListedProject[] };

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; signedOut: boolean }
  | { status: 'ready'; me: Me | null; clients: ListedClient[] };

/** Who is signed in and every client of the studio. */
function useClients(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  useEffect(() => {
    let current = true;
    Promise.all([call<{ person: Me | null }>('me'), call<{ clients: ListedClient[] }>('clients')]).then(
      ([{ person }, { clients }]) => current && setLoaded({ status: 'ready', me: person, clients }),
      // By status, not body: the review API's 401 is JSON, the gate's in front of it is text.
      (error: { status?: number }) =>
        current && setLoaded({ status: 'error', signedOut: error.status === 401 }),
    );
    return () => {
      current = false;
    };
  }, []);
  return loaded;
}

export function StudioHub() {
  const loaded = useClients();
  return (
    <main className="hub">
      <header className="hub-head">
        <h1>Clients</h1>
        <p className="hub-voice">
          Every client of the studio. Open one to work in its hub, signed in as you.
        </p>
      </header>
      <Body loaded={loaded} />
      {loaded.status === 'ready' && loaded.me ? (
        <footer className="hub-foot">
          Signed in as {loaded.me.name}, {loaded.me.team}
        </footer>
      ) : null}
    </main>
  );
}

function Body({ loaded }: { loaded: Loaded }) {
  if (loaded.status === 'loading') return <Loading />;
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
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
  return (
    <div className="studio-clients">
      {loaded.clients.map((c) => (
        <ClientSection key={c.slug} client={c} />
      ))}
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

function ClientSection({ client }: { client: ListedClient }) {
  const titleId = `client-${client.slug}`;
  return (
    <section className="studio-client" aria-labelledby={titleId}>
      <div className="studio-client-head">
        <div className="studio-client-name">
          <h2 id={titleId}>{client.name}</h2>
          <p className="studio-host">{client.host}</p>
        </div>
        {client.waiting ? (
          <Badge tone="warning" dot>
            Waiting for its address
          </Badge>
        ) : (
          <Opener client={client.slug}>
            <Button kind="secondary" size="sm" type="submit" label="Open hub" />
          </Opener>
        )}
      </div>
      <Projects client={client} />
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
