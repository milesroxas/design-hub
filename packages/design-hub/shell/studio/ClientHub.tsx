import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import { useState } from 'react';
import { Sidebar } from '../Sidebar';
import { type HubLoaded, HubPage, hit, NoMatch, useHubData } from './page';

/** What the hub shows of a project: the server sends no more. */
type Listed = { slug: string; name: string };

/** The client hub's read: its projects, and the studio's own host, sent to Studio only. */
type Answer = { projects: Listed[]; studio?: string | null };

type Loaded = HubLoaded<Answer>;

/** Where Studio goes back to every client: the dev studio in dev, which has no host; else the studio's host, once the read says it. Nothing for a Client. */
function backToStudio(loaded: Loaded): { href: string; label: string } | undefined {
  if (import.meta.env.DEV) return { href: '/_studio/', label: 'Clients' };
  return loaded.status === 'ready' && loaded.studio
    ? { href: `https://${loaded.studio}/`, label: 'Clients' }
    : undefined;
}

export function ClientHub() {
  const loaded = useHubData<Answer>('projects');
  const [query, setQuery] = useState('');
  const sidebar = (
    <Sidebar
      back={backToStudio(loaded)}
      label="Search projects"
      search={loaded.status === 'ready' ? { query, setQuery } : undefined}
      who={loaded.status === 'ready' ? loaded.me : null}
      views={[{ key: 'projects', label: 'Projects', href: '#/', icon: 'grid-01', current: true }]}
    />
  );
  return (
    <HubPage sidebar={sidebar} title="Projects">
      <Body loaded={loaded} query={query} />
    </HubPage>
  );
}

function Body({ loaded, query }: { loaded: Loaded; query: string }) {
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
  const q = query.trim().toLowerCase();
  const shown = loaded.projects.filter((p) => hit(q, p.name, p.slug));
  if (!shown.length) return <NoMatch query={query} />;
  return (
    <ul className="hub-list">
      {shown.map((p) => (
        <li key={p.slug}>
          {/* Relative: the hub is at the host's root, so this is /<project>/ there, and under dev's /_clients/<client>/ too. */}
          <a className="hub-row" href={`${p.slug}/`}>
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
