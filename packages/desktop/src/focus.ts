// The keyboard's place when a control goes away: it never falls to the top of the window.

import { useEffect } from 'react';

/** A control that went away took the focus with it: it goes to `to`, or to the message box. */
export function refocus(to?: HTMLElement | null) {
  if (document.activeElement && document.activeElement !== document.body) return;
  (to ?? document.getElementById('ask'))?.focus({ preventScroll: true });
}

/** The same once `on` changes, for two buttons that take each other's place. */
export function useRefocus(on: unknown, name: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what shows changes
  useEffect(() => refocus(document.querySelector<HTMLElement>(`[data-focus="${name}"]`)), [on, name]);
}
