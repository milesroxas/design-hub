// The deck being edited: what its files say, what the person changed since,
// and the saves that bring the two together. Each change is saved as it is
// made. When something else writes the files, theirs is taken as a step of the
// history, so one undo brings the person's own back.
import { useHashRoute } from '@kit/hooks';
import { materialsOf } from '@kit/Slide';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type DeckData,
  readDeck,
  type Slide,
  type SlideElement,
  slideAt,
  slideHash,
} from '../../../core/deck';
import {
  changed,
  type DeckDoc,
  findPart,
  type History,
  redone,
  setNote,
  started,
  undone,
} from '../../../core/deck-edit';
import { DECK_CHANGED, DECK_PATH, type DeckRead } from '../../../core/desktop';
import { askApp, tellSelected } from './app';
import { fromStudio } from './Comments';

/** How long after a change it is saved: a drag or a word is one write. */
const SAVE_MS = 400;

export type Saved = { state: 'saved' | 'saving' } | { state: 'failed'; why: string };
type Beside = Pick<DeckRead, 'title' | 'media' | 'mediaAt' | 'prototypes' | 'view'>;
export type Loaded = { beside: Beside; doc: DeckDoc; hash: string };

async function load(prototype: string): Promise<Loaded | { problems: string[] }> {
  const response = await fetch(`${DECK_PATH}?prototype=${prototype}`);
  if (!response.ok) return { problems: ['There is no presentation at this address.'] };
  const { deck, notes, hash, studio, ...beside } = (await response.json()) as DeckRead;
  // Before the editor is drawn, so the comments are asked for once, in the right place.
  fromStudio(studio);
  const read = readDeck(deck);
  return 'problems' in read ? read : { beside, doc: { deck: read.deck, notes }, hash };
}

/** The deck's files, read at the start and again whenever they change. */
export function useLoaded(prototype: string) {
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const read = useCallback(() => load(prototype).then(setLoaded), [prototype]);
  useEffect(() => {
    void read();
    const heard = (said: { prototype: string }) => said.prototype === prototype && void read();
    import.meta.hot?.on(DECK_CHANGED, heard);
    return () => import.meta.hot?.off(DECK_CHANGED, heard);
  }, [prototype, read]);
  return { loaded, read };
}

/** Keeps the files at what `doc` says, one write at a time. */
function useSaves(prototype: string, doc: DeckDoc, loaded: Loaded, again: () => Promise<void>) {
  const [saved, setSaved] = useState<Saved>({ state: 'saved' });
  // What the files say, as far as this editor knows: the hash of them, and the deck it is of.
  const disk = useRef({ hash: loaded.hash, doc: loaded.doc });
  const now = useRef(doc);
  now.current = doc;
  const busy = useRef(false);

  const save = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    while (now.current !== disk.current.doc) {
      setSaved({ state: 'saving' });
      const sent = now.current;
      const done = await askApp({
        do: 'save',
        prototype,
        from: disk.current.hash,
        deck: sent.deck,
        notes: sent.notes,
      });
      if (!done.ok) {
        busy.current = false;
        setSaved({ state: 'failed', why: done.error });
        // Something else wrote first: its deck comes in, over the one on screen.
        return again();
      }
      disk.current = { hash: String(done.hash), doc: sent };
    }
    busy.current = false;
    setSaved({ state: 'saved' });
  }, [prototype, again]);

  useEffect(() => {
    if (doc === disk.current.doc) return;
    setSaved({ state: 'saving' });
    const timer = setTimeout(save, SAVE_MS);
    return () => clearTimeout(timer);
  }, [doc, save]);
  // The person left for the chat or another page: what they did last does not wait.
  useEffect(() => {
    const left = () => void save();
    addEventListener('blur', left);
    return () => removeEventListener('blur', left);
  }, [save]);

  return { saved, setSaved, disk, busy, save };
}

export type View = 'canvas' | 'docs';

