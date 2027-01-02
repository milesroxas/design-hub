// What the person does on the canvas: which elements are picked, what they changed by hand,
// and how it is kept. It holds the state the canvas, the inspector and the composer share,
// and keeps the pages in step with it over the bridge.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, words } from './api.ts';
import { type Followed, followed } from './canvas/follow.ts';
import { draftsIn, NO_STEPS, redrafted, stepped } from './canvas/history.ts';
import type { Boards } from './canvas/useBoards.ts';
import type { Box, PageState, Picked, Tell, Token } from './contract.ts';
import { type Draft, keepPlan, previewsFor, withDraft, wordsDraft } from './inspect/drafts.ts';
import type { Selected } from './screen.ts';
import type { Bridge } from './useBridge.ts';
import type { Asked } from './useChats.ts';

/** The frame of the prototype's own page, and of a guide, beside the artboards' ids. */
export const GUIDE = 'guide';
export const PAGE = 'page';
/** How long the page has to show a kept change before its preview goes anyway. */
const SHOWN_MS = 1500;
/** How long what Claude just changed stays outlined. */
const TOUCHED_MS = 1800;

export type Tool = 'select' | 'use';
const NO_DRAFTS: Draft[] = [];
type Seek = { id: string; source: string };

/** `studio`: the project is in one, whose comments its page shows. */
export function useStage(boards: Boards, bridge: Bridge, chat: Asked, studio: boolean) {
  const { canvas, latest, histories, setHistory, record, put } = boards;
  const [tool, setTool] = useState<Tool>('select');
  const [pages, setPages] = useState<Record<string, PageState>>({});
  const [tokens, setTokens] = useState<Token[]>([]);
  const [selected, setSelected] = useState<Selected[]>([]);
  const [boxes, setBoxes] = useState<Record<string, Record<number, Box | null>>>({});
  // Each prototype's own: another one on the canvas loses none of them.
  const [allDrafts, setAllDrafts] = useState<Record<string, Draft[]>>({});
  const latestDrafts = useRef(allDrafts);
  const slug = canvas?.slug ?? '';
  const drafts = allDrafts[slug] ?? NO_DRAFTS;
  const setDrafts = useCallback(
    (to: (had: Draft[]) => Draft[]) => {
      const all = latestDrafts.current;
      latestDrafts.current = { ...all, [slug]: to(all[slug] ?? NO_DRAFTS) };
      setAllDrafts(latestDrafts.current);
    },
    [slug],
  );
  /** A change to the drafts that is a step to undo. */
  const redraft = useCallback(
    (to: (had: Draft[]) => Draft[], key?: string) => {
      const was = latestDrafts.current[slug] ?? NO_DRAFTS;
      setDrafts(to);
      record(slug, { drafts: was }, { drafts: latestDrafts.current[slug] }, key);
    },
    [slug, setDrafts, record],
  );
  /** The concept an artboard shows, and an element picked on it. */
  const conceptOf = useCallback(
    (id: string) => latest.current?.boards.find((b) => b.id === id)?.concept,
    [latest],
  );
  const on = useCallback(
    (board: string, picked: Picked): Selected => ({ board, concept: conceptOf(board), picked }),
    [conceptOf],
  );
  const [pointed, setPointed] = useState<number | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [touched, setTouched] = useState<Record<string, Box[]>>({});
  const [keeping, setKeeping] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState<readonly string[]>([]);
  /** Whether the comments show over the prototype's own page. */
  const [comments, setComments] = useState(false);

  // What the message handler reads: it is one function for the life of the project.
  const now = useRef({ selected, drafts, running: chat.running, pages, comments });
  now.current = { selected, drafts, running: chat.running, pages, comments };
  /** The element being typed over: the words come back after it may be let go of. */
  const typed = useRef<Selected | null>(null);
  const seek = useRef<Seek | null>(null);
  const onRead = useRef<(() => void) | null>(null);

  const flash = useCallback((id: string, marks: Box[]) => {
    setTouched((had) => ({ ...had, [id]: marks }));
    setTimeout(
      () =>
        setTouched((had) => {
          if (had[id] !== marks) return had;
          const { [id]: _, ...rest } = had;
          return rest;
        }),
      TOUCHED_MS,
    );
  }, []);

  const seekIn = useCallback(
    async ({ id, source }: Seek) => {
      const found = await bridge.find(id, { src: source, scroll: true });
      if (!found) return;
      seek.current = null;
      flash(id, [found.box]);
    },
    [bridge, flash],
  );

  /** A page (re)loaded: it knows no number it gave out before, and shows its harness again. */
  const restore = useCallback(
    async (id: string) => {
      const { selected, drafts } = now.current;
      bridge.tell(id, { ask: 'harness', show: false, comments: id === PAGE && now.current.comments, studio });
      const mine = selected.filter((s) => s.board === id);
      const again = new Map<number, Picked | null>();
      for (const { picked } of mine) {
        const { src, selector, ref } = picked;
        again.set(ref, await bridge.find(id, { selector, ...(src ? { src } : {}) }));
      }
      setSelected((had) =>
        had.flatMap((s) => {
          if (s.board !== id || !again.has(s.picked.ref)) return [s];
          const picked = again.get(s.picked.ref);
          return picked ? [on(id, picked)] : [];
        }),
      );
      // Those a step back or forward brings again name the page's elements too.
      const steps = draftsIn(histories.current[slug] ?? NO_STEPS);
      const finds = new Map(
        [...drafts, ...steps].filter((d) => d.board === id).map((d) => [JSON.stringify(d.find), d.find]),
      );
      const refs = new Map(
        await Promise.all(
          [...finds].map(async ([key, find]) => [key, (await bridge.find(id, find))?.ref ?? 0] as const),
        ),
      );
      const renamed = (had: Draft[]) =>
        had.map((d) => (d.board === id ? { ...d, ref: refs.get(JSON.stringify(d.find)) ?? d.ref } : d));
      // The page shows them again once they name its new elements.
      setDrafts(renamed);
      setHistory(slug, (history) => redrafted(history, renamed));
    },
    [bridge, slug, histories, setHistory, setDrafts, studio, on],
  );

  const { sized, shows } = boards;
  const onTell = useCallback(
    (id: string, said: Tell) => {
      switch (said.tell) {
        case 'ready': {
          setReady((had) => [...had.filter((one) => one !== id), id]);
          void restore(id);
          if (seek.current?.id === id) void seekIn(seek.current);
          return;
        }
        case 'state': {
          const had = now.current.pages[id];
          // The person changed the variant in the page itself: its artboard is that variant's now.
          if (id !== PAGE && had && had.variants.length > 0 && had.variant !== said.state.variant)
            shows(id, said.state.variant);
          setPages((had) => ({ ...had, [id]: said.state }));
          // The page draws its picker a moment after it loads; one with none says so by then.
          if (id !== PAGE && said.state.variants.length > 1) sized(said.state.variants.length);
          return;
        }
        case 'tokens':
          return setTokens(said.tokens);
        case 'boxes':
          return setBoxes((had) => ({ ...had, [id]: said.boxes }));
        case 'read':
          onRead.current?.();
          return setSelected((had) =>
            had.map((s) => {
              const again = s.board === id && said.picked.find((p) => p.ref === s.picked.ref);
              return again ? on(id, again) : s;
            }),
          );
        case 'typed': {
          setTyping(null);
          window.focus();
          const over = typed.current;
          typed.current = null;
          const from = over?.picked.text?.value;
          if (over && from !== undefined && said.to !== null)
            redraft((had) => withDraft(had, wordsDraft(over, from, said.to ?? from)));
          return;
        }
        case 'key':
          // As if it was pressed in the window.
          dispatchEvent(new KeyboardEvent('keydown', { key: said.key, metaKey: said.meta }));
          return;
        case 'touched':
          if (now.current.running) flash(id, said.boxes);
      }
    },
    [restore, seekIn, sized, shows, flash, redraft, on],
  );

  // Another prototype's canvas: nothing of the last one is picked.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the prototype changes
  useEffect(() => {
    setSelected([]);
    setBoxes({});
    setTyping(null);
    setFailed(null);
  }, [slug]);

  // The pages say where the picked elements are, each time one moves.
  const tracked = useRef<string[]>([]);
  useEffect(() => {
    const on = [...new Set(selected.map((s) => s.board))];
    for (const id of new Set([...tracked.current, ...on]))
      bridge.tell(id, {
        ask: 'track',
        refs: selected.filter((s) => s.board === id).map((s) => s.picked.ref),
      });
    tracked.current = on;
  }, [selected, bridge]);

  // Every page shows what is not kept yet.
  useEffect(() => {
    for (const id of ready)
      bridge.tell(id, { ask: 'preview', previews: previewsFor(id, drafts, conceptOf(id)) });
  }, [drafts, ready, bridge, conceptOf]);

  // An artboard as tall as its whole page: the page still has the window it had.
  const laid = canvas?.boards;
  useEffect(() => {
    for (const { id, window } of laid ?? [])
      if (ready.includes(id)) bridge.tell(id, { ask: 'window', height: window ?? null });
  }, [laid, ready, bridge]);

  // And its own height is the page's, whenever that changes.
  const { follow } = boards;
  const follows = useRef<Record<string, Followed | undefined>>({});
  useEffect(() => {
    for (const board of laid ?? []) {
      const page = pages[board.id];
      if (!page) continue;
      const to = followed(board, page, follows.current[board.id], Date.now());
      follows.current[board.id] = to.had;
      if (to.height !== null) follow(board.id, to.height);
    }
  }, [laid, pages, follow]);

  useEffect(
    () => bridge.tell(PAGE, { ask: 'harness', show: false, comments, studio }),
    [comments, studio, bridge],
  );

  const { activate } = boards;
  const pick = useCallback(
    async (id: string, x: number, y: number, more: boolean) => {
      activate(id);
      const picked = await bridge.pick(id, x, y);
      setSelected((had) => {
        if (!picked) return more ? had : [];
        if (!more) return [on(id, picked)];
        const same = (s: Selected) => s.board === id && s.picked.ref === picked.ref;
        return had.some(same) ? had.filter((s) => !same(s)) : [...had, on(id, picked)];
      });
      return picked;
    },
    [bridge, activate, on],
  );

  const pickParent = useCallback(async () => {
    const [one, ...more] = now.current.selected;
    if (!one || more.length > 0) return;
    const parent = one.picked.selector.split(' > ').slice(0, -1).join(' > ');
    // The page itself is no element to pick.
    if (!parent || parent === 'body' || parent === '#root') return;
    const picked = await bridge.find(one.board, { selector: parent });
    if (picked) setSelected([on(one.board, picked)]);
  }, [bridge, on]);

  const type = useCallback(
    async (id: string, x: number, y: number) => {
      const picked = await pick(id, x, y, false);
      if (!picked?.text) return;
      typed.current = on(id, picked);
      setTyping(id);
      bridge.tell(id, { ask: 'type', ref: picked.ref });
    },
    [bridge, pick, on],
  );

  const clear = useCallback(() => setSelected([]), []);

  const send = useCallback(
    (text: string) =>
      call('chat_send', {
        chat: chat.id,
        text,
        images: [],
        model: chat.model,
        effort: chat.effort,
        selection: null,
      }),
    [chat.id, chat.model, chat.effort],
  );

  /** Run something that can be refused, and say why it was. */
  const attempt = useCallback(async (does: () => Promise<unknown>) => {
    setKeeping(true);
    setFailed(null);
    try {
      await does();
    } catch (why) {
      setFailed(words(why));
    } finally {
      setKeeping(false);
    }
  }, []);

  const keep = useCallback(
    () =>
      attempt(async () => {
        const plan = keepPlan(drafts);
        if (plan.edits.length > 0) {
          // The page reads its source again before the preview goes, so nothing flickers back.
          const shown = new Promise<void>((done) => {
            onRead.current = done;
          });
          await call('keep_edits', { chat: chat.id, edits: plan.edits, said: plan.said });
          await Promise.race([shown, new Promise((done) => setTimeout(done, SHOWN_MS))]);
          onRead.current = null;
          setDrafts((had) => had.filter((d) => keepPlan([d]).ask !== null || !drafts.includes(d)));
          setHistory(slug, (history) => redrafted(history, null));
        }
        if (plan.ask) {
          await send(plan.ask);
          setDrafts((had) => had.filter((d) => !drafts.includes(d)));
          setHistory(slug, (history) => redrafted(history, null));
        }
      }),
    [attempt, chat.id, drafts, send, setDrafts, slug, setHistory],
  );

  /** One step back (`past`) or forward (`next`) through what the person did on this canvas. */
  const step = (to: 'past' | 'next') => {
    const on = latest.current;
    if (!on || on.slug !== slug || keeping) return;
    const now = { boards: on.boards, drafts: latestDrafts.current[slug] ?? NO_DRAFTS };
    const went = stepped(histories.current[slug] ?? NO_STEPS, now, to);
    if (!went) return;
    setHistory(slug, () => went.history);
    const had = went.step;
    if ('drafts' in had) return setDrafts(() => had.drafts);
    put(had.boards);
    // What it took away is no longer selected.
    setSelected((all) => all.filter((s) => had.boards.some((b) => b.id === s.board)));
  };

  // Back to selecting: the keys are the window's again, not the page's last used.
  useEffect(() => {
    if (tool === 'select' && document.activeElement instanceof HTMLIFrameElement)
      document.activeElement.blur();
  }, [tool]);

  return {
    tool,
    setTool,
    pages,
    tokens,
    selected,
    boxes,
    drafts,
    typing,
    touched,
    comments,
    setComments,
    /** The selected element whose chip the person points at. */
    pointed: pointed === null ? null : (selected[pointed] ?? null),
    setPointed,
    keeping,
    failed,
    onTell,
    pick,
    pickParent,
    type,
    clear,
    unpick: useCallback((n: number) => setSelected((had) => had.filter((_, at) => at !== n)), []),
    draft: useCallback(
      (one: Draft) => {
        setFailed(null);
        redraft((had) => withDraft(had, one), one.key);
      },
      [redraft],
    ),
    undraft: useCallback((key: string) => redraft((had) => had.filter((d) => d.key !== key), key), [redraft]),
    discard: useCallback(() => {
      redraft(() => []);
      setFailed(null);
    }, [redraft]),
    keep,
    undo: () => step('past'),
    redo: () => step('next'),
    ask: useCallback((text: string) => attempt(() => send(text)), [attempt, send]),
    setDial: useCallback(
      (id: string, panel: string, path: string, value: unknown) => {
        bridge.tell(id, { ask: 'dial', panel, path, value });
        // At once: a slider under the pointer does not wait for the page to say it back.
        setPages((had) => {
          const page = had[id];
          if (!page) return had;
          const dials = { ...page.dials, [panel]: { ...page.dials[panel], [path]: value } };
          return { ...had, [id]: { ...page, dials } };
        });
      },
      [bridge],
    ),
    pressDial: useCallback(
      (id: string, panel: string, path: string) => bridge.tell(id, { ask: 'press', panel, path }),
      [bridge],
    ),
    resetDials: useCallback((id: string) => bridge.tell(id, { ask: 'reset-dials' }), [bridge]),
    /** Bring the element a source line wrote into view, now or once its page has loaded. */
    seek: useCallback(
      (id: string, source: string) => {
        // A page that is not there yet looks once it is.
        seek.current = { id, source };
        if (ready.includes(id)) void seekIn(seek.current);
      },
      [ready, seekIn],
    ),
  };
}
export type Stage = ReturnType<typeof useStage>;
