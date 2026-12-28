// PROTOTYPE. What several parts of the window say and do the same way.

import { useEffect, useState } from 'react';
import type { Thread } from './data.ts';
import type { Act } from './menu.tsx';

let tell: (text: string) => void = () => {};
/** For what only the real app can do. */
export const say = (text: string) => tell(text);
export function Said() {
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    tell = (text) => setSaid((had) => ({ text, n: (had?.n ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!said) return;
    const wait = setTimeout(() => setSaid(null), 3500);
    return () => clearTimeout(wait);
  }, [said]);
  return (
    <div className="said-now" role="status">
      {said && <p key={said.n}>{said.text}</p>}
    </div>
  );
}

/** A control that went away took the focus with it: it goes to `to`, or to the composer. */
export function refocus(to?: HTMLElement | null) {
  if (document.activeElement && document.activeElement !== document.body) return;
  (to ?? document.getElementById('ask'))?.focus({ preventScroll: true });
}
/** The same once `on` changes, for two buttons that take each other's place. */
export function useRefocus(on: unknown, name: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what shows changes
  useEffect(() => refocus(document.querySelector<HTMLElement>(`[data-focus="${name}"]`)), [on, name]);
}

export const inTerminal: Act = {
  label: 'Open this chat in Terminal',
  does: () => say('In the app, this opens Terminal with the chat.'),
};
export const openFolder: Act = {
  label: 'Open a folder…',
  does: () => say('In the app, this opens the Mac’s folder chooser.'),
};

/** Whether the work shows beside the chat: it does when the chat is about a prototype. */
export function useBeside(thread: Thread) {
  const [said, setSaid] = useState<Record<string, boolean>>({});
  return {
    beside: said[thread.id] ?? thread.slug !== null,
    setBeside: (to: boolean) => setSaid((had) => ({ ...had, [thread.id]: to })),
  };
}
