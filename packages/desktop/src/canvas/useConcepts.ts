// The concepts of the open prototype: working copies on its canvas, made and named here, and put
// in the prototype's place as one step the chat can revert. The project's dev server holds them
// (`packages/design-hub/server/concepts.ts`); a page on the canvas says when they change.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, words } from '../api.ts';
import { CONCEPTS_DIR, type Concept, type ConceptDo, conceptFolder, conceptName } from '../contract.ts';
import type { Asked } from '../useChats.ts';
import type { Board } from './layout.ts';
import type { Boards } from './useBoards.ts';

const TOLD_MS = 50;

/** What Claude is asked when the prototype moved on since a concept was copied. */
const mergeAsk = (slug: string, { name, title }: Concept) => {
  const folder = `${CONCEPTS_DIR}/${conceptFolder(slug, name)}`;
  return `Use the concept “${title}” in \`prototypes/${slug}/\`. The prototype changed after the concept was copied, so bring the two together: put what \`${folder}/\` changed into the prototype, and keep the newer work that is there. Leave the concept’s folder as it is, and say what you kept from each.`;
};

/** `Concept 1`, or the next number that none has. */
function nextTitle(had: readonly Concept[]): string {
  let n = had.length + 1;
  while (had.some((c) => c.name === conceptName(`Concept ${n}`))) n++;
  return `Concept ${n}`;
}

export function useConcepts(folder: string, slug: string | null, on: boolean, boards: Boards, chat: Asked) {
  const { conceive, latest } = boards;
  // By prototype. None for one whose Design Hub is from before concepts.
  const [all, setAll] = useState<Record<string, Concept[] | undefined>>({});
  const [failed, setFailed] = useState<{ why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const open = boards.canvas?.slug === slug ? slug : null;
  const list = open ? all[open] : undefined;
  /** The artboard each concept being made is a copy of: a page can tell of it before the answer comes. */
  const copied = useRef<Record<string, Board>>({});

  const read = useCallback(
    (prototype: string, concepts: Concept[]) => {
      setAll((had) => ({ ...had, [prototype]: concepts }));
      const names = concepts.map((c) => c.name);
      const fresh = names.find((name) => copied.current[name]);
      conceive(prototype, names, fresh ? { concept: fresh, from: copied.current[fresh] } : undefined);
      if (fresh) delete copied.current[fresh];
    },
    [conceive],
  );

  const ask = useCallback(
    async (what: ConceptDo) => {
      const { concepts } = await call('concept_do', { folder, ask: what });
      read(what.prototype, concepts);
      return concepts;
    },
    [folder, read],
  );

  // Every page on the canvas tells of the same change: it is read once.
  const reading = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = useCallback(() => {
    clearTimeout(reading.current);
    reading.current = setTimeout(() => {
      // No answer: this project's Design Hub has no concepts.
      if (open) void ask({ prototype: open, do: 'list' }).catch(() => null);
    }, TOLD_MS);
  }, [open, ask]);
  useEffect(() => {
    if (on) refresh();
  }, [on, refresh]);

  /** Does something that can be refused, and says why it was. */
  const attempt = async (does: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(null);
    try {
      await does();
    } catch (why) {
      setFailed({ why: words(why) });
    } finally {
      setBusy(false);
    }
  };

  const keep = async (what: ConceptDo, said: string) => {
    await call('concept_keep', { chat: chat.id, ask: what, said });
    await ask({ prototype: what.prototype, do: 'list' });
  };

  return {
    /** The open prototype's, or none when its project cannot have any. */
    list,
    busy,
    failed,
    refresh,
    of: (board: Board | undefined) => list?.find((c) => c.name === board?.concept),
    /** A copy of what an artboard shows, beside it. */
    duplicate: (id: string) => {
      const board = latest.current?.boards.find((b) => b.id === id);
      if (!open || !board || busy) return;
      if (!list)
        return setFailed({
          why: 'This project needs a newer Design Hub to make concepts. Update it in Settings.',
        });
      const title = nextTitle(list);
      const name = conceptName(title);
      copied.current[name] = board;
      void attempt(() => ask({ prototype: open, do: 'make', name, title, from: board.concept })).finally(
        () => delete copied.current[name],
      );
    },
    rename: ({ name, title: was }: Concept, title: string) => {
      if (open && title.trim() && title.trim() !== was)
        void attempt(() => ask({ prototype: open, do: 'rename', name, title }));
    },
    /** In the prototype's place: at once, or by Claude when the prototype changed since the copy. */
    adopt: ({ name }: Concept) =>
      attempt(async () => {
        if (!open) return;
        const now = (await ask({ prototype: open, do: 'list' })).find((c) => c.name === name);
        if (!now) return;
        if (!now.behind)
          return keep({ prototype: open, do: 'use', name }, `Replaced the original with “${now.title}”`);
        const { id, model, effort } = chat;
        const text = mergeAsk(open, now);
        await call('chat_send', { chat: id, text, images: [], model, effort, selection: null });
      }),
    explore: ({ name, title }: Concept) =>
      attempt(async () => {
        if (open) await keep({ prototype: open, do: 'explore', name }, `Saved “${title}” as a new prototype`);
      }),
    remove: ({ name, title }: Concept) =>
      attempt(async () => {
        if (open) await keep({ prototype: open, do: 'remove', name }, `Deleted the concept “${title}”`);
      }),
  };
}
export type Concepts = ReturnType<typeof useConcepts>;
