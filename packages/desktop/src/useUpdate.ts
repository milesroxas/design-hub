// Whether a newer app is there. The app looks when it starts, every few hours after, and when its
// window comes back to the front, so one left open for days still hears of a release. The person can
// also ask, in Settings. It stops once an update is in: that one waits for a restart.

import { useCallback, useEffect, useRef, useState } from 'react';
import { type Newer, update } from './api.ts';
import { due, EVERY } from './updates.ts';

/** What the last look found, while no newer app is in. */
export type Looked = 'looking' | 'newest' | 'failed' | null;

export function useUpdate() {
  const [newer, setNewer] = useState<Newer | null>(null);
  const [looked, setLooked] = useState<Looked>(null);
  const [later, setLater] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [stuck, setStuck] = useState(false);
  const now = useRef({ last: Number.NEGATIVE_INFINITY, looking: false, found: false });

  const look = useCallback(async (asked: boolean) => {
    const at = now.current;
    if (at.looking || !(asked || due(at.last, Date.now()))) return;
    at.last = Date.now();
    // An update put off with Later comes back, so Restart is never out of reach.
    if (at.found) return setLater(false);
    at.looking = true;
    if (asked) setLooked('looking');
    try {
      const ready = await update();
      at.found = ready !== null;
      setNewer(ready);
      setLooked('newest');
    } catch {
      // No release to read, or no network. The app runs as it is, and says so only when asked.
      setLooked(asked ? 'failed' : null);
    }
    at.looking = false;
  }, []);

  useEffect(() => {
    const again = () => void look(false);
    again();
    const timer = setInterval(again, EVERY);
    addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      removeEventListener('focus', again);
    };
  }, [look]);

  const restart = async () => {
    setRestarting(true);
    setStuck(false);
    try {
      await newer?.restart();
    } catch {
      setStuck(true);
    }
    setRestarting(false);
  };
  return {
    newer,
    looked,
    /** The notice is put off. Settings still has its Restart. */
    later,
    putOff: () => setLater(true),
    look: () => void look(true),
    restart,
    restarting,
    /** The restart did not work. */
    stuck,
  };
}
export type Updating = ReturnType<typeof useUpdate>;
