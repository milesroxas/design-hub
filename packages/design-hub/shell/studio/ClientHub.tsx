import { builtAt, version } from 'virtual:design-hub/build';
import { useHashRoute } from '@kit/hooks';
import { Button } from '@kit/ui';
import { useEffect, useState } from 'react';
import { Sidebar } from '../Sidebar';
import { type HubLoaded, HubPage, hit, NoMatch, useHubData } from './page';
import { Settings } from './Settings';
import { FirstTour } from './Tour';

/** What the hub shows of a project: the server sends no more. */
type Listed = { slug: string; name: string };

/** The client hub's read: its projects, and the studio's own host, sent to Studio only. */
type Answer = { projects: Listed[]; studio?: string | null };

type Loaded = HubLoaded<Answer>;

/** Where Studio goes back to every client: the dev studio in dev, which has no host; else the studio's host, once the read says it. Nothing for a Client. */
function studioHref(loaded: Loaded): string | null {
  if (import.meta.env.DEV) return '/_studio/';
  return loaded.status === 'ready' && loaded.studio ? `https://${loaded.studio}/` : null;
}

/**
 * Which Design Hub serves this client's address, for Studio only: every
 * client's address is the studio's one site, so it is the studio's build. A
 * Client sees none. The owner, who alone can deploy the studio, also gets the
 * newer release when there is one, and its prompt.
 */
function buildOf(loaded: Loaded) {
  if (loaded.status !== 'ready' || !loaded.role) return undefined;
  return { version, builtAt, upgrade: loaded.role === 'owner' };
}

/** The tour for whoever reads the hub: Studio reads a client's hub too, and the tour then speaks to them as Studio. */
function tourOf(loaded: Loaded) {
  if (loaded.status !== 'ready')
    return { me: undefined, who: 'client', studio: null, loading: loaded.status === 'loading' } as const;
  return {
    me: loaded.me,
    who: loaded.role ? 'studio' : 'client',
    studio: loaded.studioName,
    loading: false,
  } as const;
}

/** Where Settings is: `#/settings`; any other hash is Projects. */
const SETTINGS = '#/settings';

/** Whether the hash names Settings; the tab's title follows it. */
function useSettingsRoute(): boolean {
  const { path } = useHashRoute();
  const settings = path === SETTINGS;
  useEffect(() => {
    document.title = settings ? 'Settings' : 'Projects';
  }, [settings]);
  return settings;
}

/** Typing in Search on Settings goes back to the projects, where the matches are. */
const toProjects = (onSettings: boolean) => {
  if (onSettings) location.hash = '#/';
};

export function ClientHub() {
  const [tick, setTick] = useState(0);
  const loaded = useHubData<Answer>('projects', tick);
  const [query, setQuery] = useState('');
  const settings = useSettingsRoute();
  const studio = studioHref(loaded);
  const ready = loaded.status === 'ready';
  const sidebar = (
    <Sidebar
      back={studio ? { href: studio, label: 'Studio' } : undefined}
      label="Search projects"
      // Search finds projects: typing on Settings goes back to them.
      search={ready ? { query, setQuery, onType: () => toProjects(settings) } : undefined}
      who={ready ? loaded.me : null}
      build={buildOf(loaded)}
      brand={ready ? loaded.brand : null}
      settings={{ href: SETTINGS, current: settings }}
      views={[{ key: 'projects', label: 'Projects', href: '#/', icon: 'grid-01', current: !settings }]}
    />
  );
  return (
    <>
      <HubPage sidebar={sidebar} title={settings ? 'Settings' : 'Projects'}>
        {settings && ready ? (
          <Settings
            me={loaded.me}
            role={loaded.role}
            brand={loaded.brand}
            studio={false}
            onSaved={() => setTick((t) => t + 1)}
          />
        ) : (
          <Body loaded={loaded} query={query} />
        )}
      </HubPage>
      <FirstTour {...tourOf(loaded)} />
    </>
  );
}

function Body({ loaded, query }: { loaded: Loaded; query: string }) {
  if (loaded.status === 'loading') return <Loading />;
  if (loaded.status === 'error') return <Failed signedOut={loaded.signedOut} />;
  if (!loaded.projects.length) return <Empty />;
  const q = query.trim().toLowerCase();
  const shown = loaded.projects.filter((p) => hit(q, p.name, p.slug));
  if (!shown.length) return <NoMatch query={query} />;
  return (
    <ul className="hub-pile-grid">
      {shown.map((p) => (
        <li key={p.slug}>
          {/* Relative: the hub is at the host's root, so this is /<project>/ there, and under dev's /_clients/<client>/ too. */}
          <a className="hub-card hub-pile" href={`${p.slug}/`}>
            <Pile />
            <span className="hub-pile-foot">
              <span className="hub-pile-name">{p.name}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** How many sheets a pile holds. The same for every project: the server sends no count of its prototypes. */
const SHEETS = [2, 1, 0];

/** A project as a pile of blank sheets, front sheet last so it paints on top. Decoration: the name says what it is. */
function Pile() {
  return (
    <span className="hub-pile-tray" aria-hidden="true">
      {SHEETS.map((j) => (
        <span key={j} className="hub-sheet" data-j={j} />
      ))}
    </span>
  );
}

/** Two cards' shape while the list loads, so the page keeps its shape. */
function Loading() {
  return (
    <ul className="hub-pile-grid" aria-busy="true" aria-label="Loading projects">
      {[0, 1].map((i) => (
        <li key={i}>
          <span className="hub-card hub-pile is-loading">
            <span className="hub-pile-tray" />
            <span className="hub-pile-foot">
              <span className="hub-pile-skeleton" />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** No projects yet: one card's room, a dashed sheet where the first will land, and what will fill it. */
function Empty() {
  return (
    <ul className="hub-pile-grid">
      <li>
        <section className="hub-card hub-pile is-empty" aria-labelledby="hub-empty-title">
          <span className="hub-pile-tray" aria-hidden="true">
            <span className="hub-sheet is-empty" data-j={0} />
          </span>
          <span className="hub-pile-foot">
            <h2 id="hub-empty-title" className="hub-pile-name">
              Nothing shared yet
            </h2>
            <p className="hub-pile-line">When the studio shares a project with you, it shows here.</p>
          </span>
        </section>
      </li>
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
