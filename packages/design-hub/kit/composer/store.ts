// What the composer knows: the website's list, the page that is open with every
// take of it, and where someone is in it. It saves into the project as they work.
import { useSyncExternalStore } from 'react';
import { cmsData, drawData, mediaPaths, pageMedia } from '../../core/composer/handoff.ts';
import { type Data, freshIds, getPath, newId, setPath } from '../../core/composer/paths.ts';
import {
  type FromSite,
  type ListedCollection,
  type Media,
  type Option,
  PAGE,
  type PageId,
  type PageItem,
  type Spot,
} from '../../core/composer/protocol.ts';
import {
  type Added,
  type Composition,
  fileName,
  keyOf,
  type Saved,
  type Take,
} from '../../core/composer/saved.ts';
import {
  blankPage,
  blankRow,
  collectionOf,
  isNewFile,
  isShown,
  kidsOf,
  type MediaRef,
  newBlock,
  type Parts,
  type Site,
  siteFrom,
  swap,
} from '../../core/composer/site.ts';
import * as tree from '../../core/composer/tree.ts';
import { pathOfWords } from '../../core/composer/words.ts';
import { toast } from '../ui/Toast';
import { ask, tell } from './link';
import { keepFile, listSaved, readFile, readSaved, writeSaved } from './project';

export type { Place } from '../../core/composer/tree.ts';
export type Drag =
  | { kind: 'new'; type: string }
  | { kind: 'move'; id: string }
  | { kind: 'media'; ref: MediaRef };
type Doc = { takes: Take[]; active: string };
type Open = Composition['page'] & { key: string };
type File = Media & Added & { blob: Blob };
type Saving = 'kept' | 'waiting' | 'failed' | 'behind';

type State = {
  site: Site | null;
  /** Why the last drawing failed, in the website's words. */
  problem: string | null;
  pages: PageItem[];
  saved: Saved[];
  open: Open | null;
  doc: Doc | null;
  files: Record<string, File>;
  media: ReadonlyMap<PageId, Media>;
  options: Record<string, Option[]>;
  selected: string | null;
  /** Blocks folded in Layers. */
  closed: string[];
  /** The field to put the cursor in, after a click on the page's own words. */
  focus: string | null;
  drag: Drag | null;
  /** Where what is being dragged would land on the page. */
  spot: Spot | null;
  saving: Saving;
  canUndo: boolean;
  canRedo: boolean;
};

let state: State = {
  site: null,
  problem: null,
  pages: [],
  saved: [],
  open: null,
  doc: null,
  files: {},
  media: new Map(),
  options: {},
  selected: null,
  closed: [],
  focus: null,
  drag: null,
  spot: null,
  saving: 'kept',
  canUndo: false,
  canRedo: false,
};
let prototype = '';
let past: Doc[] = [];
let future: Doc[] = [];
let lastEdit = { key: '', at: 0 };
/** Of each swapped block, the parts its type has no place for. */
const kept = new Map<string, Parts>();
const listeners = new Set<() => void>();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const readState = () => state;
export const useStore = () => useSyncExternalStore(subscribe, readState);

/** The open page with everything needed to read it; null until the website has answered and a page is open. */
export type Work = { take: Take; data: Data; at: tree.Tree; collection: ListedCollection; site: Site };
export function workOf({ site, open, doc }: State): Work | null {
  const collection = site && open && collectionOf(site, open.collection);
  const take = doc?.takes.find((t) => t.id === doc.active) ?? doc?.takes[0];
  return site && collection && take
    ? { take, data: take.data, at: { site, collection }, collection, site }
    : null;
}
const current = () => workOf(state);

function set(patch: Partial<State>) {
  const was = state.selected;
  state = { ...state, ...patch };
  const work = state.selected !== was && current();
  // What gets selected is always visible in Layers.
  const parent = work && tree.find(work.at, work.data, state.selected)?.parent;
  if (parent && state.closed.includes(parent))
    state = { ...state, closed: state.closed.filter((id) => id !== parent) };
  for (const fn of listeners) fn();
}

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---- Saving

