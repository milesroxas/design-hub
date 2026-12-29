// Whether a page in one of the app's frames is there. A frame is another origin and says nothing of
// a load that failed, so the script the app runs in each (`frame.js`) says when its page is drawn,
// with its fonts and pictures in, and when another starts to load.

import { useEffect, useState } from 'react';
import type { Bridge } from './useBridge.ts';

export type Arrival = 'coming' | 'late' | 'here';

/** How long a page has to be there before the app says it is late. It may still come. */
const LATE_MS = 10_000;

/** How the page of frame `id` stands. `load` names the load: another one starts the wait again. */
export function useArrival(bridge: Bridge, id: string, load: string, on = true): Arrival {
  const [said, setSaid] = useState<{ load: string; is: Arrival }>({ load, is: 'coming' });
  useEffect(() => {
    if (!on) return;
    let late: ReturnType<typeof setTimeout>;
    const comes = () => {
      clearTimeout(late);
      setSaid({ load, is: 'coming' });
      late = setTimeout(() => setSaid({ load, is: 'late' }), LATE_MS);
    };
    comes();
    const off = bridge.onPage(id, (is) => {
      // Vite loads a page again by itself, and a link in the hub leads to another.
      if (is === 'coming') return comes();
      clearTimeout(late);
      setSaid({ load, is: 'here' });
    });
    return () => {
      clearTimeout(late);
      off();
    };
  }, [bridge, id, load, on]);
  return said.load === load ? said.is : 'coming';
}