/** What is selected and still there. The app is told, for Claude. */
function useSelection(prototype: string, deck: DeckData, slide: Slide, selected: readonly string[]) {
  // What an undo took away is no longer selected.
  const kept = useMemo(() => selected.filter((id) => findPart(deck, id)), [selected, deck]);
  const elements = useMemo(
    () => slide.elements.filter((e): e is SlideElement => kept.includes(e.id)),
    [slide, kept],
  );
  useEffect(() => {
    tellSelected(noteOf(prototype, deck, kept));
  }, [prototype, deck, kept]);
  useEffect(() => () => void tellSelected(null), []);
  return { kept, elements };
}

function useMaterials(deck: DeckData, loaded: Loaded) {
  const { media, mediaAt } = loaded.beside;
  return useMemo(
    () =>
      materialsOf(deck, Object.fromEntries(media.map((name) => [name, mediaAt + encodeURIComponent(name)]))),
    [deck, media, mediaAt],
  );
}

export function useEditor(prototype: string, loaded: Loaded, again: () => Promise<void>) {
  const [history, setHistory] = useState<History>(() => started(loaded.doc));
  const { hash, go } = useHashRoute('');
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [from, setFrom] = useState(false);
  const doc = history.now;
  const { deck } = doc;
  const now = useRef(doc);
  now.current = doc;
  const { saved, setSaved, disk, busy, save } = useSaves(prototype, doc, loaded, again);

  // The files said something this editor did not write.
  useEffect(() => {
    if (busy.current || loaded.hash === disk.current.hash) return;
    disk.current = { hash: loaded.hash, doc: loaded.doc };
    setHistory((had) => changed(had, loaded.doc));
    setSaved({ state: 'saved' });
    setFrom(true);
  }, [loaded, disk, busy, setSaved]);

  const slide = deck.slides[slideAt(deck, hash)];
  const open = useCallback(
    (id: string) => {
      setSelected([]);
      go(slideHash(id));
    },
    [go],
  );

  /** Makes a change. The same `key` twice in a row is one step to undo. */
  const change = useCallback((to: (doc: DeckDoc) => DeckDoc, key?: string) => {
    setFrom(false);
    setHistory((had) => changed(had, to(had.now), key));
  }, []);
  const step = useCallback((to: (history: History) => History | null) => {
    setFrom(false);
    setHistory((had) => to(had) ?? had);
  }, []);

  const frame = useRef<HTMLDivElement>(null);
  const { kept, elements } = useSelection(prototype, deck, slide, selected);
  const materials = useMaterials(deck, loaded);

  return {
    prototype,
    ...loaded.beside,
    doc,
    /** The deck as it is by the time something slow is done. */
    latest: () => now.current,
    deck,
    slide,
    materials,
    open,
    selected: kept,
    /** The selected elements that have a place of their own on the slide. */
    elements,
    select: setSelected,
    /** The slide on the canvas, where what is drawn is measured (shown.ts). */
    frame,
    change,
    undo: history.past.length ? () => step(undone) : null,
    redo: history.next.length ? () => step(redone) : null,
    note: (text: string) => change((d) => setNote(d, slide.id, text), `note ${slide.id}`),
    saved,
    save,
    /** The deck on screen just came from the files: something other than this editor changed it. */
    fromOutside: from,
    seenOutside: () => setFrom(false),
  };
}
export type Editor = ReturnType<typeof useEditor>;

/** What Claude is told of the selection, and the names the chat shows for it. */
function noteOf(prototype: string, deck: DeckData, ids: readonly string[]) {
  const found = ids.flatMap((id) => findPart(deck, id) ?? []);
  if (!found.length) return null;
  const lines = found.map(({ part, slide }) => `- \`${part.id}\` (${part.type}) on slide \`${slide.id}\``);
  return {
    labels: found.map(({ part }) => part.id),
    note: `Selected in the presentation \`prototypes/${prototype}/deck.json\` (miles-deck):\n${lines.join('\n')}`,
  };
}