let hash = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> | null = null;

const titleOf = (work: Work) => String(getPath(work.data, work.collection.title) || '').trim() || 'Untitled';

function composition(): Composition | null {
  const work = current();
  if (!state.open || !state.doc || !work) return null;
  const { key: _, ...page } = state.open;
  const files = Object.entries(state.files).map(([name, { kind, alt, w, h }]) => [name, { kind, alt, w, h }]);
  return {
    format: 'composer/1',
    page: { ...page, title: titleOf(work) },
    ...state.doc,
    files: Object.fromEntries(files),
  };
}

/** Why a page was not written, with the one thing to do about it. */
function notWritten(error: unknown, key: string) {
  const behind = (error as { status?: number }).status === 409;
  set({ saving: behind ? 'behind' : 'failed' });
  const action = behind
    ? { label: 'Open the newer one', onClick: () => void openSaved(key) }
    : { label: 'Try again', onClick: () => void saveNow() };
  toast(problemOf(error), { kind: 'error', duration: 12_000, action });
}

function written(key: string, page: Composition['page'], doc: Doc | null) {
  const saved = [{ ...page, key, at: Date.now() }, ...state.saved.filter((s) => s.key !== key)];
  if (state.doc === doc) return set({ saving: 'kept', saved });
  set({ saved });
  saveSoon();
}

async function write() {
  const { doc, open, saving } = state;
  const text = composition();
  if (!open || !text || saving !== 'waiting') return;
  const still = () => state.open?.key === open.key;
  try {
    const answer = await writeSaved(prototype, open.key, hash, text);
    if (!still()) return;
    hash = answer.hash;
    written(open.key, text.page, doc);
  } catch (error) {
    if (still()) notWritten(error, open.key);
  }
}

/** One write at a time, each of the newest page. */
export async function saveNow(): Promise<void> {
  clearTimeout(timer);
  if (state.saving === 'kept' || state.saving === 'behind') return;
  state = { ...state, saving: 'waiting' };
  while (writing) await writing;
  writing = write().finally(() => {
    writing = null;
  });
  await writing;
}

function saveSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => void saveNow(), 600);
}

/** Something to keep. A page that is behind the project's own copy stays unsaved until one of them is chosen. */
function changed(patch: Partial<State>) {
  const behind = state.saving === 'behind';
  set({ ...patch, saving: behind ? 'behind' : 'waiting' });
  if (!behind) saveSoon();
}

// ---- The page's history

function commit(doc: Doc, key = '', more: Partial<State> = {}) {
  if (!state.doc) return;
  const now = Date.now();
  // Typing in one field is one step back, not one per letter.
  const same = key !== '' && key === lastEdit.key && now - lastEdit.at < 1000;
  if (!same) past = [...past.slice(-99), state.doc];
  lastEdit = { key, at: now };
  future = [];
  changed({ ...more, doc, canUndo: true, canRedo: false });
  void learnMedia();
}

function commitData(data: Data, key?: string, more?: Partial<State>) {
  const { doc } = state;
  const work = current();
  if (!doc || !work || data === work.data) return;
  const takes = doc.takes.map((t) => (t.id === work.take.id ? { ...t, data } : t));
  commit({ ...doc, takes }, key, more);
}

function travel(from: Doc[], to: Doc[]) {
  const doc = from.pop();
  if (!doc || !state.doc) return;
  to.push(state.doc);
  lastEdit = { key: '', at: 0 };
  changed({ doc, canUndo: past.length > 0, canRedo: future.length > 0 });
  const work = current();
  if (state.selected !== PAGE && work && !tree.find(work.at, work.data, state.selected))
    set({ selected: null });
}

// ---- Opening a page

/** The page named in the address, so a reload opens the same one. */
const remember = (key: string) => history.replaceState(null, '', `#${key}`);

