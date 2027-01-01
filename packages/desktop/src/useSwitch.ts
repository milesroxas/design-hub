// Claude in a chat of no project moves the person to one (`Loose` in the core's studio.rs). The app
// goes once that turn is over and the person is in that chat: one who went elsewhere is never moved.

import { useEffect, useState } from 'react';
import { on, type View } from './api.ts';

export type Switch = { chat: string; folder: string; message: string | null };

export function useSwitch(
  current: string | null,
  /** The chat they are in, and whether nothing runs in it, as the list has it too. */
  view: View,
  over: boolean,
  go: (to: Switch) => unknown,
) {
  const [to, setTo] = useState<Switch | null>(null);
  useEffect(() => on('chat://switch', setTo), []);
  useEffect(() => {
    if (!to || to.chat !== current || !over) return;
    setTo(null);
    // Stopped by the person: they stay.
    if (view.items.at(-1)?.kind !== 'stopped') void go(to);
  }, [to, current, view, over, go]);
}
