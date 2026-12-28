// Where the person is: a project and one of its chats. Going to a chat shows it at once, as it is
// kept, while its project starts; what they send meanwhile waits for that.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type OpenError, type Opened, on, refusal } from './api.ts';
import type { Chats } from './useChats.ts';

/** `chat` is null until the project says which: a new one, or the one that was open. */
export type At = { folder: string; chat: string | null };
type Going = At & {
  /** Start a chat, about this prototype or none. */
  fresh?: { about: string | null };
};
/** As many as the core keeps running (`KEPT` in src-tauri/src/lib.rs). */
const KEPT = 3;

export function useDesk({ take, peek, turnTo }: Pick<Chats, 'take' | 'peek' | 'turnTo'>) {
  const [at, setAt] = useState<At | null>(null);
  const [opened, setOpened] = useState<Opened[]>([]);
  const [step, setStep] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ to: Going; why: OpenError } | null>(null);
  /** The project the core has in front, whose chats and pages its commands act on. */
  const front = useRef<string | null>(null);
  // One goes at a time, and only the last that was asked for.
  const last = useRef(0);
  const ready = useRef<Promise<string | null>>(Promise.resolve(null));

  useEffect(() => on('open://progress', (said) => setStep((had) => (had === null ? had : said))), []);

  const run = useCallback((does: (current: () => boolean) => Promise<string | null>) => {
    last.current += 1;
    const mine = last.current;
    const current = () => mine === last.current;
    setRefused(null);
    ready.current = ready.current.then(async () => {
      if (!current()) return null;
      try {
        return await does(current);
      } finally {
        if (current()) setStep(null);
      }
    });
    return ready.current;
  }, []);

  const go = useCallback(
    (to: Going) => {
      const { folder, fresh } = to;
      setAt({ folder, chat: to.chat });
      if (to.chat) void peek(folder, to.chat);
      return run(async (current) => {
        try {
          let tabs = null;
          if (front.current !== folder) {
            setStep('Opening the project');
            front.current = null;
            const project = await call('open_project', { folder });
            front.current = folder;
            tabs = project.chats;
            take(tabs);
            setOpened((had) => [...had.filter((o) => o.folder !== folder), project].slice(-KEPT));
            if (!current()) return null;
          }
          if (fresh || !(tabs || to.chat)) tabs = await call('chat_new');
          else if (to.chat && tabs?.active !== to.chat) tabs = await call('chat_show', { chat: to.chat });
          const chat = tabs?.active ?? to.chat;
          if (tabs) take(tabs);
          if (fresh && chat) await turnTo(chat, fresh.about);
          if (current()) setAt({ folder, chat });
          return chat;
        } catch (why) {
          if (current()) setRefused({ to, why: refusal(why) });
          return null;
        }
      });
    },
    [run, take, peek, turnTo],
  );

  const upgrade = useCallback(
    async (to: Going) => {
      const { folder } = to;
      const done = await run(async (current) => {
        setStep('Updating Design Hub in the project');
        try {
          await call('upgrade_project', { folder });
          return folder;
        } catch (why) {
          if (current()) setRefused({ to, why: refusal(why) });
          return null;
        }
      });
      if (done) await go(to);
    },
    [run, go],
  );

  return {
    at,
    /** The projects whose pages are there, the one shown last at the end. */
    opened,
    /** What the project the person went to is doing before it shows. */
    step,
    /** Why the project did not open, and where the person was going, for another try. */
    refused,
    go,
    upgrade,
    /** The chat the person is in, once its project runs. Null when they went elsewhere meanwhile. */
    ready: useCallback(() => ready.current, []),
    /** The project is gone from the list: nothing of it stays. */
    leave: useCallback((folder: string) => {
      if (front.current === folder) front.current = null;
      setOpened((had) => had.filter((o) => o.folder !== folder));
      setAt((had) => (had?.folder === folder ? null : had));
      setRefused(null);
    }, []),
  };
}
export type Desk = ReturnType<typeof useDesk>;