async function show(open: Open, doc: Doc, more: Partial<State>, from: string) {
  past = [];
  future = [];
  kept.clear();
  hash = from;
  remember(open.key);
  for (const file of Object.values(state.files)) URL.revokeObjectURL(file.src);
  // The website has them before it is asked to draw a page with them.
  for (const file of Object.values(more.files ?? {})) sendFile(file);
  set({
    files: {},
    ...more,
    open,
    doc,
    selected: null,
    closed: [],
    focus: null,
    problem: null,
    saving: 'kept',
    canUndo: false,
    canRedo: false,
  });
  await learnMedia();
}

async function loadFile([name, added]: [string, Added]): Promise<File[]> {
  const blob = await readFile(prototype, name).catch(() => null);
  return blob ? [{ ...added, id: name, name, src: URL.createObjectURL(blob), blob }] : [];
}

const firstTake = (data: Data, base: Data | null): Doc => {
  const id = newId();
  return { takes: [{ id, name: 'A', data, base }], active: id };
};

/** Leaves the open page only once it is kept; a page that is behind is left as it is on disk. */
async function leave(): Promise<boolean> {
  await saveNow();
  return state.saving !== 'failed';
}

async function openSaved(key: string) {
  const { composition: found, hash: from } = await readSaved(prototype, key);
  const { page, takes, active, files } = found;
  const loaded = (await Promise.all(Object.entries(files).map(loadFile))).flat();
  if (loaded.length < Object.keys(files).length)
    toast('A file added to this page is no longer in the project.');
  await show(
    { ...page, key },
    { takes, active },
    { files: Object.fromEntries(loaded.map((f) => [f.name, f])) },
    from,
  );
}

async function openFromCms(collection: string, id: PageId) {
  const data = await ask('page', { collection, id });
  const title = state.pages.find((p) => p.collection === collection && p.id === id)?.title ?? '';
  await show({ collection, id, title, key: keyOf(collection, id, '') }, firstTake(data, data), {}, '');
}

async function carefully(work: () => Promise<void>) {
  try {
    if (await leave()) await work();
  } catch (error) {
    toast(problemOf(error), { kind: 'error' });
  }
}

/** The page the address names, else the one worked on last. */
async function openFirst() {
  const named = location.hash.slice(1);
  const page = state.pages.find((p) => keyOf(p.collection, p.id, '') === named);
  if (state.saved.some((s) => s.key === named)) await openSaved(named);
  else if (page) await openFromCms(page.collection, page.id);
  else if (state.saved[0]) await openSaved(state.saved[0].key);
}

// ---- The website

async function learnMedia() {
  const work = current();
  if (!work) return;
  const refs = pageMedia(work.at, work.data);
  const ids = refs.filter((ref): ref is PageId => ref != null && !isNewFile(ref) && !state.media.has(ref));
  if (ids.length) learned(await ask('mediaById', { ids: [...new Set(ids)] }).catch(() => []));
}

export const learned = (items: Media[]) => {
  if (items.length) set({ media: new Map([...state.media, ...items.map((m) => [m.id, m] as const)]) });
};

export const mediaOf = (ref: MediaRef): Media | null => {
  if (ref == null) return null;
  return isNewFile(ref) ? (state.files[ref.file] ?? null) : (state.media.get(ref) ?? null);
};

async function ready(message: Extract<FromSite, { type: 'ready' }>) {
  const first = !state.site;
  for (const file of Object.values(state.files)) sendFile(file);
  const pages = await ask('pages', {}).catch((error) => {
    toast(problemOf(error), { kind: 'error' });
    return state.pages;
  });
  set({ site: siteFrom(message), pages });
  await (first ? openFirst() : learnMedia()).catch((error) => toast(problemOf(error), { kind: 'error' }));
}

const sendFile = ({ name, blob, w, h, alt }: File) => tell({ type: 'file', name, blob, w, h, alt });

let version = 0;
/** Sends the page to be drawn, as the CMS would hold it. */
export function drawPage({ at, data, collection }: Work) {
  version += 1;
  tell({
    type: 'page',
    version,
    collection: collection.slug,
    id: state.open?.id ?? null,
    data: drawData(at, data),
  });
}

