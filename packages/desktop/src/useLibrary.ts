// Every project this Mac knows, with its prototypes, their pictures and its chats, read again when
// something in them changes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, type Known, type Listed, on, type Shelf, type Studio } from './api.ts';
import type { Chat } from './library.ts';

const UNREAD = 'design-hub:unread';
/** A turn tells many small things: the list is read again once for all of them. */
const SETTLE_MS = 500;

function readUnread(): ReadonlySet<string> {
  try {
    const had = JSON.parse(localStorage.getItem(UNREAD) ?? '[]');
    return new Set(Array.isArray(had) ? had : []);
  } catch {
    return new Set();
  }
}

/** The chats Claude finished while the person was elsewhere. `current` is the one they look at. */
function useUnread(listed: readonly Listed[] | null, current: string | null) {
  const [unread, setUnread] = useState(readUnread);
  const working = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!listed) return;
    const now = new Set(listed.filter((c) => c.stands !== 'idle').map((c) => c.id));
    const ended = [...working.current].filter((id) => !now.has(id));
    working.current = now;
    setUnread((had) => {
      const next = new Set([...had, ...ended]);
      if (current) next.delete(current);
      return next.size === had.size && [...next].every((id) => had.has(id)) ? had : next;
    });
  }, [listed, current]);
  useEffect(() => {
    try {
      localStorage.setItem(UNREAD, JSON.stringify([...unread]));
    } catch {
      // Not kept: it holds until the window closes.
    }
  }, [unread]);
  return unread;
}

export function useLibrary(current: string | null) {
  const [known, setKnown] = useState<Known[] | null>(null);
  const [studios, setStudios] = useState<Studio[]>([]);
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [listed, setListed] = useState<Listed[] | null>(null);
  const unread = useUnread(listed, current);

  const readKnown = useCallback(async () => {
    const [all, its] = await Promise.all([call('projects'), call('studios')]);
    setStudios(its);
    setKnown(all);
    return all;
  }, []);
  const readShelves = useCallback(async () => {
    const all = await call('prototypes_everywhere');
    setShelves(all);
    return all;
  }, []);
  const readChats = useCallback(async () => {
    const all = await call('chats_everywhere').catch(() => null);
    if (all) setListed(all);
    return all ?? [];
  }, []);

  useEffect(() => {
    void readShelves();
    // One the agent or an editor made shows when the window is looked at.
    addEventListener('focus', readShelves);
    const offs = [
      on('faces://drawn', () => void readShelves()),
      // It may be one Claude just made.
      on('hub://show', () => void readShelves()),
    ];
    return () => {
      removeEventListener('focus', readShelves);
      for (const off of offs) off();
    };
  }, [readShelves]);

  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const off = on('chat://told', () => {
      wait ??= setTimeout(() => {
        wait = undefined;
        void readChats();
      }, SETTLE_MS);
    });
    return () => {
      off();
      clearTimeout(wait);
    };
  }, [readChats]);

  // One Claude just made is there when its turn ends.
  const busy = listed?.filter((c) => c.stands !== 'idle').length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a turn starts or ends
  useEffect(() => {
    void readShelves();
    void readKnown();
  }, [busy, readShelves, readKnown]);

  const chats = useMemo(
    (): Chat[] =>
      (listed ?? []).map(({ stands, about, ...one }) => ({
        ...one,
        about: about ?? null,
        state: stands === 'idle' ? (unread.has(one.id) ? 'done' : 'quiet') : stands,
      })),
    [listed, unread],
  );
  return { known, studios, shelves, chats, readKnown, readShelves, readChats };
}
export type Library = ReturnType<typeof useLibrary>;

/** Pictures of what changed in the open project, drawn behind it once Claude is not at work. */
export function useFaces(folder: string | null, running: boolean) {
  const now = useRef({ drawing: false, again: false });
  useEffect(() => {
    if (!folder || running) return;
    const draw = async () => {
      if (now.current.drawing) {
        now.current.again = true;
        return;
      }
      now.current = { drawing: true, again: false };
      await call('draw_faces').catch(() => null);
      const { again } = now.current;
      now.current = { drawing: false, again: false };
      if (again) void draw();
    };
    // The project's own pages come first.
    const wait = setTimeout(draw, 4000);
    return () => clearTimeout(wait);
  }, [folder, running]);
}
