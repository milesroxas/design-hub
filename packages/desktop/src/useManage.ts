// What the person sets about the open prototype from its menu: its status, which its README holds, and
// who can see it, which its studio holds. The project's dev server does both (`PrototypeDo`).

import { useCallback, useState } from 'react';
import { call, type Framed, words } from './api.ts';
import { type DeckFor, type PrototypeDo, STATUSES, statusLabel } from './contract.ts';
import type { Group } from './Menu.tsx';

type Of = {
  folder: string;
  proto: Framed | undefined;
  /** The client the project is for in its studio, or null: no studio, or the studio's own project. */
  client: string | null;
  /** The list reads the prototypes again. */
  onChanged: () => Promise<unknown>;
};
/** Who sees one prototype, as its studio said, or why it did not say. */
type Seen = { slug: string; for?: DeckFor; failed?: string };

const WHO = [
  { value: 'internal', label: 'Internal' },
  { value: 'client', label: 'Client-facing' },
] as const;

/** A refusal is thrown, in the person's words. */
async function doIt(folder: string, ask: PrototypeDo) {
  const done = await call('prototype_do', { folder, ask });
  if (!done.ok) throw new Error(done.error);
  return done;
}

export function useManage({ folder, proto, client, onChanged }: Of) {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const slug = proto?.slug;
  // Who sees a presentation is under Share in its editor, with its link and its password.
  const shared = client !== null && proto !== undefined && proto.context !== 'deck';

  /** Asks who sees it, or sets it. */
  const see = useCallback(
    async (to?: 'internal' | 'client') => {
      if (!slug || !shared) return;
      if (!to) setSeen((had) => (had?.slug === slug && had.for ? had : null));
      try {
        const done = await doIt(folder, { prototype: slug, do: 'audience', ...(to ? { for: to } : {}) });
        setSeen({ slug, for: (done.who as { for: DeckFor }).for });
      } catch (why) {
        if (to) setFailed(words(why));
        else setSeen({ slug, failed: words(why) });
      }
    },
    [folder, slug, shared],
  );

  const groups: Group[] = [];
  const now = seen?.slug === slug ? seen : null;
  if (shared)
    groups.push({
      name: 'Who can see it',
      acts: now?.for
        ? WHO.map(({ value, label }) => ({
            label,
            note: value === 'client' ? `${client} too` : 'Only the studio',
            on: now.for === value,
            does: () => void see(value),
          }))
        : now?.failed
          ? [{ label: 'The studio did not say', note: 'See why', does: () => setFailed(now.failed ?? null) }]
          : [{ label: 'Asking the studio…', off: true, does: () => {} }],
    });
  if (proto)
    groups.push({
      name: 'Status',
      acts: STATUSES.map((status) => ({
        label: statusLabel(status, true),
        on: proto.status === status,
        does: () =>
          void doIt(folder, { prototype: proto.slug, do: 'status', status })
            .then(onChanged)
            .catch((why) => setFailed(words(why))),
      })),
    });
  return { groups, onOpen: () => void see(), failed, dismiss: () => setFailed(null) };
}
