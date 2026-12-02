// A milestone's home, over the index (in Peek.tsx's dialog): what the
// milestone is for, its Main, and every exploration by where it stands. The
// index lists only what is live; the rest is here.
import type { ReactNode } from 'react';
import { TRACK_LABEL, type Track } from '../core/project';
import { fmtShort, type Milestone, statusLabel, waits } from './milestones';
import type { Entry } from './registry';

type HomeProps = {
  m: Milestone<Entry>;
  /** Studio's own view: statuses in the studio's words, and the archive. */
  studio: boolean;
  guide?: string;
  hrefOf: (e: Entry) => string;
  onOpen: (e: Entry) => void;
  /** Studio's switch for one prototype, at the end of its row; nothing outside Studio's view. */
  audience: (e: Entry) => ReactNode;
};

export function MilestoneHome({ m, studio, guide, hrefOf, onOpen, audience }: HomeProps) {
  const groups = [
    { title: 'Main', list: m.main ? [m.main] : [] },
    { title: 'Explorations', list: m.explorations },
    { title: 'Presented', list: m.presented },
    { title: 'Archived', list: studio ? m.archived : [] },
  ].filter((g) => g.list.length);
  return (
    <>
      <div className="ix-modal-body">
        <article className="ix-read" aria-labelledby="ix-peek-title">
          <h2 id="ix-peek-title" className="ix-read-title">
            {m.title}
          </h2>
          {m.summary ? <p className="ix-read-summary">{m.summary}</p> : null}
          {m.question ? (
            <section className="ix-read-question" aria-labelledby="ix-question-label">
              <h3 id="ix-question-label">The question</h3>
              <p>{m.question}</p>
            </section>
          ) : null}
          {groups.map((g) => (
            <section key={g.title} className="ix-home-group" aria-labelledby={`ix-home-${g.title}`}>
              <h3 id={`ix-home-${g.title}`}>{g.title}</h3>
              <ul>
                {g.list.map((e) => (
                  <li key={e.slug} className="ix-home-row">
                    <a className="ix-home-link" href={hrefOf(e)} onClick={() => onOpen(e)}>
                      <span className="ix-home-title">{e.title}</span>
                      {waits(e.status) && e !== m.main ? (
                        <span className="ix-status" data-status={e.status}>
                          {statusLabel(e.status, studio)}
                        </span>
                      ) : null}
                    </a>
                    {audience(e)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </article>
        <Facts m={m} studio={studio} />
      </div>
      <footer className="ix-modal-foot">
        {guide ? (
          <a className="btn btn-tertiary btn-sm ix-foot-guide" href={guide}>
            Guide
          </a>
        ) : null}
        {m.main ? (
          <a
            className="btn btn-primary btn-sm ix-open"
            href={hrefOf(m.main)}
            onClick={() => m.main && onOpen(m.main)}
          >
            Open Main
            <span className="ix-kbd-on" aria-hidden="true">
              ↵
            </span>
          </a>
        ) : (
          <p className="ix-foot-note">No Main yet</p>
        )}
      </footer>
    </>
  );
}

function Facts({ m, studio }: { m: Milestone; studio: boolean }) {
  return (
    <dl className="ix-facts" aria-label="Details">
      <div>
        <dt>Status</dt>
        <dd>
          <span className="ix-status" data-status={m.status}>
            {statusLabel(m.status, studio)}
          </span>
        </dd>
      </div>
      {m.track ? (
        <div>
          <dt>Track</dt>
          <dd>{TRACK_LABEL[m.track as Track] ?? m.track}</dd>
        </div>
      ) : null}
      {m.updated ? (
        <div>
          <dt>Updated</dt>
          <dd>
            <time className="tabular" dateTime={m.updated}>
              {fmtShort(m.updated)}
            </time>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
