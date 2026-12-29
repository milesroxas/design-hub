// The deck editor's side of the app: the page in the stage's own frame is the project's
// (`packages/design-hub/shell/desktop/deck`), and what it cannot do itself it asks here. The
// frame is taken at its word only for the deck the window has open.

import { useCallback, useEffect, useState } from 'react';
import { call, onDropped, pickMedia, type Selection, words } from './api.ts';
import type { DeckDo, DeckDone, EditorAsk, Tell } from './contract.ts';
import type { Bridge } from './useBridge.ts';

/** The editor's frame, beside the prototype's and the artboards'. */
export const DECK = 'deck';

type Moves = {
  /** The project's folder. */
  folder: string;
  /** The deck the stage has open. */
  slug: string | null;
  shown: boolean;
  say: (text: string) => Promise<unknown>;
  open: (slug: string | null) => Promise<void>;
};

const doesIn = (folder: string, ask: DeckDo): Promise<DeckDone> =>
  call('deck_do', { folder, ask }).catch((why) => ({ ok: false, error: words(why) }));

export function useDeck(bridge: Bridge, { folder, slug, shown, say, open }: Moves) {
  const does = useCallback((ask: DeckDo) => doesIn(folder, ask), [folder]);
  const [selection, setSelection] = useState<Selection | null>(null);

  const answer = useCallback(
    async (ask: EditorAsk): Promise<DeckDone> => {
      if ('prototype' in ask && ask.do !== 'open' && ask.prototype !== slug)
        return { ok: false, error: 'That presentation is not the one that is open.' };
      switch (ask.do) {
        case 'pick': {
          const files = await pickMedia();
          return files.length ? does({ do: 'media', prototype: ask.prototype, files }) : { ok: true };
        }
        case 'say':
          await say(ask.text);
          return { ok: true };
        case 'open':
          await open(ask.prototype);
          return { ok: true };
        case 'show':
          await call('open_export', { file: ask.file });
          return { ok: true };
        case 'present':
          await call('present', { slug: ask.prototype, at: ask.at });
          return { ok: true };
        case 'present-end':
          await call('present_end');
          return { ok: true };
        // The app alone names files of this Mac, from its own file picker or a drop.
        case 'media':
          return { ok: false, error: 'Choose the files in the app.' };
        default:
          return does(ask);
      }
    },
    [slug, say, open, does],
  );

  const onTell = useCallback(
    (said: Tell) => {
      if (said.tell === 'deck-selected') setSelection(said.selection);
      if (said.tell !== 'deck') return;
      void answer(said.ask)
        .catch((why): DeckDone => ({ ok: false, error: words(why) }))
        .then((done) => bridge.tell(DECK, { ask: 'deck', id: said.id, done }));
    },
    [answer, bridge],
  );

  // Files dropped on the slide go into the deck, and onto the slide that is open.
  useEffect(() => {
    if (!shown || !slug) return;
    return onDropped(async (files, on) => {
      // One dropped on the chat is for a message.
      if (!on?.closest('.work')) return;
      const done = await does({ do: 'media', prototype: slug, files });
      if (done.ok) bridge.tell(DECK, { ask: 'deck-added', names: done.names as string[] });
      else bridge.tell(DECK, { ask: 'deck-refused', why: done.error });
    });
  }, [shown, slug, bridge, does]);

  return {
    selection,
    onTell,
    unpick: useCallback((n: number) => bridge.tell(DECK, { ask: 'deck-unpick', at: n }), [bridge]),
  };
}
