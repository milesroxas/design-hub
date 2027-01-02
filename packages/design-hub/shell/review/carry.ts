// The Mac app's way to the studio's comments. A project's pages run on this
// Mac, where the review API has only this Mac's own, so once the app says so
// the panel asks the app instead (shell/desktop/bridge.ts sets it, in dev
// alone). Null everywhere else.
import { useSyncExternalStore } from 'react';
import type { DeckDone, ReviewRequest } from '../../core/desktop';

export type Carry = (prototype: string, request: ReviewRequest) => Promise<DeckDone>;

let now: Carry | null = null;
const listeners = new Set<() => void>();

export function setCarry(next: Carry | null): void {
  if (next === now) return;
  now = next;
  for (const heard of listeners) heard();
}

const subscribe = (heard: () => void) => {
  listeners.add(heard);
  return () => listeners.delete(heard);
};
export const useCarry = () => useSyncExternalStore(subscribe, () => now);
