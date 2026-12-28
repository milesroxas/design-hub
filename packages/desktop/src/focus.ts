// The keyboard's place when a control goes away: it never falls to the top of the window.

import { useEffect } from 'react';

/** A control that went away took the focus with it: it goes to `to`, or to the message box. */
export function refocus(to?: HTMLElement | null) {
  const at = document.activeElement;
  // In a panel that closed, it is as good as gone.
  if (at && at !== document.body && !at.closest('[inert]')) return;
  (to ?? document.getElementById('ask'))?.focus({ preventScroll: true });
}

/** The same once `on` changes, for two buttons that take each other's place. */
export function useRefocus(on: unknown, name: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what shows changes
  useEffect(() => {
    const all = [...document.querySelectorAll<HTMLElement>(`[data-focus="${name}"]`)];
    // The work of another project holds the same button, out of sight.
    refocus(all.find((one) => one.checkVisibility() && !one.closest('[inert]')));
  }, [on, name]);
}
