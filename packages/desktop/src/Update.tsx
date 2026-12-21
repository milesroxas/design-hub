// The notice that a newer app is installed and waits for a restart, with what it brings.
//
// The app looks when it starts, every few hours after, and when its window comes back to the
// front, so one left open for days still hears of a release. It stops once an update is in.

import { useEffect, useId, useMemo, useState } from 'react';
import { call, type Newer, update } from './api.ts';
import { Close } from './icons.tsx';
import { render } from './markdown.ts';
import { due, EVERY } from './updates.ts';

export function Update() {
  const [newer, setNewer] = useState<Newer | null>(null);
  const [later, setLater] = useState(false);
  const [open, setOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const notes = useId();

  useEffect(() => {
    let gone = false;
    let found = false;
    let looking = false;
    let last = Number.NEGATIVE_INFINITY;
    const look = async () => {
      if (looking || !due(last, Date.now())) return;
      last = Date.now();
      // An update put off with Later comes back, so Restart is never out of reach.
      if (found) return setLater(false);
      looking = true;
      const ready = await update();
      looking = false;
      if (!ready || gone) return;
      found = true;
      setNewer(ready);
    };
    look();
    const timer = setInterval(look, EVERY);
    window.addEventListener('focus', look);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, []);

  const html = useMemo(() => (newer?.notes ? render(newer.notes) : ''), [newer]);

  if (!newer || later) return null;

  const restart = async () => {
    setRestarting(true);
    setFailed(false);
    try {
      await newer.restart();
    } catch {
      setFailed(true);
    }
    setRestarting(false);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a notice over the window, not a section of its page
    <div
      className="update"
      role="region"
      aria-label="App update"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) setOpen(false);
      }}
    >
      {html && (
        <div className="update__fold" data-open={open || undefined} inert={!open}>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: links take Enter as a click */}
          {/* biome-ignore lint/a11y/useSemanticElements: see above */}
          <div
            id={notes}
            className="update__notes prose"
            role="region"
            aria-label="What’s new"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls long notes
            tabIndex={0}
            onClick={(event) => {
              const link = (event.target as Element).closest('a[href]');
              if (!link) return;
              event.preventDefault();
              call('open_web', { url: (link as HTMLAnchorElement).href });
            }}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: render() escapes raw HTML and keeps only web links
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      )}
      <div className="update__row">
        <span className="update__what" role="status">
          {failed ? 'Quit and open the app to finish' : `Design Hub ${newer.version} is ready`}
        </span>
        {html && (
          <button
            type="button"
            className="link-button"
            aria-expanded={open}
            aria-controls={notes}
            onClick={() => setOpen((o) => !o)}
          >
            What’s new
          </button>
        )}
        <button
          type="button"
          className="button button--small button--primary"
          disabled={restarting}
          onClick={restart}
        >
          Restart
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={() => setLater(true)}
          aria-label="Later"
          data-tip="Later"
          data-tip-side="top"
          data-tip-align="end"
        >
          <Close />
        </button>
      </div>
    </div>
  );
}
