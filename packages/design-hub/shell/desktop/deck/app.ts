// The editor's one way to have anything done: it asks the app's window, which
// has the project's token and the person's Mac (core/desktop.ts, EditorAsk).
import { type Ask, type DeckDone, type EditorAsk, isSealed, seal, type Tell } from '../../../core/desktop';
import { appOrigin } from '../frame';

const origin = appOrigin();
const tell = (message: Tell) => origin && window.parent.postMessage(seal(message), origin);

const waiting = new Map<number, (done: DeckDone) => void>();
let last = 0;

/** What the app's window tells the editor without being asked. */
export type Heard = {
  /** Files the person dropped on the window are in the deck. */
  added: (names: string[]) => void;
  refused: (why: string) => void;
  /** The chat let go of one selected thing. */
  unpick: (at: number) => void;
};
const deaf: Heard = { added: () => {}, refused: () => {}, unpick: () => {} };
let heard = deaf;

addEventListener('message', (event) => {
  if (event.source !== window.parent || event.origin !== origin || !isSealed(event.data)) return;
  const ask = event.data as unknown as Ask;
  if (ask.ask === 'deck-added') heard.added(ask.names);
  if (ask.ask === 'deck-refused') heard.refused(ask.why);
  if (ask.ask === 'deck-unpick') heard.unpick(ask.at);
  if (ask.ask !== 'deck') return;
  waiting.get(ask.id)?.(ask.done);
  waiting.delete(ask.id);
});

/** Asks for something, and waits for what came of it: an export or a share may take minutes. */
export const askApp = (ask: EditorAsk): Promise<DeckDone> =>
  new Promise((resolve) => {
    last += 1;
    waiting.set(last, resolve);
    tell({ tell: 'deck', id: last, ask });
  });

/** The one listener for what the window tells it. */
export function onHeard(next: Heard): () => void {
  heard = next;
  return () => {
    heard = deaf;
  };
}

export const tellSelected = (selection: { labels: string[]; note: string } | null) =>
  tell({ tell: 'deck-selected', selection });