/** A second click on the selected thing says which words: the field that holds them opens. */
function clicked({ id, words }: Extract<FromSite, { type: 'select' }>) {
  const work = current();
  if (!work) return;
  const owner = words && id ? owned(work, id) : null;
  const focus = owner && words ? pathOfWords(owner.fields, owner.data, words, owner.nested) : null;
  actions.select(id, focus);
}

const UNMARKED =
  'The website drew another number of elements than this page has blocks, so they cannot be clicked. Ask Claude to check marks.ts in its compose folder.';

function drawn(message: Extract<FromSite, { type: 'drawn' }>) {
  const problem = message.marked ? null : UNMARKED;
  if (message.version === version && problem !== state.problem) set({ problem });
}

export function hear(message: FromSite) {
  switch (message.type) {
    case 'ready':
      return void ready(message);
    case 'select':
      return clicked(message);
    case 'spot':
      return set({ spot: message.spot });
    case 'drawn':
      return drawn(message);
    case 'problem':
      return set({ problem: `The website could not draw this page: ${message.error}` });
    // The shortcuts work wherever the last click was.
    case 'key':
      window.dispatchEvent(new KeyboardEvent('keydown', message));
  }
}

// ---- Dragging onto the page

/** Where the page would take what is being dragged: the blocks it can go in, the page itself as PAGE. */
export function takers(): string[] {
  const { drag } = state;
  const work = current();
  if (!work || !drag || drag.kind === 'media') return [];
  const moved = drag.kind === 'move' ? tree.find(work.at, work.data, drag.id)?.block : null;
  const type = drag.kind === 'new' ? drag.type : (moved?.blockType ?? '');
  return [null, ...tree.allBlocks(work.at, work.data).map((f) => f.block.id)]
    .filter((id) => tree.takes(work.at, work.data, id, type))
    .map((id) => id ?? PAGE);
}

function placeOf(work: Work, { id, edge }: Spot): tree.Place {
  const at = tree.find(work.at, work.data, id);
  if (!at) return { parent: null, index: tree.layoutOf(work.at, work.data).length };
  if (edge === 'in') return { parent: at.block.id, index: kidsOf(work.site, at.block)?.length ?? 0 };
  return { parent: at.parent, index: at.index + (edge === 'bottom' ? 1 : 0) };
}

/** The fields and values of the block, or of the page itself. */
function owned(work: Work, id: string) {
  const at = tree.find(work.at, work.data, id);
  if (at)
    return {
      fields: work.site.specs.get(at.block.blockType)?.fields ?? [],
      data: at.block as Data,
      nested: Boolean(at.parent),
    };
  return id === PAGE ? { fields: work.collection.fields, data: work.data, nested: false } : null;
}

type Slot = { path: string; value: (ref: MediaRef) => unknown };

/** A new row for a picture, in the first list that holds pictures and has room. */
function rowSlot({ fields, data, nested }: NonNullable<ReturnType<typeof owned>>): Slot | null {
  for (const field of fields.filter((f) => f.kind === 'items' && isShown(f, data, nested))) {
    const media = field.fields?.find((f) => f.kind === 'media');
    const rows: Data[] = getPath(data, field.name) ?? [];
    if (media && rows.length < (field.max ?? Infinity))
      return { path: field.name, value: (ref) => [...rows, setPath(blankRow(field), media.name, ref)] };
  }
  return null;
}

/** The slot a picture goes in when none is pointed at: an empty one, a new row in a list, else the first. */
function slotFor(owner: NonNullable<ReturnType<typeof owned>>): Slot | null {
  const paths = mediaPaths(owner.fields, owner.data, owner.nested);
  const at = (path: string | undefined): Slot | null => (path ? { path, value: (ref) => ref } : null);
  return at(paths.find((path) => getPath(owner.data, path) == null)) ?? rowSlot(owner) ?? at(paths[0]);
}

/** The picture pointed at, when the page shows as many as these fields hold. */
function pointedAt(
  { fields, data, nested }: NonNullable<ReturnType<typeof owned>>,
  picture: Spot['picture'],
) {
  const filled = mediaPaths(fields, data, nested).filter((path) => getPath(data, path) != null);
  return picture?.of === filled.length ? filled[picture.index] : null;
}

