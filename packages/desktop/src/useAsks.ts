// What a hub's button asks Claude for (packages/design-hub/core/asks.ts), from the hub in the
// window or by a link from a studio page. The app writes the words itself and puts them in the
// message box: the person reads them and sends them. What the app can do itself (steps.ts) it does,
// once the person said yes in its dialog (Steps.tsx). A link is anyone's to open, so one that names a
// studio this Mac does not know is not taken.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type Opened, on, words } from './api.ts';
import { askText, checkAsk, type Request, readAskLink } from './contract.ts';
import { type Doable, doable } from './steps.ts';

/** Goes to a new chat in a folder with these words in its message box. */
type Start = (folder: string, text: string) => Promise<unknown>;

const BUSY = 'The app is still at the last request. Press the button again once it is done.';

export function useAsks(opened: readonly Opened[], start: Start) {
  /** Why the last ask was not taken. */
  const [refused, setRefused] = useState<string | null>(null);
  /** The request the app's dialog is about, and whether it is at it now: another one then waits. */
  const [doing, setDoing] = useState<Doable | null>(null);
  /** The app's own menu asked, so which client it is for can still change. */
  const [own, setOwn] = useState(false);
  const busy = useRef(false);
  /** The app opens where the person left it before a later link moves it. */
  const launched = useRef<Promise<unknown>>(Promise.resolve());

  /** Put a request in the app's dialog, unless it is at one. */
  const put = useCallback((ask: Doable, own: boolean) => {
    if (busy.current) return setRefused(BUSY);
    setRefused(null);
    setOwn(own);
    setDoing(ask);
  }, []);

  const take = useCallback(
    async (ask: Request, from: string | null) => {
      setRefused(null);
      let folder = from;
      if (ask.do !== 'first') {
        const studio = await call('studio', { host: ask.studio });
        if (!studio.known) {
          setRefused(
            `This Mac has not joined ${ask.studio} yet, so its request was not taken. The first time, choose Copy a prompt in that page’s Settings and paste it to Claude.`,
          );
          return false;
        }
        folder = studio.folder;
      }
      if (busy.current) {
        setRefused(BUSY);
        return false;
      }
      // One dialog at a time: a newer request takes the place of one not started.
      setDoing(null);
      if (doable(ask)) {
        put(ask, false);
        return false;
      }
      if (folder) await start(folder, askText(ask));
      return folder !== null;
    },
    [start, put],
  );

  /** Take the link the app was opened with, if there is one. */
  const takeLink = useCallback(async () => {
    try {
      const link = await call('link_take');
      if (!link) return false;
      const ask = readAskLink(link);
      if (ask) return await take(ask, null);
      setRefused('The app does not know that request. Look for an update in Settings.');
    } catch (why) {
      setRefused(words(why));
    }
    return false;
  }, [take]);

  useEffect(
    () =>
      on('link://came', () => {
        // The window came forward by itself: what the person types next was meant for another one.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        void launched.current.then(takeLink);
      }),
    [takeLink],
  );

  useEffect(() => {
    const heard = ({ data, origin }: MessageEvent) => {
      const project = opened.find((o) => o.url === origin);
      const ask = project && data?.dh === 'ask' && checkAsk(data.ask);
      if (ask) take(ask, project.folder).catch((why) => setRefused(words(why)));
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  }, [opened, take]);

  return {
    refused,
    dismiss: useCallback(() => setRefused(null), []),
    launched,
    takeLink,
    doing,
    own,
    /** Ask for something from the app's own menus. */
    ask: useCallback((ask: Doable) => put(ask, true), [put]),
    /** The dialog says when it starts and ends. */
    setBusy: useCallback((now: boolean) => {
      busy.current = now;
    }, []),
    close: useCallback(() => setDoing(null), []),
    /** Claude takes the request on, in a chat of no project. */
    toClaude: useCallback(
      async (ask: Doable, text: string) => {
        setDoing(null);
        try {
          const { folder } = await call('studio', { host: ask.studio });
          await start(folder, text);
        } catch (why) {
          setRefused(words(why));
        }
      },
      [start],
    ),
  };
}
export type Asks = ReturnType<typeof useAsks>;
