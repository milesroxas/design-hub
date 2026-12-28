// The message being written in each chat: its words, its images, and the model it goes to. A chat
// with nothing said yet has one draft for all of them, so moving it to another project keeps it.

import { useCallback, useState } from 'react';
import type { Picture } from './api.ts';

export type Attached = Picture & { id: string; name: string };
export type Draft = {
  text: string;
  images: Attached[];
  /** Undefined until chosen here: then the chat's own. */
  model?: string | null;
  effort?: string | null;
  /** Sent, and waiting for the project to start. */
  waits: boolean;
  /** The request a button put in the text. */
  asked?: { text: string };
};
export const NEW = 'new';
const EMPTY: Draft = { text: '', images: [], waits: false };

/** The draft with a button's request in it. It takes the place of the last one, and goes under the
 * person's own words: a request they changed is theirs too. */
export function withRequest({ text: had, asked }: Draft, request: string): Partial<Draft> {
  // A new object each time, so the box lets go of the cursor again.
  const next = { asked: { text: request } };
  // Through a function: in a string, `$&` is not itself.
  if (asked && had.includes(asked.text)) return { ...next, text: had.replace(asked.text, () => request) };
  return { ...next, text: had.trim() ? `${had.trimEnd()}\n\n${request}` : request };
}

export function useDrafts() {
  const [all, setAll] = useState<Record<string, Draft>>({});
  return {
    of: (key: string) => all[key] ?? EMPTY,
    change: useCallback(
      (key: string, to: (had: Draft) => Partial<Draft>) =>
        setAll((had) => {
          const draft = had[key] ?? EMPTY;
          return { ...had, [key]: { ...draft, ...to(draft) } };
        }),
      [],
    ),
  };
}
export type Drafts = ReturnType<typeof useDrafts>;
