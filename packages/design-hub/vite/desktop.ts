/// <reference types="node" />
// What `design-hub dev` serves the desktop app (core/desktop.ts): which API
// this project has, the stamp on every element a project's file writes, the
// bridge in every page, a stylesheet's rules as its source writes them, and
// the endpoint a hand edit goes through. Dev only: a build has none of it.
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import {
  CONCEPT_FILE,
  CONCEPTS_DIR,
  conceptFolder,
  conceptOfFolder,
  isConceptName,
} from '../core/concepts.ts';
import {
  CONCEPTS_CHANGED,
  CONCEPTS_PATH,
  type ConceptDone,
  DECK_CHANGED,
  DECK_PATH,
  DECK_PRESENT,
  DESKTOP_PATH,
  desktopAnswer,
  EDIT_PATH,
  type Edit,
  type EditAnswer,
  PROTOTYPE_PATH,
  SHEET_PATH,
  WORDS_PATH,
} from '../core/desktop.ts';
import { isPrototypeSlug } from '../core/prototype.ts';
import { PACKAGE, SHELL } from '../server/paths.ts';
import { packageVersion } from './build-info.ts';
import { doConcept, readConceptDo } from './concepts.ts';
import { deckOfFile, deckRead, doDeck, placeOf, readDo } from './deck.ts';
import { doPrototype, readPrototypeDo } from './prototype.ts';
import { EditRefused, pathOfWords, rulesOf, stamped, withDeclaration, withText } from './source.ts';

/** The folders a hand edit may write in, and the stamp reads. */
const WRITTEN = ['prototypes', 'kit', CONCEPTS_DIR];
const SHEETS = ['.css', '.pcss'];
const BODY_MOST = 64 * 1024;
/** A deck is sent whole: hundreds of slides fit well inside. */
const DECK_MOST = 4 * 1024 * 1024;
const EDITS_MOST = 50;

/** The page's side of the bridge, as the dev server serves the shell. */
const BRIDGE = '/desktop/main.ts';

/** The app's token: a file only this person reads, which the app makes before it opens a project. */
const tokenFile = () => join(homedir(), '.design-hub', 'desktop', 'edit-token');

const posix = (path: string) => path.split(sep).join('/');

/** A path from `dir`, or null when it is not inside it. */
function within(dir: string, path: string): string | null {
  const rest = relative(dir, path);
  return rest && !rest.startsWith('..') && !isAbsolute(rest) ? posix(rest) : null;
}

const onDisk = (path: string): string | null => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/** A project file a hand edit may touch, on its real path, or null: a link out of the folder is not one. */
export function writable(root: string, file: string, extensions: readonly string[]): string | null {
  const path = onDisk(resolve(root, file));
  const own = path && within(root, path);
  if (!own || !extensions.includes(extname(own))) return null;
  return WRITTEN.includes(own.split('/')[0]) && !own.includes('node_modules/') ? path : null;
}

/** From the bottom of a stylesheet up, so a declaration added to one rule moves no rule still to be edited. */
const upward = (a: Edit, b: Edit) => (a.kind === 'css' && b.kind === 'css' ? b.line - a.line : 0);

/** Every edit, or none: all are worked out before the first file is written. */
export function applyEdits(root: string, edits: readonly Edit[]): string[] {
  const texts = new Map<string, string>();
  for (const edit of edits.toSorted(upward)) {
    const path = writable(root, edit.file, edit.kind === 'css' ? SHEETS : ['.json']);
    if (!path) throw new EditRefused(`${edit.file} is not a file of this project a hand edit may write.`);
    const text = texts.get(path) ?? readFileSync(path, 'utf8');
    texts.set(path, edit.kind === 'css' ? withDeclaration(text, edit) : withText(text, edit));
  }
  for (const [path, text] of texts) writeFileSync(path, text);
  return [...texts.keys()].map((path) => posix(relative(root, path)));
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 10_000;
const isPlace = (v: unknown) => Number.isInteger(v) && Number(v) > 0;

function isEdit(v: unknown): v is Edit {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  if (!isText(e.file) || !isText(e.to)) return false;
  if (e.kind === 'fixture')
    return (
      isText(e.from) &&
      Array.isArray(e.path) &&
      e.path.length <= 20 &&
      e.path.every((p) => typeof p === 'string' || Number.isInteger(p))
    );
  return (
    e.kind === 'css' &&
    (e.from === null || isText(e.from)) &&
    isText(e.selector) &&
    isText(e.prop) &&
    isPlace(e.line) &&
    isPlace(e.column)
  );
}

/** The edits a request carries, or null when it is not one. */
export function readEdits(body: string): Edit[] | null {
  try {
    const { edits } = JSON.parse(body) as { edits?: unknown };
    const fits = Array.isArray(edits) && edits.length > 0 && edits.length <= EDITS_MOST;
    return fits && edits.every(isEdit) ? edits : null;
  } catch {
    return null;
  }
}

/** Whether a request is the app's: it carries the token, and no web page sent it. */
export function isApp(headers: { authorization?: string; origin?: string }, token: string | null): boolean {
  const given = Buffer.from(headers.authorization ?? '');
  const want = Buffer.from(`Bearer ${token}`);
  return (
    Boolean(token) &&
    headers.origin === undefined &&
    given.length === want.length &&
    timingSafeEqual(given, want)
  );
}

function readToken(): string | null {
  const file = tokenFile();
  return existsSync(file) ? readFileSync(file, 'utf8').trim() || null : null;
}

async function bodyOf(req: IncomingMessage, most = BODY_MOST): Promise<string | null> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > most) return null;
  }
  return body;
}