// ---- Files

function measure(src: string, kind: Media['kind']): Promise<{ w?: number; h?: number }> {
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'image' ? 'img' : 'video');
    el.onerror = () => resolve({});
    if (el instanceof HTMLImageElement)
      el.onload = () => resolve({ w: el.naturalWidth, h: el.naturalHeight });
    else el.onloadedmetadata = () => resolve({ w: el.videoWidth, h: el.videoHeight });
    el.src = src;
  });
}

/** Keeps pictures and videos in the project, and lends them to the page until the CMS has them. */
export async function addFiles(list: Iterable<globalThis.File>): Promise<MediaRef[]> {
  const taken = new Set(Object.keys(state.files));
  const added: File[] = [];
  for (const blob of list) {
    const kind = blob.type.startsWith('video') ? 'video' : 'image';
    const name = fileName(blob.name, taken);
    if (!name) {
      toast(`${blob.name} is not a picture or video a page can show.`);
      continue;
    }
    taken.add(name);
    try {
      await keepFile(prototype, name, blob);
      const src = URL.createObjectURL(blob);
      added.push({ id: name, name, src, kind, alt: '', blob, ...(await measure(src, kind)) });
    } catch (error) {
      toast(problemOf(error), { kind: 'error' });
    }
  }
  if (!added.length) return [];
  changed({ files: { ...state.files, ...Object.fromEntries(added.map((f) => [f.name, f])) } });
  for (const file of added) sendFile(file);
  return added.map((f) => ({ file: f.name }));
}

const nextName = (takes: Take[]) => {
  const used = new Set(takes.map((t) => t.name));
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? String(takes.length + 1);
};

