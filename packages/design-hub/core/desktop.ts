// What a project's dev server tells the desktop app (packages/desktop).
// Every project upgrades on its own schedule and the app updates on its own,
// so the app asks before it uses anything of the project's.

/**
 * The project's desktop API number: which of the things the desktop app talks
 * to this project's `design-hub dev` serves. It goes up only when one of them
 * changes shape or a new one arrives. 1: this answer, and nothing else.
 */
export const DESKTOP_API = 1;

/** Where `design-hub dev` answers it. `_dh` is never a prototype: a slug has no underscore. */
export const DESKTOP_PATH = '/_dh/desktop';

/** The answer: the number, the Design Hub version that serves, and the project's folder, so the app knows the server on the port is this project's. */
export type DesktopAnswer = { api: number; version: string; root: string };

export const desktopAnswer = (version: string, root: string): DesktopAnswer => ({
  api: DESKTOP_API,
  version,
  root,
});
