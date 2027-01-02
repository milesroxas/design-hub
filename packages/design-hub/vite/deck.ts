/// <reference types="node" />
// A deck's files, as its editor in the desktop app reads and writes them
// (core/desktop.ts, DECK_PATH). Everything here is about one deck: its
// `deck.json`, its `notes.json`, its `media/` folder, and the versions of it
// this Mac keeps. A read is anyone's on this machine; the rest is asked by the
// app alone (vite/desktop.ts checks its token). Dev only.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { readMeta, retitled, titleProblem } from '../core/catalog.ts';
import { readDeck } from '../core/deck.ts';
import type {
  DeckAudience,
  DeckDo,
  DeckDone,
  DeckFiles,
  DeckRead,
  DeckVersion,
  EditorView,
} from '../core/desktop.ts';
import { isPrototypeSlug } from '../core/prototype.ts';
import { DECK_FOR } from '../core/review/decks.ts';
import { SHARE } from '../core/review/shares.ts';
import { PACKAGE } from '../server/paths.ts';

/** Why something was not done, in words for the person. */
export class DeckRefused extends Error {
  readonly fix?: string;
  constructor(message: string, fix?: string) {
    super(message);
    this.fix = fix;
  }
}

/** The project a deck is in, and where this Mac keeps what is not the project's: versions, and removed decks. */
export type DeckPlace = {
  root: string;
  state: string;
  now?: () => number;
  /** Runs one of this package's commands; tests answer for it. */
  run?: typeof command;
};

/** Kept by the project's folder, so two checkouts of one project share no versions. */
export const placeOf = (root: string, home = homedir()): DeckPlace => ({
  root,
  state: join(
    home,
    '.design-hub',
    'desktop',
    'decks',
    `${basename(root)}-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`,
  ),
});

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

/** The deck's folder, or a refusal when no deck is there. */
function folderOf({ root }: DeckPlace, slug: unknown): string {
  const dir = isPrototypeSlug(slug) ? join(root, 'prototypes', slug) : '';
  if (!dir || !existsSync(join(dir, 'deck.json')))
    throw new DeckRefused('There is no presentation with that name in this project.');
  return dir;
}

const hashOf = (deck: string, notes: string) =>
  createHash('sha256').update(`${deck}\0${notes}`).digest('hex').slice(0, 16);

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Half-written, or a slip: the editor says the deck cannot be shown.
    return null;
  }
}

function notesOf(text: string): Record<string, string> {
  const notes = json(text);
  if (typeof notes !== 'object' || notes === null) return {};
  return Object.fromEntries(Object.entries(notes).filter(([, note]) => typeof note === 'string'));
}

function filesIn(dir: string): DeckFiles {
  const [deck, notes] = [read(join(dir, 'deck.json')), read(join(dir, 'notes.json'))];
  return { deck: json(deck), notes: notesOf(notes), hash: hashOf(deck, notes) };
}

const mediaIn = (dir: string) =>
  existsSync(join(dir, 'media'))
    ? readdirSync(join(dir, 'media')).filter((name) => !name.startsWith('.'))
    : [];

const titleIn = (dir: string) => readMeta(basename(dir), read(join(dir, 'README.md'))).title;

/** Beside `decks/`: every project's editor is had the same way. */
const viewFile = (place: DeckPlace) => join(place.state, '..', '..', 'editor.json');
const viewOf = (place: DeckPlace): EditorView => (json(read(viewFile(place))) as EditorView | null) ?? {};

/** The deck and what its editor offers beside it, or null when there is none. */
export function deckRead(place: DeckPlace, slug: string): DeckRead | null {
  if (!isPrototypeSlug(slug) || !existsSync(join(place.root, 'prototypes', slug, 'deck.json'))) return null;
  const dir = folderOf(place, slug);
  const all = readdirSync(join(place.root, 'prototypes')).filter((name) => name !== slug);
  return {
    ...filesIn(dir),
    title: titleIn(dir),
    media: mediaIn(dir),
    mediaAt: `/@fs${encodeURI(dir)}/media/`,
    prototypes: all
      .map((name) => ({ slug: name, dir: join(place.root, 'prototypes', name) }))
      .filter((p) => existsSync(join(p.dir, 'index.tsx')) && !existsSync(join(p.dir, 'deck.json')))
      .map((p) => ({ slug: p.slug, title: titleIn(p.dir) })),
    view: viewOf(place),
  };
}

