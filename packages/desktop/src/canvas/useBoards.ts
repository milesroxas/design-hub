// The canvas of the open prototype: its artboards, the view of it, and its file. Each
// prototype has a canvas of its own, kept as the person left it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../api.ts';
import { type History, NO_STEPS, recorded, type Step } from './history.ts';
import {
  added,
  type Beside,
  type Board,
  changed,
  fitted,
  type Kept,
  laidOut,
  NOTHING,
  type Rect,
  readKept,
  resized,
  type Size,
  settle,
  shownWhole,
  type View,
  wholePage,
  withConcepts,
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
  /** The view is the app's own fit: it follows artboards that grow until the person moves it. */
  fits: boolean;
};

const newId = () => crypto.randomUUID().slice(0, 8);

/** `boards`, and each concept's artboards that `had` holds and they do not: no step back takes one away. */
function keepingConcepts(boards: Board[], had: readonly Board[]): Board[] {
  const next = [...boards];
  for (const board of had)
    if (board.concept && !boards.some((b) => b.concept === board.concept))
      next.push({ ...board, ...settle(board, next) });
  return next;
}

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
              fits: !had?.view,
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
      prototypes: { ...prototypes, [slug]: { boards, view, whole: true } },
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
      (step: Board[]) =>
        edit((c) => {
          const boards = keepingConcepts(step, c.boards);
          return {
            boards,
            active: boards.some((b) => b.id === c.active) ? c.active : null,
            fresh: false,
            removed: null,
          };
        }),
      [edit],
    ),
    setView: useCallback(
      (to: (view: View) => View) => edit((c) => ({ view: to(c.view), fits: false })),
      [edit],
    ),
    activate: useCallback(
      (active: string | null) =>
        edit((c) => ({ active, fresh: c.fresh && active === null, fits: c.fits && active === null })),
      [edit],
    ),
    /** An artboard follows its page's height. No step: the person did nothing. */
    follow: useCallback(
      (id: string, height: number) =>
        edit((c) => {
          const boards = wholePage(c.boards, id, height);
          return { boards, view: c.fits ? fitted(boards, size.current) : c.view };
        }),
      [edit],
    ),
    /** The prototype has these concepts, and no others. `beside` is the artboard one was just copied from. */
    conceive: useCallback(
      (slug: string, concepts: readonly string[], beside?: Beside) =>
        edit((c) => {
          if (c.slug !== slug) return {};
          const boards = withConcepts(c.boards, concepts, newId, beside);
          const made = beside && boards.find((b) => b.concept === beside.concept && !c.boards.includes(b));
          const same = boards.length === c.boards.length && boards.every((b) => c.boards.includes(b));
          if (same) return {};
          return {
            boards,
            active: made?.id ?? (boards.some((b) => b.id === c.active) ? c.active : null),
            view: made || c.fits ? fitted(boards, size.current) : c.view,
            removed: null,
          };
        }),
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
          const mine = c.boards.filter((b) => !b.concept);
          const boards = keepingConcepts(
            laidOut(variants, newId).map((b) => ({
              ...b,
              id: mine.find((had) => had.variant === b.variant && had.width === b.width)?.id ?? b.id,
            })),
            c.boards,
          );
          return { boards, view: fitted(boards, size.current), fresh: false };
        }),
      [edit],
    ),
    change: useCallback(
      (id: string, to: Partial<Rect>, key?: string) =>
        arrange((c) => ({ boards: changed(c.boards, id, to), fresh: false }), key),
      [arrange],
    ),
    /** Another size, by its name: an artboard that shows the whole page still does. */
    resize: useCallback(
      (id: string, to: Size) => arrange((c) => ({ boards: resized(c.boards, id, to), fresh: false })),
      [arrange],
    ),
    /** The whole page, or a single screen of it. */
    setWhole: useCallback(
      (id: string, whole: boolean) =>
        arrange((c) => ({ boards: shownWhole(c.boards, id, whole), fresh: false })),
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
      (at: Size, variant?: number, of?: string) =>
        arrange((c) => {
          const from = c.boards.find((b) => b.id === c.active);
          const concept = variant === undefined ? from?.concept : of;
          const board = added(
            c.boards,
            {
              id: newId(),
              variant: variant ?? from?.variant ?? 1,
              ...at,
              window: at.height,
              ...(concept ? { concept } : {}),
            },
            from,
          );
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
        arrange((c) => {
          const boards = keepingConcepts(laidOut(1, newId), c.boards);
          return { boards, view: fitted(boards, size.current), active: null, fresh: true, fits: true };
        }),
      [arrange],
    ),
  };
}
export type Boards = ReturnType<typeof useBoards>;
