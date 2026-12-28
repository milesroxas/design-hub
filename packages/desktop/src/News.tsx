// What each version of the app brought, from the changelog this build carries.

import type { ReactNode } from 'react';
import log from '../CHANGELOG.md?raw';
import { openLink } from './Items.tsx';
import { render } from './markdown.ts';

// The lines before the first version are for the people who write it.
const VERSIONS = log
  .split(/^## /m)
  .slice(1)
  .map((entry) => {
    const end = entry.indexOf('\n');
    return { version: entry.slice(0, end).trim(), html: render(entry.slice(end)) };
  });

export const News = ({ fold }: { fold: ReactNode }) => (
  <section className="panel" aria-label="What’s new">
    <header className="bar bar--first" data-tauri-drag-region>
      {fold}
      <h1 className="bar__title" data-tauri-drag-region>
        What’s new
      </h1>
    </header>
    <div className="settings">
      <div className="settings__in">
        {VERSIONS.map(({ version, html }) => (
          <section key={version}>
            <h2>{version}</h2>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: links take Enter as a click */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: links take Enter as a click */}
            <div
              className="prose"
              onClick={openLink}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: render() escapes raw HTML and keeps only web links
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </section>
        ))}
      </div>
    </div>
  </section>
);
