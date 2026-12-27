// The project's prototypes under their milestones, and its hub: what the stage can show.

import { memo } from 'react';
import type { Prototype } from './api.ts';
import { Home, Plus } from './icons.tsx';

type Props = {
  prototypes: Prototype[];
  /** The one on the stage, or null for the hub. */
  current: string | null;
  onHub: () => void;
  onOpen: (slug: string) => void;
  /** Set up a new presentation with Claude, in a chat of its own. Null while Claude works. */
  onDeck: (() => void) | null;
};

/** A milestone's slug as words: `sample-site` is Sample site. */
const words = (slug: string) => {
  const said = slug.replace(/[-_]+/g, ' ').trim();
  return said.charAt(0).toUpperCase() + said.slice(1);
};

/** The prototypes under their milestones, in the order the project lists them; tools last. */
function groups(prototypes: Prototype[]): { name: string; items: Prototype[] }[] {
  const by = new Map<string, Prototype[]>();
  for (const p of prototypes) {
    const name = p.feature ? words(p.feature) : p.kind === 'tool' ? 'Tools' : 'Other';
    by.set(name, [...(by.get(name) ?? []), p]);
  }
  const all = [...by].map(([name, items]) => ({ name, items }));
  return [...all.filter((g) => g.name !== 'Tools'), ...all.filter((g) => g.name === 'Tools')];
}

export const Prototypes = memo(function Prototypes({ prototypes, current, onHub, onOpen, onDeck }: Props) {
  const grouped = groups(prototypes);
  return (
    <nav className="list" aria-label="Prototypes">
      <button
        type="button"
        className="list__item"
        aria-current={current === null ? 'page' : undefined}
        onClick={onHub}
      >
        <Home />
        <span>Hub</span>
      </button>
      <button type="button" className="list__item" disabled={!onDeck} onClick={onDeck ?? undefined}>
        <Plus />
        <span>New presentation</span>
      </button>
      {grouped.length === 0 && (
        <p className="list__empty">No prototypes yet. Ask Claude for one in the chat, and it shows here.</p>
      )}
      {grouped.map((group) => (
        <section key={group.name} className="list__group">
          <h3>{group.name}</h3>
          {group.items.map((p) => (
            <button
              key={p.slug}
              type="button"
              className="list__item"
              aria-current={current === p.slug ? 'page' : undefined}
              onClick={() => onOpen(p.slug)}
            >
              <span>{p.title || p.slug}</span>
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
});