export const actions = {
  async start(slug: string) {
    prototype = slug;
    try {
      set({ saved: await listSaved(slug) });
    } catch (error) {
      toast(problemOf(error), { kind: 'error' });
    }
  },
  openSaved: (key: string) => carefully(() => openSaved(key)),
  openPage: (collection: string, id: PageId) => carefully(() => openFromCms(collection, id)),
  openNew: (collection: ListedCollection) =>
    carefully(() => {
      const key = keyOf(collection.slug, null, newId().slice(0, 8));
      return show(
        { collection: collection.slug, id: null, title: '', key },
        firstTake(blankPage(collection), null),
        {},
        '',
      );
    }),
  /** Reads the page from the CMS again, as a take of its own: nothing composed here is lost. */
  async readAgain() {
    const { open, doc } = state;
    if (!open || open.id === null || !doc) return;
    try {
      const data = await ask('page', { collection: open.collection, id: open.id });
      const take = { id: newId(), name: nextName(doc.takes), data, base: data };
      commit({ takes: [...doc.takes, take], active: take.id }, '', { selected: null });
    } catch (error) {
      toast(problemOf(error), { kind: 'error' });
    }
  },

  select: (selected: string | null, focus: string | null = null) => set({ selected, focus }),
  fold: (ids: string[], closed: boolean) =>
    set({ closed: [...state.closed.filter((id) => !ids.includes(id)), ...(closed ? ids : [])] }),
  focused: () => set({ focus: null }),
  startDrag: (drag: Drag | null) => set({ drag, spot: null }),
  undo: () => travel(past, future),
  redo: () => travel(future, past),

  /** `id` is a block's, or PAGE for the page's own fields. */
  edit(id: string, path: string, value: unknown) {
    const work = current();
    const at = work && tree.find(work.at, work.data, id);
    if (!work) return;
    if (at) commitData(tree.replace(work.at, work.data, id, setPath(at.block, path, value)), `${id}.${path}`);
    else if (id === PAGE) commitData(setPath(work.data, path, value), `${id}.${path}`);
  },
  giveMedia(id: string | null, ref: MediaRef) {
    const work = current();
    const owner = work && id && owned(work, id);
    if (!owner || !id) return toast('Select something with pictures first.');
    const slot = slotFor(owner);
    if (!slot) return toast('That has no place for a picture.');
    actions.edit(id, slot.path, slot.value(ref));
  },
  /** Puts a picture on the one it was dropped on, or wherever there is room for it. */
  dropMedia(spot: Spot, ref: MediaRef) {
    const work = current();
    const id = spot.id ?? PAGE;
    const owner = work && owned(work, id);
    if (!owner) return;
    const path = pointedAt(owner, spot.picture);
    if (path) actions.edit(id, path, ref);
    else actions.giveMedia(id, ref);
    set({ selected: id });
  },
  dropBlock(to: tree.Place) {
    const { drag } = state;
    if (drag?.kind === 'move') actions.move(drag.id, to);
    if (drag?.kind === 'new') actions.add(drag.type, to);
    actions.startDrag(null);
  },
  /** What is being dragged, let go over the page. `files` are ones from outside the browser. */
  async dropOnPage(files: FileList) {
    const { spot, drag } = state;
    const work = current();
    actions.startDrag(null);
    if (!work || !spot) return;
    if (!drag || drag.kind === 'media') {
      const ref = drag ? drag.ref : (await addFiles(files))[0];
      if (ref) actions.dropMedia(spot, ref);
      return;
    }
    set({ drag });
    actions.dropBlock(placeOf(work, spot));
  },

  add(type: string, place?: tree.Place) {
    const work = current();
    if (!work) return;
    const spot = place ?? tree.placeFor(work.at, work.data, state.selected, type);
    if (!spot || !tree.takes(work.at, work.data, spot.parent, type))
      return toast('This page has no place for that block yet. Add the block it goes in first.');
    const block = newBlock(work.site, type);
    commitData(tree.insert(work.at, work.data, spot, block), '', { selected: block.id, focus: null });
  },
  move(id: string, to: tree.Place) {
    const work = current();
    if (work) commitData(tree.move(work.at, work.data, id, to));
  },
  nudge(id: string, by: 1 | -1) {
    const work = current();
    if (work) commitData(tree.nudge(work.at, work.data, id, by));
  },
  remove(id: string) {
    const work = current();
    const at = work && tree.find(work.at, work.data, id);
    if (!work || !at) return;
    const beside = at.siblings[at.index + 1] ?? at.siblings[at.index - 1];
    commitData(tree.remove(work.at, work.data, id), '', { selected: beside?.id ?? at.parent });
  },
  duplicate(id: string) {
    const work = current();
    const at = work && tree.find(work.at, work.data, id);
    if (!work || !at) return;
    const copy = freshIds(at.block);
    const place = { parent: at.parent, index: at.index + 1 };
    commitData(tree.insert(work.at, work.data, place, copy), '', { selected: copy.id });
  },
  swap(id: string, type: string) {
    const work = current();
    const at = work && tree.find(work.at, work.data, id);
    if (!work || !at) return;
    const { block, parts } = swap(work.site, at.block, type, kept.get(id));
    kept.set(block.id, parts);
    commitData(tree.replace(work.at, work.data, id, block), '', { selected: block.id });
  },

  addTake() {
    const { doc } = state;
    const work = current();
    if (!doc || !work) return;
    const take = { ...work.take, id: newId(), name: nextName(doc.takes) };
    commit({ takes: [...doc.takes, take], active: take.id });
  },
  showTake(active: string) {
    if (state.doc) changed({ doc: { ...state.doc, active }, selected: null });
    void learnMedia();
  },
  removeTake(id: string) {
    const takes = state.doc?.takes.filter((t) => t.id !== id) ?? [];
    if (takes.length) commit({ takes, active: takes[0].id }, '', { selected: null });
  },

  describeFile(name: string, alt: string) {
    const file = state.files[name] && { ...state.files[name], alt };
    if (!file) return;
    changed({ files: { ...state.files, [name]: file } });
    sendFile(file);
  },
  async learnOptions(collection: string) {
    if (state.options[collection]) return;
    const found = await ask('options', { collection }).catch(() => []);
    set({ options: { ...state.options, [collection]: found } });
  },
};

export const handoffData = ({ at, data, take }: Work) => cmsData(at, data, take.base);
