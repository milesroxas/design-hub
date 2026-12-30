// The canvas of the open prototype: its artboards, the view of it, and its file. Each
// prototype has a canvas of its own, kept as the person left it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../api.ts';
import { type History, NO_STEPS, recorded, type Step } from './history.ts';
import {
  added,
  type Board,
  changed,
  fitted,
  type Kept,
  laidOut,
  NOTHING,
  type Rect,
  readKept,
  type Size,
  settle,
  type View,
  wholePage,
} from './layout.ts';

const SAVE_MS = 600;

export type Canvas = {
  slug: string;
  boards: Board[];
  view: View;
  active: string | null;
  /** Laid out before its page said how many variants it has. */
  fresh: boolean;
  /** The artboard removed last, to put back. */
  removed: Board | null;
};

const newId = () => crypto.randomUUID().slice(0, 8);

export function useBoards(folder: string, window: Size) {
  const [canvas, draw] = useState<Canvas | null>(null);
  /** The canvas as of the last change, drawn yet or not: what a step to undo is measured from. */
  const latest = useRef<Canvas | null>(null);
  const setCanvas = useCallback((to: (canvas: Canvas | null) => Canvas | null) => {
    latest.current = to(latest.current);
    draw(latest.current);
  }, []);
  /** Each prototype's own steps, for as long as the project is open. */
  const histories = useRef<Record<string, History>>({});
  const kept = useRef<Promise<Kept> | null>(null);
  const size = useRef(window);
  size.current = window;

  const read = useCallback(() => {
    kept.current ??= call('canvas_read', { folder }).then(readKept, () => NOTHING);
    return kept.current;
  }, [folder]);

  const open = useCallback(
    async (slug: string) => {
      const had = (await read()).prototypes[slug];
      const boards = had?.boards ?? laidOut(1, newId);
      setCanvas((now) =>
        now?.slug === slug
          ? now
          : {
              slug,
              boards,
              view: had?.view ?? fitted(boards, size.current),
              active: null,
              fresh: !had,
              removed: null,
            },
      );
    },
    [read, setCanvas],
  );

  // Remembered at once, so another prototype's canvas loses nothing of this one, and written a
  // moment after the last change. One still waiting for its variants is not the person's yet.
  const writing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!canvas || canvas.fresh) return;
    const { slug, boards, view } = canvas;
    kept.current = read().then(({ prototypes }) => ({
      version: 1,
      prototypes: { ...prototypes, [slug]: { boards, view } },
    }));
    clearTimeout(writing.current);
    writing.current = setTimeout(async () => {
      await call('canvas_write', { folder, canvas: await read() }).catch(() => undefined);
    }, SAVE_MS);
  }, [canvas, folder, read]);

  const edit = useCallback(
    (to: (canvas: Canvas) => Partial<Canvas>) => setCanvas((c) => (c ? { ...c, ...to(c) } : c)),
    [setCanvas],
  );
  const setHistory = useCallback((slug: string, to: (history: History) => History) => {
    histories.current[slug] = to(histories.current[slug] ?? NO_STEPS);
  }, []);
  const record = useCallback(
    (slug: string, was: Step, is: Step, key?: string) =>
      setHistory(slug, (history) => recorded(history, was, is, Date.now(), key)),
    [setHistory],
  );
  /** An edit that is a step to undo. */
  const arrange = useCallback(
    (to: (canvas: Canvas) => Partial<Canvas>, key?: string) => {
      const was = latest.current;
      edit(to);
      const is = latest.current;
      if (was && is) record(was.slug, { boards: was.boards }, { boards: is.boards }, key);
    },
    [edit, record],
  );

  return {
    canvas,
    latest,
    histories,
    setHistory,
    record,
    open,
    /** The artboards as a step had them. */
    put: useCallback(
      (boards: Board[]) =>
        edit((c) => ({
          boards,
          active: boards.some((b) => b.id === c.active) ? c.active : null,
          fresh: false,
          removed: null,
        })),
      [edit],
    ),
    setView: useCallback((to: (view: View) => View) => edit((c) => ({ view: to(c.view) })), [edit]),
    activate: useCallback(
      (active: string | null) => edit((c) => ({ active, fresh: c.fresh && active === null })),
      [edit],
    ),
    /** Shows these artboards whole: one, or the whole canvas. */
    fit: useCallback(
      (id?: string) =>
        edit(({ boards }) => ({
          view: fitted(id ? boards.filter((b) => b.id === id) : boards, size.current),
        })),
      [edit],
    ),
    /** The page said how many variants it has: a canvas no one arranged yet shows them all. */
    sized: useCallback(
      (variants: number) =>
        edit((c) => {
          if (!c.fresh) return {};
          if (variants < 2) return { fresh: false };
          // The pages already loading keep their names, and so go on loading.
          const boards = laidOut(variants, newId).map((b) => ({
            ...b,
            id: c.boards.find((had) => had.variant === b.variant && had.width === b.width)?.id ?? b.id,
          }));
          return { boards, view: fitted(boards, size.current), fresh: false };
        }),
      [edit],
    ),
    change: useCallback(
      (id: string, to: Partial<Rect>, key?: string) =>
        arrange((c) => ({ boards: changed(c.boards, id, to), fresh: false }), key),
      [arrange],
    ),
    /** Makes an artboard as tall as its page, `height` px. */
    showWhole: useCallback(
      (id: string, height: number) =>
        arrange((c) => ({ boards: wholePage(c.boards, id, height), fresh: false })),
      [arrange],
    ),
    /** The variant an artboard's page shows. */
    shows: useCallback(
      (id: string, variant: number) =>
        arrange((c) => ({
          boards: c.boards.map((b) => (b.id === id ? { ...b, variant } : b)),
          fresh: false,
        })),
      [arrange],
    ),
    add: useCallback(
      (at: Size, variant?: number) =>
        arrange((c) => {
          const from = c.boards.find((b) => b.id === c.active);
          const board = added(c.boards, { id: newId(), variant: variant ?? from?.variant ?? 1, ...at }, from);
          const boards = [...c.boards, board];
          return { boards, active: board.id, view: fitted(boards, size.current), fresh: false };
        }),
      [arrange],
    ),
    remove: useCallback(
      (id: string) =>
        arrange((c) => ({
          boards: c.boards.filter((b) => b.id !== id),
          active: null,
          fresh: false,
          removed: c.boards.find((b) => b.id === id) ?? null,
        })),
      [arrange],
    ),
    putBack: useCallback(
      () =>
        arrange((c) => {
          if (!c.removed) return {};
          const board = { ...c.removed, ...settle(c.removed, c.boards) };
          return { boards: [...c.boards, board], active: board.id, removed: null };
        }),
      [arrange],
    ),
    /** The artboards as the app first lays them out. */
    reset: useCallback(
      () =>
        arrange(() => {
          const boards = laidOut(1, newId);
          return { boards, view: fitted(boards, size.current), active: null, fresh: true };
        }),
      [arrange],
    ),
  };
}
export type Boards = ReturnType<typeof useBoards>;
