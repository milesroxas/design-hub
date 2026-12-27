// A presentation being given: the slides fill one window and the notes are in
// another, both plain pages the app opened. They have no way to talk to it or
// to each other but this server, which passes each message to every page of it
// (vite/desktop.ts). The editor in the app's window hears when it ends.
import { DECK_PRESENT, type Presenting } from '../../../core/desktop';

export const tellPresenting = (said: Presenting) => import.meta.hot?.send(DECK_PRESENT, said);

export function onPresenting(prototype: string, heard: (said: Presenting) => void): () => void {
  const mine = (said: Presenting) => said.prototype === prototype && heard(said);
  import.meta.hot?.on(DECK_PRESENT, mine);
  return () => import.meta.hot?.off(DECK_PRESENT, mine);
}

/** Keeps this window at the slide the other is at, and ends both with Esc. */
export function joinPresentation(prototype: string): () => void {
  let at = location.hash;
  // A rich deck's address changes as it scrolls, with no event of its own.
  const moved = () => {
    if (location.hash === at) return;
    at = location.hash;
    tellPresenting({ prototype, at });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]'))
      tellPresenting({ prototype, at: null });
  };
  const leave = onPresenting(prototype, (said) => {
    if (said.at === null || said.at === location.hash) return;
    at = said.at;
    location.hash = said.at;
  });
  addEventListener('hashchange', moved);
  addEventListener('scroll', moved, { passive: true });
  addEventListener('keydown', onKey);
  return () => {
    leave();
    removeEventListener('hashchange', moved);
    removeEventListener('scroll', moved);
    removeEventListener('keydown', onKey);
  };
}
