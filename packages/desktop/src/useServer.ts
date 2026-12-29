// How the project's dev server stands. The app's own can crash, and one started in a terminal goes
// with it; the pages then stand still and look alive. An update of Design Hub, which a new Claude
// session makes, takes the files from under a server that runs, and every page it serves is blank:
// the app starts that one again by itself.

import { useCallback, useEffect, useState } from 'react';
import { call, type Standing, words } from './api.ts';

const LOOK_MS = 3000;

export function useServer() {
  const [standing, setStanding] = useState<Standing>('runs');
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const start = useCallback(async () => {
    setStarting(true);
    setRefused(null);
    try {
      await call('restart_hub');
      setStanding('runs');
    } catch (why) {
      setRefused(words(why));
    } finally {
      setStarting(false);
    }
  }, []);

  useEffect(() => {
    let over = false;
    let wait: ReturnType<typeof setTimeout>;
    let last: Standing = 'runs';
    let tried = false;
    const look = async () => {
      const now = await call('hub_standing').catch((): Standing => 'runs');
      if (over) return;
      // Seen twice, so the install that replaced it is over.
      const settled = now !== 'replaced' || last === 'replaced';
      last = now;
      if (settled) setStanding(now);
      if (now === 'runs') tried = false;
      if (now === 'replaced' && settled && !tried) {
        tried = true;
        await start();
      }
      if (!over) wait = setTimeout(look, LOOK_MS);
    };
    look();
    return () => {
      over = true;
      clearTimeout(wait);
    };
  }, [start]);

  return { standing, starting, refused, start };
}