const written = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** How long between two versions kept as someone works. */
const VERSION_EVERY_MS = 10 * 60_000;
const VERSIONS_KEPT = 100;

const versionsDir = (place: DeckPlace, slug: string) => join(place.state, 'versions', slug);

/** The deck's versions, newest first. */
function versionsOf(place: DeckPlace, slug: string): DeckVersion[] {
  const dir = versionsDir(place, slug);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^\d+\.json$/.test(name))
    .map((name) => ({ id: name.slice(0, -5), at: Number(name.slice(0, -5)) }))
    .sort((a, b) => b.at - a.at);
}

/** Keeps the deck as its files are, unless the newest version says the same. `soon` waits out the time between two. */
function keepVersion(place: DeckPlace, slug: string, soon = false): void {
  const dir = versionsDir(place, slug);
  const now = (place.now ?? Date.now)();
  const versions = versionsOf(place, slug);
  const [last] = versions;
  if (soon && last && now - last.at < VERSION_EVERY_MS) return;
  const { deck, notes } = filesIn(folderOf(place, slug));
  if (deck === null) return;
  const text = written({ deck, notes });
  if (last && read(join(dir, `${last.id}.json`)) === text) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${now}.json`), text);
  for (const old of versions.slice(VERSIONS_KEPT - 1)) rmSync(join(dir, `${old.id}.json`));
}

function save(place: DeckPlace, ask: Extract<DeckDo, { do: 'save' }>): DeckDone {
  const dir = folderOf(place, ask.prototype);
  if (filesIn(dir).hash !== ask.from)
    throw new DeckRefused('The presentation changed outside the editor, so this was not written over it.');
  const checked = readDeck(ask.deck);
  if ('problems' in checked) throw new DeckRefused(`That would break the deck: ${checked.problems[0]}.`);
  // What was there before this sitting's first change, then one every while.
  keepVersion(place, ask.prototype, true);
  const [deck, notes] = [written(checked.deck), written(ask.notes)];
  writeFileSync(join(dir, 'deck.json'), deck);
  writeFileSync(join(dir, 'notes.json'), notes);
  return { ok: true, hash: hashOf(deck, notes) };
}

const PLACED = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm)$/i;

/** `Tour (final).MP4` as a deck names it, `tour-final.mp4`, with a number when another file has the name. */
function freeName(dir: string, file: string): string {
  const ext = extname(file).toLowerCase();
  const stem =
    basename(file, extname(file))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'media';
  const sameFile = (name: string) => readFileSync(join(dir, name)).equals(readFileSync(file));
  let name = `${stem}${ext}`;
  for (let n = 2; existsSync(join(dir, name)) && !sameFile(name); n++) name = `${stem}-${n}${ext}`;
  return name;
}

/** Copies files into the deck's `media/`: all of them, or none when one cannot go there. */
function addMedia(place: DeckPlace, ask: Extract<DeckDo, { do: 'media' }>): DeckDone {
  const dir = join(folderOf(place, ask.prototype), 'media');
  for (const file of ask.files) {
    if (!PLACED.test(file))
      throw new DeckRefused(
        `${basename(file)} is not a picture or video a slide can show.`,
        'Use a PNG, JPG, GIF, WebP, AVIF, SVG, MP4 or WebM. A recording that is a .mov file is saved as MP4 first.',
      );
    if (statSync(file).size > SHARE.fileBytes)
      throw new DeckRefused(
        `${basename(file)} is over 100 MB, the most one file can be.`,
        'Make it smaller, then add it again.',
      );
  }
  mkdirSync(dir, { recursive: true });
  const names = ask.files.map((file) => {
    const name = freeName(dir, file);
    copyFileSync(file, join(dir, name));
    return name;
  });
  return { ok: true, names };
}

function setTitle(dir: string, title: string, also = (readme: string) => readme): void {
  const problem = titleProblem(title);
  if (problem) throw new DeckRefused(`That cannot be a title. ${problem}.`);
  const next = retitled(read(join(dir, 'README.md')), title);
  if (next === null) throw new DeckRefused('Its README.md has no title to change. Ask Claude to fix it.');
  writeFileSync(join(dir, 'README.md'), also(next));
}

/** A copy of the deck beside it. A feature has one primary prototype, so a primary's copy is an alternate. */
function duplicate(place: DeckPlace, slug: string): DeckDone {
  const dir = folderOf(place, slug);
  let copy = `${slug}-copy`;
  for (let n = 2; existsSync(join(place.root, 'prototypes', copy)); n++) copy = `${slug}-copy-${n}`;
  const to = join(place.root, 'prototypes', copy);
  // Whole before the dev server sees its README.md and lists it.
  cpSync(dir, to, { recursive: true, filter: (file) => file !== join(dir, 'README.md') });
  copyFileSync(join(dir, 'README.md'), join(to, 'README.md'));
  setTitle(to, `${titleIn(dir).slice(0, 75)} copy`, (readme) =>
    readme.replace(/^kind:\s*sprint\s*$/m, 'kind: alternate').replaceAll(`/${slug}/`, `/${copy}/`),
  );
  return { ok: true, prototype: copy };
}

/** Moves the deck out of the project, to a folder a person can take it back from. */
function remove(place: DeckPlace, slug: string): DeckDone {
  const dir = folderOf(place, slug);
  const kept = join(place.state, 'removed', `${slug}-${(place.now ?? Date.now)()}`);
  mkdirSync(join(place.state, 'removed'), { recursive: true });
  try {
    renameSync(dir, kept);
  } catch {
    // Another disk than the home folder's.
    cpSync(dir, kept, { recursive: true });
    rmSync(dir, { recursive: true });
  }
  return { ok: true, kept };
}

function version(place: DeckPlace, slug: string, id: string): DeckDone {
  const file = join(versionsDir(place, slug), `${id}.json`);
  if (!/^\d+$/.test(id) || !existsSync(file)) throw new DeckRefused('That version is no longer kept.');
  const { deck, notes } = JSON.parse(read(file)) as DeckFiles;
  return { ok: true, deck, notes };
}

/** One of this package's own commands, for its one JSON object. A refusal is in the command's words. */
export async function command(
  root: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<DeckDone> {
  const cli = join(PACKAGE, 'dist', 'scripts', 'cli.js');
  const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    maxBuffer: 32 * 1024 * 1024,
  }).catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }));
  const said = json(stdout) as DeckDone | null;
  if (said?.ok) return said;
  throw new DeckRefused(said?.error ?? `design-hub ${args[0]} did not finish.`, said?.fix);
}

type Shares = Extract<DeckDo, { do: 'audience' | 'share' }>;

/** Who sees the deck, set first when the ask says who. The password goes in the environment, as `audience` takes it. */
const audience = ({ root, run = command }: DeckPlace, { prototype, for: to, password }: Shares) =>
  run(
    root,
    ['audience', prototype, ...(to ? ['--for', to] : [])],
    password ? { DESIGN_HUB_PASSWORD: password } : {},
  );

/**
 * Sets who sees the deck, then shares the project. With no repo recorded,
 * `share` cannot tell whether this copy has another person's work, so one
 * they shared last is not replaced from here.
 */
async function share(place: DeckPlace, ask: Extract<DeckDo, { do: 'share' }>): Promise<DeckDone> {
  const read = () => audience(place, { do: 'audience', prototype: ask.prototype });
  const { repo, shared } = (await read()) as DeckDone & DeckAudience;
  if (!repo && shared && !shared.mine)
    throw new DeckRefused(
      `${shared.by} shared this project last, and it has no GitHub repository, so Design Hub can’t tell whether your copy has their work.`,
      'Nothing was published.',
    );
  await audience(place, ask);
  keepVersion(place, ask.prototype);
  await (place.run ?? command)(place.root, ['share']);
  return read();
}

type Doing = {
  [K in DeckDo['do']]: (place: DeckPlace, ask: Extract<DeckDo, { do: K }>) => DeckDone | Promise<DeckDone>;
};

const DOES: Doing = {
  save,
  media: addMedia,
  rename: (place, { prototype, title }) => {
    setTitle(folderOf(place, prototype), title.trim());
    return { ok: true };
  },
  duplicate: (place, { prototype }) => duplicate(place, prototype),
  remove: (place, { prototype }) => remove(place, prototype),
  versions: (place, { prototype }) => ({ ok: true, versions: versionsOf(place, prototype) }),
  version: (place, { prototype, id }) => version(place, prototype, id),
  keep: (place, { prototype }) => {
    keepVersion(place, prototype);
    return { ok: true };
  },
  view: (place, { do: _, prototype: __, ...view }) => {
    mkdirSync(join(viewFile(place), '..'), { recursive: true });
    writeFileSync(viewFile(place), written({ ...viewOf(place), ...view }));
    return { ok: true };
  },
  comments: ({ root }, { prototype }) => command(root, ['comments', 'list', prototype]),
  resolve: ({ root }, { id, resolved }) => command(root, ['comments', resolved ? 'resolve' : 'reopen', id]),
  // One design-hub command for the panel in the app and for this one.
  reply: ({ root, run = command }, { prototype, thread, body }) =>
    run(root, ['review', `--request=${JSON.stringify({ op: 'comment.reply', prototype, thread, body })}`]),
  audience,
  share,
  export: ({ root }, { prototype }) => command(root, ['export', prototype]),
};

const isText = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown) => isText(v) && /^\w[\w-]*$/.test(v);
const isWho = (v: unknown) => (DECK_FOR as readonly unknown[]).includes(v);
const isWidth = (v: unknown) => v === undefined || Number.isFinite(v);
const isPassword = (v: unknown) => v === undefined || isText(v);
/** The fields each doing needs, beside the deck's name. */
const NEEDS: Record<DeckDo['do'], Record<string, (v: unknown) => boolean>> = {
  save: { from: isText, notes: (v) => typeof v === 'object' && v !== null && Object.values(v).every(isText) },
  media: { files: (v) => Array.isArray(v) && v.length > 0 && v.every(isText) },
  rename: { title: isText },
  duplicate: {},
  remove: {},
  versions: {},
  version: { id: isText },
  keep: {},
  view: { grid: (v) => v === undefined || typeof v === 'boolean', slides: isWidth, panel: isWidth },
  comments: {},
  resolve: { id: isId, resolved: (v) => typeof v === 'boolean' },
  reply: { thread: isId, body: isText },
  audience: { for: (v) => v === undefined || isWho(v), password: isPassword },
  share: { for: isWho, password: isPassword },
  export: {},
};

/** What a request asks to have done, or null when it is nothing the editor asks. */
export function readDo(body: string): DeckDo | null {
  const ask = json(body) as Record<string, unknown> | null;
  if (typeof ask !== 'object' || ask === null || !isPrototypeSlug(ask.prototype)) return null;
  if (!isText(ask.do) || !Object.hasOwn(NEEDS, ask.do)) return null;
  const needs = Object.entries(NEEDS[ask.do as DeckDo['do']]);
  return needs.every(([field, fits]) => fits(ask[field])) ? (ask as unknown as DeckDo) : null;
}

/** What stopped it, as its answer. */
export function refused(error: unknown): Extract<DeckDone, { ok: false }> {
  if (error instanceof DeckRefused)
    return { ok: false, error: error.message, ...(error.fix ? { fix: error.fix } : {}) };
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

/** Does it, or says in words why not. */
export async function doDeck(place: DeckPlace, ask: DeckDo): Promise<DeckDone> {
  try {
    folderOf(place, ask.prototype);
    return await (DOES[ask.do] as (place: DeckPlace, ask: DeckDo) => DeckDone | Promise<DeckDone>)(
      place,
      ask,
    );
  } catch (error) {
    return refused(error);
  }
}

/** The deck a changed file belongs to, or null for a file that is no part of one. */
export function deckOfFile(root: string, file: string): string | null {
  const [, slug] =
    file.slice(root.length).match(/^\/prototypes\/([^/]+)\/(?:deck\.json|notes\.json|media\/[^/]+)$/) ?? [];
  return slug ?? null;
}
