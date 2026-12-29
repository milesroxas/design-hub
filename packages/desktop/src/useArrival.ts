// Whether a page in one of the app's frames is there. A frame is another origin and says nothing
// of a load that failed, so the page's own bridge is asked: it is here once it has drawn.

import { useEffect, useState } from 'react';
import type { Bridge } from './useBridge.ts';

export type Arrival = 'coming' | 'late' | 'here';

/** How long a page has to say anything before the app says it is late. It may still come. */
const LATE_MS = 10_000;
/** How long a page that runs has to draw. One that is empty on purpose shows then. */
const DRAWS_MS = 10_000;
const AGAIN_MS = 100;

/** How the page of frame `id` stands. `load` names the load: another one starts the wait again. */
export function useArrival(bridge: Bridge, id: string, load: string, on = true): Arrival {
  const [said, setSaid] = useState<{ load: string; is: Arrival }>({ load, is: 'coming' });
  useEffect(() => {
    if (!on) return;
    let over = false;
    setSaid({ load, is: 'coming' });
    const late = setTimeout(() => setSaid({ load, is: 'late' }), LATE_MS);
    const off = bridge.onReady(id, async () => {
      clearTimeout(late);
      setSaid((had) => (had.is === 'late' ? { load, is: 'coming' } : had));
      const until = Date.now() + DRAWS_MS;
      while (!over && Date.now() < until) {
        if (await bridge.find(id, { selector: '#root > *' })) break;
        await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
      }
      if (!over) setSaid({ load, is: 'here' });
    });
    return () => {
      over = true;
      clearTimeout(late);
      off();
    };
  }, [bridge, id, load, on]);
  return said.load === load ? said.is : 'coming';
}
