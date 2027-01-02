// A project's prototypes under their milestones: the one place that lists them, on its own or
// beside a chat. Each milestone says how it stands and where its guide is.

import { type CSSProperties, type ReactNode, useState } from 'react';
import type { Framed, Shelf } from './api.ts';
import { byNeed, type Chat, dateWords, type Section, sectionsOf } from './library.ts';
import { Face, Stands } from './Marks.tsx';

export function Card({
  proto,
  chats,
  note,
  onOpen,
}: {
  proto: Framed;
  /** Its project's. */
  chats: readonly Chat[];
  /** What it is beside the others of its milestone. */
  note?: string;
  onOpen: () => void;
}) {
  const [one] = chats.filter((c) => c.about === proto.slug).sort(byNeed);
  const line = [note, dateWords(proto)].filter(Boolean).join(' · ');
  return (
    <button type="button" className="card" onClick={onOpen}>
      <span className="card__face">
        <Face of={proto} />
      </span>
      <span className="card__name">
        <span className="card__title">{proto.title || proto.slug}</span>
        {one && one.state !== 'quiet' && <Stands state={one.state} side="top" />}
      </span>
      {line && <span className="card__line">{line}</span>}
    </button>
  );
}

/** A part of the page under its head, as many columns wide as it has pictures, so small ones share a row. */
export function Part({ head, count, children }: { head: ReactNode; count: number; children: ReactNode }) {
  return (
    <section style={{ '--cards': Math.max(1, count) } as CSSProperties}>
      <header>{head}</header>
      <div className="pictures__cards">{children}</div>
    </section>
  );
}

type Opens = {
  onPrototype: (slug: string) => void;
  /** A milestone's guide, and the prototype a chat about it would be of. */
  onGuide: (guide: string, slug: string) => void;
};

/** What a prototype is beside the others of its milestone. */
function noteOf({ slug, status }: Framed, main: string | null) {
  if (slug === main) return 'Main';
  if (status === 'presented') return 'Shown to the client';
  return status === 'archived' ? 'Archived' : undefined;
}

function Milestone({
  section,
  chats,
  onPrototype,
  onGuide,
}: { section: Section; chats: readonly Chat[] } & Opens) {
  const { name, status, tone, guide, main, now, earlier } = section;
  const [open, setOpen] = useState(false);
  const cards = open ? [...now, ...earlier] : now;
  const versions = earlier.length === 1 ? 'earlier version' : 'earlier versions';
  return (
    <Part
      count={cards.length}
      head={
        <>
          <h2>
            <span>{name}</span>
          </h2>
          {status && (
            <span className="pictures__status" data-tone={tone}>
              {status}
            </span>
          )}
        </>
      }
    >
      {cards.map((p, n) => {
        const card = (
          <Card
            key={p.slug}
            proto={p}
            chats={chats}
            note={noteOf(p, main)}
            onOpen={() => onPrototype(p.slug)}
          />
        );
        if (n > 0 || !guide) return card;
        return (
          <div key={p.slug} className="pictures__guided">
            {card}
            <button
              type="button"
              className="pictures__guide"
              aria-label={`${name} guide`}
              onClick={() => onGuide(guide, p.slug)}
            >
              Guide
            </button>
          </div>
        );
      })}
      {earlier.length > 0 && (
        <button
          type="button"
          className="pictures__earlier"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? `Hide ${versions}` : `${earlier.length} ${versions}`}
        </button>
      )}
    </Part>
  );
}

export function ProjectPage({ shelf, chats, ...opens }: { shelf: Shelf; chats: readonly Chat[] } & Opens) {
  const sections = sectionsOf(shelf);
  const mine = chats.filter((c) => c.folder === shelf.folder);
  return (
    <div className="pictures">
      <div className="pictures__in">
        {sections.length === 0 && (
          <p className="pictures__none">
            {shelf.prototypes.length > 0
              ? 'Every prototype here is archived. Search still finds them.'
              : 'No prototypes yet. Ask Claude for one, and it shows here.'}
          </p>
        )}
        {sections.map((section) => (
          <Milestone key={section.id} section={section} chats={mine} {...opens} />
        ))}
      </div>
    </div>
  );
}
