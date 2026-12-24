// PROTOTYPE. What the variants say and do the same way.

import { useEffect, useState } from 'react';
import { Pick } from '../../src/Pick.tsx';
import { acts, PROJECTS, projectOf, protoOf, type Thread } from './data.ts';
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

/** The project a new chat is for, until its first message. */
export function ProjectPick({ thread }: { thread: Thread }) {
  if (thread.items.length > 0 || thread.slug) return null;
  return (
    <Pick
      label="Project"
      value={thread.project}
      options={PROJECTS.map((p) => ({ value: p.id, label: p.name }))}
      onPick={(id) => acts.project(thread.id, id)}
    />
  );
}

export const Empty = ({ thread }: { thread: Thread }) => (
  <div className="blank">
    <h2>{thread.slug ? `A new chat about ${protoOf(thread.slug)?.title}` : 'What do you want to make?'}</h2>
    <p>Claude works in {projectOf(thread.project).name}, and asks before it pushes, shares or deletes.</p>
  </div>
);

/** Whether the work shows beside the chat: it does when the chat is about a prototype. */
export function useBeside(thread: Thread) {
  const [said, setSaid] = useState<Record<string, boolean>>({});
  return {
    beside: said[thread.id] ?? thread.slug !== null,
    setBeside: (to: boolean) => setSaid((had) => ({ ...had, [thread.id]: to })),
  };
}
