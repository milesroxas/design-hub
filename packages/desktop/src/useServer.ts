// Whether the project's dev server still runs. The app's own can crash, and one started in a
// terminal goes with it; the pages then stand still and look alive.

import { useCallback, useEffect, useState } from 'react';
import { call, words } from './api.ts';

const LOOK_MS = 3000;

export function useServer() {
  const [stopped, setStopped] = useState(false);
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    let over = false;
    let wait: ReturnType<typeof setTimeout>;
    const look = async () => {
      const lives = await call('hub_lives').catch(() => true);
      if (over) return;
      setStopped(!lives);
      wait = setTimeout(look, LOOK_MS);
    };
    look();
    return () => {
      over = true;
      clearTimeout(wait);
    };
  }, []);

  const start = useCallback(async () => {
    setStarting(true);
    setRefused(null);
    try {
      await call('restart_hub');
      setStopped(false);
    } catch (why) {
      setRefused(words(why));
    } finally {
      setStarting(false);
    }
  }, []);

  return { stopped, starting, refused, start };
}
