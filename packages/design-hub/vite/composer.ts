/// <reference types="node" />
// Where a composer (kit/Composer.tsx) keeps its pages: files in the
// prototype's own folder, `compositions/<page>.json` and `files/`, written as
// someone works. Only the dev server's own pages may ask, since a composition
// can hold copy nobody has published. Dev only: a build has no composer.
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import type { Plugin } from 'vite';
import { COMPOSER_PATH, isFileName, isKey, readComposition, type Saved } from '../core/composer/saved.ts';
import { isPrototypeSlug } from '../core/prototype.ts';

const PAGE_MOST = 32 * 1024 * 1024;
const FILE_MOST = 500 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

export type Answer = { status: number; body: unknown };
const refused = (status: number, error: string): Answer => ({ status, body: { ok: false, error } });

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

/** The composer's folder, or null for a name that is no prototype with a composer in it. */
export function composerDir(root: string, slug: unknown): string | null {
  const dir = isPrototypeSlug(slug) ? join(root, 'prototypes', slug) : null;
  return dir && existsSync(join(dir, 'composer.json')) ? dir : null;
}

/** Every page kept here, the last one worked on first. */
export function savedIn(dir: string): Saved[] {
  const from = join(dir, 'compositions');
  if (!existsSync(from)) return [];
  return readdirSync(from)
    .filter((name) => name.endsWith('.json') && isKey(name.slice(0, -5)))
    .flatMap((name) => {
      const page = readComposition(readFileSync(join(from, name), 'utf8'))?.page;
      return page ? [{ ...page, key: name.slice(0, -5), at: statSync(join(from, name)).mtimeMs }] : [];
    })
    .sort((a, b) => b.at - a.at);
}

export function readPage(dir: string, key: string): Answer {
  const text = isKey(key) ? read(join(dir, 'compositions', `${key}.json`)) : null;
  const composition = text === null ? null : readComposition(text);
  return text === null || !composition
    ? refused(404, 'That page is not kept here.')
    : { status: 200, body: { ok: true, composition, hash: hashOf(text) } };
}

/** Writes a page over the one the composer last read or wrote (`from`), never over anything newer. */
export function writePage(dir: string, key: string, body: string, from: string): Answer {
  const composition = isKey(key) ? readComposition(body) : null;
  if (!composition) return refused(400, 'That is no composition.');
  const file = join(dir, 'compositions', `${key}.json`);
  const now = read(file);
  if (now !== null && hashOf(now) !== from)
    return refused(409, 'This page changed outside this window, so it was not written over.');
  const text = `${JSON.stringify(composition, null, 2)}\n`;
  mkdirSync(join(dir, 'compositions'), { recursive: true });
  writeFileSync(file, text);
  return { status: 200, body: { ok: true, hash: hashOf(text) } };
}

/** Keeps an added picture or video. A name is written once: another file with it is refused. */
export function writeFile(dir: string, name: string, bytes: Buffer): Answer {
  if (!isFileName(name)) return refused(400, 'Only pictures and videos can be added.');
  const file = join(dir, 'files', name);
  if (existsSync(file) && !readFileSync(file).equals(bytes))
    return refused(409, `Another file here is called ${name}.`);
  mkdirSync(join(dir, 'files'), { recursive: true });
  writeFileSync(file, bytes);
  return { status: 200, body: { ok: true } };
}

/** Whether the dev server's own page asks. A browser says so itself; what sends neither header is no browser. */
export function isOwnPage(headers: IncomingMessage['headers']): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin';
  if (!headers.origin) return true;
  return URL.parse(headers.origin)?.host === headers.host;
}

async function bytesOf(req: IncomingMessage, most: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > most) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function write(dir: string, req: IncomingMessage, asked: URLSearchParams): Promise<Answer> {
  const file = asked.get('file');
  const bytes = await bytesOf(req, file === null ? PAGE_MOST : FILE_MOST);
  if (!bytes)
    return refused(413, file === null ? 'This page is too large to keep.' : 'A file can be 500 MB at most.');
  return file === null
    ? writePage(dir, asked.get('page') ?? '', bytes.toString('utf8'), asked.get('from') ?? '')
    : writeFile(dir, file, bytes);
}

function sendFile(res: ServerResponse, dir: string, name: string): boolean {
  const file = join(dir, 'files', name);
  if (!isFileName(name) || !existsSync(file)) return false;
  res.setHeader('content-type', TYPES[extname(name)]);
  // An SVG opened on its own would run its scripts as this hub.
  res.setHeader('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  res.setHeader('x-content-type-options', 'nosniff');
  createReadStream(file).pipe(res);
  return true;
}

function send(res: ServerResponse, { status, body }: Answer) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

export function composer(root: string): Plugin {
  return {
    name: 'design-hub-composer',
    apply: 'serve',
    configureServer({ middlewares }) {
      middlewares.use(COMPOSER_PATH, async (req, res) => {
        const asked = new URL(req.url ?? '/', 'http://dev').searchParams;
        if (!isOwnPage(req.headers)) return send(res, refused(403, 'Only the composer may ask.'));
        const dir = composerDir(root, asked.get('prototype'));
        if (!dir) return send(res, refused(404, 'There is no composer with that name.'));
        if (req.method === 'PUT') return send(res, await write(dir, req, asked));
        const file = asked.get('file');
        if (file !== null && sendFile(res, dir, file)) return;
        if (file !== null) return send(res, refused(404, 'That file is not kept here.'));
        const page = asked.get('page');
        send(
          res,
          page === null ? { status: 200, body: { ok: true, saved: savedIn(dir) } } : readPage(dir, page),
        );
      });
    },
  };
}