/** What the edit endpoint answers, and its status. */
async function answerEdit(root: string, req: IncomingMessage): Promise<[number, EditAnswer]> {
  if (req.method !== 'POST') return [405, { ok: false, error: 'An edit is a POST.' }];
  if (!isApp(req.headers, readToken()))
    return [401, { ok: false, error: 'Only the desktop app writes here.' }];
  const edits = readEdits((await bodyOf(req)) ?? '');
  if (!edits) return [400, { ok: false, error: 'That is not an edit.' }];
  try {
    return [200, { ok: true, files: applyEdits(root, edits) }];
  } catch (error) {
    if (error instanceof EditRefused) return [409, { ok: false, error: error.message }];
    return [500, { ok: false, error: error instanceof Error ? error.message : String(error) }];
  }
}

/** A deck for its editor on a GET; on the app's own POST, what came of what it asked. */
async function answerDeck(root: string, req: IncomingMessage, slug: string): Promise<[number, unknown]> {
  const place = placeOf(root);
  if (req.method !== 'POST') {
    const deck = deckRead(place, slug);
    return deck ? [200, deck] : [404, { ok: false, error: 'There is no presentation with that name.' }];
  }
  if (!isApp(req.headers, readToken()))
    return [401, { ok: false, error: 'Only the desktop app writes here.' }];
  const ask = readDo((await bodyOf(req, DECK_MOST)) ?? '');
  // A refusal is an answer: the app shows its words.
  return ask
    ? [200, await doDeck(place, ask)]
    : [400, { ok: false, error: 'That is nothing to do to a deck.' }];
}

/** What came of something the app asked of a prototype's concepts. */
async function answerConcepts(root: string, req: IncomingMessage): Promise<[number, ConceptDone]> {
  if (!isApp(req.headers, readToken()))
    return [401, { ok: false, error: 'Only the desktop app writes here.' }];
  const ask = readConceptDo((await bodyOf(req)) ?? '');
  // A refusal is an answer: the app shows its words.
  return ask
    ? [200, doConcept(root, ask)]
    : [400, { ok: false, error: 'That is nothing to do to a concept.' }];
}

/** The prototype whose concept a note is of, or null for any other file. */
function conceptOfFile(root: string, file: string): string | null {
  const [folder, name, ...more] = (within(join(root, CONCEPTS_DIR), file) ?? '').split('/');
  return name === CONCEPT_FILE && more.length === 0 ? (conceptOfFolder(folder)?.prototype ?? null) : null;
}

/** What came of something the app asked of one prototype. */
async function answerPrototype(root: string, req: IncomingMessage): Promise<[number, unknown]> {
  if (req.method !== 'POST') return [405, { ok: false, error: 'That is a POST.' }];
  if (!isApp(req.headers, readToken()))
    return [401, { ok: false, error: 'Only the desktop app writes here.' }];
  const ask = readPrototypeDo((await bodyOf(req)) ?? '');
  return ask
    ? [200, await doPrototype(root, ask)]
    : [400, { ok: false, error: 'That is nothing to do to a prototype.' }];
}

/** A stylesheet's rules, or null for a file that is neither the project's nor this package's. */
export function sheetOf(root: string, asked: string) {
  const path = onDisk(resolve(root, asked));
  if (!path || !SHEETS.includes(extname(path))) return null;
  const inPackage = within(PACKAGE, path);
  const own = writable(root, path, SHEETS) !== null;
  // A linked package has its own node_modules inside it; a library's sheet is no one's to read here.
  if (!own && (!inPackage || inPackage.includes('node_modules/'))) return null;
  const named = (file: string) => within(root, file) ?? within(PACKAGE, file) ?? file;
  return rulesOf(readFileSync(path, 'utf8'), {
    file: own ? named(path) : `@milesroxas/design-hub/${inPackage}`,
    own,
    read: (to, from) => {
      const next = onDisk(
        resolve(own ? root : PACKAGE, dirname(from.replace('@milesroxas/design-hub/', '')), to),
      );
      if (!next || !SHEETS.includes(extname(next))) return null;
      if (own && !writable(root, next, SHEETS)) return null;
      return { css: readFileSync(next, 'utf8'), file: named(next) };
    },
  });
}

