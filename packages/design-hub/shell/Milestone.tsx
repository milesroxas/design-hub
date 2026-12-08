// A milestone's home, over the index (in Peek.tsx's dialog): what the
// milestone is for, its Main, and every exploration by where it stands. The
// index lists only what is live; the rest is here.
import { Icon } from '@kit/Icon';
import type { ReactNode } from 'react';
import { TRACK_LABEL, type Track } from '../core/project';
import { fmtShort, type Milestone, statusLabel } from './milestones';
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
          <Prototypes m={m} studio={studio} row={{ hrefOf, onOpen, audience }} />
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

type RowProps = Pick<HomeProps, 'hrefOf' | 'onOpen' | 'audience'>;

/**
 * Every prototype the milestone holds, under one heading that says what they are. Each row is a prototype:
 * its glyph, its title and summary, and an arrow that says it opens. Main leads with its tag and the
 * explorations follow, each with where it stands; what the client saw and the archive come after, under
 * a label of their own, since their state is the label.
 */
function Prototypes({ m, studio, row }: { m: Milestone<Entry>; studio: boolean; row: RowProps }) {
  const settled = [
    { title: 'Presented', list: m.presented },
    { title: 'Archived', list: studio ? m.archived : [] },
  ].filter((g) => g.list.length);
  const total = (m.main ? 1 : 0) + m.explorations.length + settled.reduce((n, g) => n + g.list.length, 0);
  if (!total) return null;
  return (
    <section className="ix-mp" aria-labelledby="ix-mp-title">
      <h3 id="ix-mp-title" className="ix-mp-title">
        Prototypes<span className="ix-mp-count">{total}</span>
      </h3>
      <ul className="ix-mp-list">
        {m.main ? <PrototypeRow e={m.main} tag="Main" {...row} /> : null}
        {m.explorations.map((e) => (
          <PrototypeRow key={e.slug} e={e} status={statusLabel(e.status, studio)} {...row} />
        ))}
      </ul>
      {settled.map((g) => (
        <div key={g.title} className="ix-mp-group">
          <h4 id={`ix-mp-${g.title}`} className="ix-mp-group-title">
            {g.title}
          </h4>
          <ul className="ix-mp-list" aria-labelledby={`ix-mp-${g.title}`}>
            {g.list.map((e) => (
              <PrototypeRow key={e.slug} e={e} {...row} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** One prototype: a link that opens it, and Studio's switch at the end, outside the link. */
function PrototypeRow({
  e,
  tag,
  status,
  hrefOf,
  onOpen,
  audience,
}: RowProps & { e: Entry; tag?: string; status?: string }) {
  return (
    <li className="ix-mp-row">
      <a className="ix-mp-link" href={hrefOf(e)} onClick={() => onOpen(e)}>
        <span className="ix-mp-glyph" aria-hidden="true">
          <Icon name="grid-01" size={16} />
        </span>
        <span className="ix-mp-text">
          <span className="ix-mp-name">
            <span className="ix-mp-name-title">{e.title}</span>
            {tag ? <span className="ix-mp-tag">{tag}</span> : null}
          </span>
          {e.summary ? <span className="ix-mp-summary">{e.summary}</span> : null}
        </span>
        {status ? (
          <span className="ix-status" data-status={e.status}>
            {status}
          </span>
        ) : null}
        <Icon name="arrow-right" size={16} className="ix-mp-cue" />
      </a>
      {audience(e)}
    </li>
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
