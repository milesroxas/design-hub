// A comment someone wrote and sent just as their session ended: the send
// met a 401, the panel signed out, and the words would be gone. It is kept
// in this tab (sessionStorage) with who wrote it and the page it was written
// on, and given back once, after a reload, only to that person on that page.
// Anyone else signing in in this tab, or another page, drops it unread.

const KEY = 'proto:unsent';

/**
 * The words, who wrote them, the page's full path (base included, so a
 * same-named prototype of another project is another page), and the thread
 * they reply to (null: a new comment, which comes back on the whole page).
 */
export type Unsent = { person: string; path: string; thread: string | null; body: string };

const isUnsent = (v: unknown): v is Unsent => {
  const u = v as Partial<Unsent> | null;
  return (
    !!u &&
    typeof u.person === 'string' &&
    typeof u.path === 'string' &&
    typeof u.body === 'string' &&
    (u.thread === null || typeof u.thread === 'string')
  );
};

function read(): Unsent | null {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return isUnsent(kept) ? kept : null;
  } catch {
    // Storage off, or a value this page did not write: nothing is kept.
    return null;
  }
}

export function keepUnsent(unsent: Unsent): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(unsent));
  } catch {
    // Storage off (a private window): there is nowhere to keep it.
  }
}

/** Whether a comment is kept for this page, and whether it is a reply; read without taking it, for the signed-out card. */
export function keptOn(path: string): { reply: boolean } | null {
  const kept = read();
  return kept && kept.path === path ? { reply: kept.thread !== null } : null;
}

/**
 * Once someone is signed in: the comment kept for them on this page, taken
 * out of storage. Whatever is kept is dropped here either way, so it never
 * reaches another person or another page.
 */
export function takeUnsent(person: string, path: string): Unsent | null {
  const kept = read();
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage off: it was never there.
  }
  return kept && kept.person === person && kept.path === path ? kept : null;
}