/** Where a prototype's fixtures, or its concept's, hold these words, once and nowhere else; null when they do not. */
export function wordsOf(root: string, prototype: string, words: string, concept = '') {
  if (!isPrototypeSlug(prototype) || (concept && !isConceptName(concept))) return null;
  const folder = concept ? `${CONCEPTS_DIR}/${conceptFolder(prototype, concept)}` : `prototypes/${prototype}`;
  const file = `${folder}/fixtures.json`;
  const path = writable(root, file, ['.json']);
  if (!path) return null;
  try {
    const found = pathOfWords(readFileSync(path, 'utf8'), words);
    return found && { file, path: found };
  } catch {
    // Half-written, or no JSON: nothing in it can be edited by hand.
    return null;
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

export function desktop(project: string): Plugin {
  const root = onDisk(project) ?? project;
  const asked = (req: IncomingMessage, name: string) =>
    new URL(req.url ?? '/', 'http://dev').searchParams.get(name) ?? '';
  return {
    name: 'design-hub-desktop',
    apply: 'serve',
    enforce: 'pre',
    configureServer(server) {
      const { middlewares } = server;
      middlewares.use(DESKTOP_PATH, (_req, res) => send(res, 200, desktopAnswer(packageVersion(), project)));
      middlewares.use(SHEET_PATH, (req, res) => {
        try {
          const rules = sheetOf(root, asked(req, 'file'));
          send(res, rules ? 200 : 404, { rules: rules ?? [] });
        } catch {
          // CSS that does not parse: Vite's own overlay says where.
          send(res, 422, { rules: [] });
        }
      });
      middlewares.use(WORDS_PATH, (req, res) =>
        send(res, 200, {
          fixture: wordsOf(root, asked(req, 'prototype'), asked(req, 'text'), asked(req, 'concept')),
        }),
      );
      middlewares.use(EDIT_PATH, async (req, res) => {
        const [status, body] = await answerEdit(root, req);
        send(res, status, body);
      });
      middlewares.use(DECK_PATH, async (req, res) => {
        const [status, body] = await answerDeck(root, req, asked(req, 'prototype'));
        send(res, status, body);
      });
      middlewares.use(CONCEPTS_PATH, async (req, res) => {
        const [status, body] = await answerConcepts(root, req);
        send(res, status, body);
      });
      // A concept is there with its note, written last, and gone with it: made here, by a command or by a revert.
      server.watcher.add(join(root, CONCEPTS_DIR));
      const conceptChanged = (file: string) => {
        const prototype = conceptOfFile(root, file);
        if (prototype) server.ws.send({ type: 'custom', event: CONCEPTS_CHANGED, data: { prototype } });
      };
      middlewares.use(PROTOTYPE_PATH, async (req, res) => {
        const [status, body] = await answerPrototype(root, req);
        send(res, status, body);
      });
      // A presentation's two windows and the editor hear each other through here.
      server.ws.on(DECK_PRESENT, (data) => server.ws.send({ type: 'custom', event: DECK_PRESENT, data }));
      // The editor reads its deck again when anything else writes it: Claude, git, another editor.
      const changed = (file: string) => {
        const prototype = deckOfFile(root, file);
        if (prototype) server.ws.send({ type: 'custom', event: DECK_CHANGED, data: { prototype } });
      };
      for (const event of ['add', 'change', 'unlink'] as const) {
        server.watcher.on(event, changed);
        server.watcher.on(event, conceptChanged);
      }
    },
    transform(code, id) {
      const path = id.split('?')[0];
      if (!/\.[jt]sx$/.test(path) || id.includes('?raw')) return null;
      // Vite names a module by the path it was asked for, which may go through a link to the folder.
      const file = within(root, path) ?? within(project, path);
      if (!file || file.includes('node_modules/') || !WRITTEN.includes(file.split('/')[0])) return null;
      const out = stamped(code, file);
      return out === null ? null : { code: out, map: null };
    },
    transformIndexHtml(_html, { filename }) {
      if (filename !== join(SHELL, 'index.html')) return;
      return [{ tag: 'script', attrs: { type: 'module', src: BRIDGE }, injectTo: 'head' }];
    },
  };
}
