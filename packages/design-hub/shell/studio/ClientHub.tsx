import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import { useEffect, useState } from 'react';
import { call, type Me } from '../review/client';

/** What the hub shows of a project: the server sends no more. */
type Listed = { slug: string; name: string };

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; signedOut: boolean }
  | { status: 'ready'; me: Me | null; projects: Listed[] };

/** Who is signed in and this host's projects. */
function useProjects(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  useEffect(() => {
    let current = true;
    Promise.all([call<{ person: Me | null }>('me'), call<{ projects: Listed[] }>('projects')]).then(
      ([{ person }, { projects }]) => current && setLoaded({ status: 'ready', me: person, projects }),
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

export function ClientHub() {
  const loaded = useProjects();
  return (
    <main className="hub">
      <header className="hub-head">
        <h1>Projects</h1>
        <p className="hub-voice">What the studio has shared here, each in its own hub.</p>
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
  if (loaded.status === 'loading')
    return (
      <ul className="hub-list" aria-busy="true" aria-label="Loading projects">
        <li className="hub-skeleton" />
        <li className="hub-skeleton" />
      </ul>
    );
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
  if (!loaded.projects.length)
    return (
      <section className="hub-empty">
        <h2>Nothing shared yet</h2>
        <p>When the studio shares a project with you, it shows here.</p>
      </section>
    );
  return (
    <ul className="hub-list">
      {loaded.projects.map((p) => (
        <li key={p.slug}>
          <a className="hub-row" href={`/${p.slug}/`}>
            <span className="hub-name">{p.name}</span>
            <Icon name="arrow-right" size={16} className="hub-arrow" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A failure in plain words: a reload brings the sign-in page back, or tries the list again. */
function Failed({ signedOut }: { signedOut: boolean }) {
  return (
    <section className="hub-empty" role="alert">
      <h2>{signedOut ? 'You are signed out' : 'The projects did not load'}</h2>
      <p>
        {signedOut
          ? 'Reload the page to see how to sign in again.'
          : 'Try again in a minute. If it keeps happening, tell the studio.'}
      </p>
      <Button
        kind="secondary"
        size="sm"
        label={signedOut ? 'Reload' : 'Try again'}
        onClick={() => location.reload()}
      />
    </section>
  );
}
