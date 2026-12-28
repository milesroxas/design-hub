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
};
export const NEW = 'new';
const EMPTY: Draft = { text: '', images: [], waits: false };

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
