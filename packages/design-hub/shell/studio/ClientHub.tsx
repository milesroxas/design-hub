import { Icon } from '@kit/Icon';
import { Button } from '@kit/ui';
import { type HubLoaded, HubPage, useHubData } from './page';

/** What the hub shows of a project: the server sends no more. */
type Listed = { slug: string; name: string };

type Loaded = HubLoaded<{ projects: Listed[] }>;

export function ClientHub() {
  const loaded = useHubData<{ projects: Listed[] }>('projects');
  return (
    <HubPage
      title="Projects"
      voice="What the studio has shared here, each in its own hub."
      me={loaded.status === 'ready' ? loaded.me : null}
    >
      <Body loaded={loaded} />
    </HubPage>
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
