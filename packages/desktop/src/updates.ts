// When the app looks for a newer version of itself.

const HOUR = 3_600_000;

/** How often an open app looks. */
export const EVERY = 4 * HOUR;

/** Coming back to the window looks too, but not more often than once an hour. */
export const due = (last: number, now: number) => now - last >= HOUR;
