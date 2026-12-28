// The notice that a newer app is installed and waits for a restart, with what it brings.

import { useId, useMemo, useState } from 'react';
import { openLink } from './Items.tsx';
import { Close } from './icons.tsx';
import { render } from './markdown.ts';
import type { Updating } from './useUpdate.ts';

export function Update({ updating }: { updating: Updating }) {
  const { newer, later, putOff, restart, restarting, stuck } = updating;
  const [open, setOpen] = useState(false);
  const notes = useId();
  const html = useMemo(() => (newer?.notes ? render(newer.notes) : ''), [newer]);

  if (!newer || later) return null;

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
            onClick={openLink}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: render() escapes raw HTML and keeps only web links
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      )}
      <div className="update__row">
        <span className="update__what" role="status">
          {stuck ? 'Quit and open the app to finish' : `Design Hub ${newer.version} is ready`}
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
        <button type="button" className="button" disabled={restarting} onClick={restart}>
          Restart
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={putOff}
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
