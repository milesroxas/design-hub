// The app's side of the bridge: messages to and from the pages in its frames, by the name the
// app gives each frame. A frame is another origin, so this is all the two share.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { type Ask, isSealed, type Picked, seal, type Tell } from './contract.ts';

/** How long a page has to answer before the app goes on without it. */
const ANSWER_MS = 3000;

type Numbered = Extract<Ask, { n: number }>;
type Unnumbered<T> = T extends { n: number } ? Omit<T, 'n'> : never;
type Answer = Extract<Tell, { n: number }>;
export type Hit = Extract<Tell, { tell: 'at' }>['hit'];

export type Bridge = {
  /** The ref of a frame by its name. */
  attach: (id: string) => (frame: HTMLIFrameElement | null) => void;
  /** Hear when a frame's page is drawn whole, and when another starts to load in it. It answers how to stop. */
  onPage: (id: string, does: (is: 'drawn' | 'coming') => void) => () => void;
  tell: (id: string, ask: Exclude<Ask, Numbered>) => void;
  at: (id: string, x: number, y: number) => Promise<Hit>;
  pick: (id: string, x: number, y: number) => Promise<Picked | null>;
  find: (id: string, what: { src?: string; selector?: string; scroll?: boolean }) => Promise<Picked | null>;
};

export function useBridge(origin: string, heard: (id: string, said: Tell) => void): Bridge {
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const waiting = useRef(new Map<number, (answer: Answer | null) => void>());
  const last = useRef(0);
  const pages = useRef(new Set<{ id: string; does: (is: 'drawn' | 'coming') => void }>());
  const hear = useRef(heard);
  hear.current = heard;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const from = [...frames.current].find(([, frame]) => frame.contentWindow === event.source)?.[0];
      if (!from) return;
      const is = event.data?.dh;
      if (is === 'drawn' || is === 'coming') {
        for (const one of pages.current) if (one.id === from) one.does(is);
        return;
      }
      if (!isSealed(event.data)) return;
      const said = event.data as unknown as Tell;
      if (!('n' in said)) return hear.current(from, said);
      waiting.current.get(said.n)?.(said);
      waiting.current.delete(said.n);
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [origin]);

  const post = useCallback(
    (id: string, ask: Ask) => frames.current.get(id)?.contentWindow?.postMessage(seal(ask), origin),
    [origin],
  );

  const request = useCallback(
    (id: string, ask: Unnumbered<Numbered>) =>
      new Promise<Answer | null>((resolve) => {
        last.current += 1;
        const n = last.current;
        waiting.current.set(n, resolve);
        setTimeout(() => {
          if (waiting.current.delete(n)) resolve(null);
        }, ANSWER_MS);
        post(id, { ...ask, n } as Ask);
      }),
    [post],
  );

  return useMemo(() => {
    const refs = new Map<string, (frame: HTMLIFrameElement | null) => void>();
    const picked = (answer: Answer | null) => (answer?.tell === 'picked' ? answer.picked : null);
    return {
      attach: (id) => {
        const known = refs.get(id);
        if (known) return known;
        const ref = (frame: HTMLIFrameElement | null) => {
          if (frame) frames.current.set(id, frame);
          else frames.current.delete(id);
        };
        refs.set(id, ref);
        return ref;
      },
      onPage: (id, does) => {
        const one = { id, does };
        pages.current.add(one);
        return () => pages.current.delete(one);
      },
      tell: post,
      at: async (id, x, y) => {
        const answer = await request(id, { ask: 'at', x, y });
        return answer?.tell === 'at' ? answer.hit : null;
      },
      pick: async (id, x, y) => picked(await request(id, { ask: 'pick', x, y })),
      find: async (id, what) => picked(await request(id, { ask: 'find', ...what })),
    };
  }, [post, request]);
}
