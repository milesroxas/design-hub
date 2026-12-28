// The first screen: the projects this Mac knows, and a folder to open.

import { useEffect, useState } from 'react';
import { call, type Known, type OpenError, on, pickFolder, type Stands } from './api.ts';
import { Alert, Close, Folder } from './icons.tsx';

type Props = {
  known: Known[] | null;
  opening: { folder: string; step: string } | null;
  refused: { folder: string; why: OpenError } | null;
  onOpen: (folder: string) => void;
  onUpgrade: (folder: string) => void;
  onDismiss: () => void;
  onForget: (folder: string) => void;
};

const home = (folder: string) => folder.replace(/^\/Users\/[^/]+/, '~');

const when = (at: number) => {
  if (!at) return 'Never opened here';
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days < 1) return 'Opened today';
  if (days < 2) return 'Opened yesterday';
  if (days < 30) return `Opened ${days} days ago`;
  return `Opened ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
};

/** The projects Claude still works in, or waits for the person in, by their folders. */
function useStands() {
  const [stands, setStands] = useState<ReadonlyMap<string, Stands>>(new Map());
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const all = await call('chats_everywhere').catch(() => []);
      wait = undefined;
      const busy = all.filter((c) => c.stands !== 'idle');
      // One turn runs at a time in a project.
      setStands(new Map(busy.map((c) => [c.folder, c.stands])));
    };
    read();
    // A turn tells many small things: the list is read again once for all of them.
    const off = on('chat://told', () => {
      wait ??= setTimeout(read, 500);
    });
    return () => {
      off();
      clearTimeout(wait);
    };
  }, []);
  return stands;
}

const NOW = { working: 'Claude is working', waiting: 'Claude needs you' };

function Refused({
  refused,
  onOpen,
  onUpgrade,
  onDismiss,
}: Pick<Props, 'onOpen' | 'onUpgrade' | 'onDismiss'> & { refused: NonNullable<Props['refused']> }) {
  const { folder, why } = refused;
  const name = folder.split('/').pop();
  let title: string;
  let body: string;
  let action: { label: string; run: () => void } | null;
  if (why.why === 'update-design-hub') {
    title = 'Update Design Hub first';
    body = `${name} is on Design Hub ${why.version ?? 'from before the app'}, which the app cannot open. Updating changes the project's package.json and lockfile.`;
    action = { label: 'Update and open', run: () => onUpgrade(folder) };
  } else if (why.why === 'update-app') {
    title = 'Update the app first';
    body = `${name} is on Design Hub ${why.version}, which is newer than this app knows. The app updates itself: quit and open it again.`;
    action = null;
  } else {
    title = `${name} did not open`;
    body = why.message;
    action = { label: 'Try again', run: () => onOpen(folder) };
  }
  return (
    <div className="refused" role="alert">
      <span className="refused__icon">
        <Alert />
      </span>
      <div className="refused__words">
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      <div className="refused__actions">
        {action && (
          <button type="button" className="button button--primary" onClick={action.run}>
            {action.label}
          </button>
        )}
        <button type="button" className="button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

export function Projects({ known, opening, refused, onOpen, onUpgrade, onDismiss, onForget }: Props) {
  const [picking, setPicking] = useState(false);
  const stands = useStands();
  const pick = async () => {
    setPicking(true);
    try {
      const folder = await pickFolder();
      if (folder) onOpen(folder);
    } finally {
      setPicking(false);
    }
  };
  const busy = opening !== null;
  return (
    <main className="projects">
      <div className="projects__bar" data-tauri-drag-region />
      <div className="projects__inner">
        <header className="projects__head">
          <h1>Projects</h1>
          <button type="button" className="button button--primary" onClick={pick} disabled={busy || picking}>
            <Folder />
            Open folder
          </button>
        </header>
        {refused && <Refused refused={refused} onOpen={onOpen} onUpgrade={onUpgrade} onDismiss={onDismiss} />}
        {known === null ? (
          <ul className="projects__list" aria-busy="true">
            {[0, 1, 2].map((n) => (
              <li key={n} className="project project--skeleton" />
            ))}
          </ul>
        ) : known.length === 0 ? (
          <div className="empty">
            <h2>No projects on this Mac yet</h2>
            <p>
              Open the folder of a Design Hub project. The app starts its hub and keeps it here for next time.
            </p>
          </div>
        ) : (
          <ul className="projects__list">
            {known.map((project) => {
              const mine = opening?.folder === project.folder;
              const now = stands.get(project.folder);
              return (
                <li key={project.id} className="project">
                  <button
                    type="button"
                    className="project__open"
                    onClick={() => onOpen(project.folder)}
                    disabled={busy}
                    aria-busy={mine}
                  >
                    <span className="project__name">{project.name}</span>
                    <span className="project__folder">{home(project.folder)}</span>
                    <span className="project__when" data-now={(!mine && now) || undefined}>
                      {mine ? `${opening.step}…` : now && now !== 'idle' ? NOW[now] : when(project.opened)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-button project__forget"
                    onClick={() => onForget(project.folder)}
                    disabled={busy}
                    aria-label={`Remove ${project.name} from this list`}
                    data-tip="Remove from this list"
                    data-tip-side="left"
                  >
                    <Close />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {opening && !known?.some((p) => p.folder === opening.folder) && (
          <p className="projects__progress" role="status">
            {opening.step}…
          </p>
        )}
      </div>
    </main>
  );
}
