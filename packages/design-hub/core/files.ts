// The files port: where a studio keeps every project's builds. A build is
// uploaded under `c/<client>/<project>/<build>/…`, and the studio site serves
// the one the project's record points at (`Project.build`). Production is a
// private Vercel Blob store (server/blob.ts); tests use the in-memory store
// below. Every path is built here, from checked parts, so no request can name
// a file outside its own client and project.
import { isClientSlug, isProjectSlug, isSegment } from './prototype.ts';
import type { Scope } from './review/model.ts';

/**
 * A file's bytes as the store hands them, and the type it was stored with.
 * `size` is how many bytes `body` holds, when the store says; `part` is there
 * when they are the part that was asked for, as `Content-Range` says it.
 */
export type StoredFile = {
  body: ReadableStream<Uint8Array> | Bytes;
  type: string;
  size?: number;
  part?: string;
};
type Bytes = Uint8Array<ArrayBuffer>;

export interface Files {
  /** Writes a file that is not there yet. A build's paths are never overwritten. */
  put(path: string, body: Bytes, type: string): Promise<void>;
  /**
   * The file and its type, or null when there is none. With `range`
   * (`rangeOf`) that part of it; the whole file when it has no such part.
   */
  get(path: string, range?: string | null): Promise<StoredFile | null>;
  /** Every path that starts with `prefix`. A scope's prefix ends in `/`, so `c/acme/` never lists `c/acme-co/`. */
  list(prefix: string): Promise<string[]>;
  /** The same paths, each with its size in bytes, from the same one listing. */
  sizes(prefix: string): Promise<Map<string, number>>;
  /** Removes these paths; one that is not there is no error. */
  remove(paths: string[]): Promise<void>;
}

/**
 * The one part of a file a request asks for, as the store takes it, or null
 * for the whole file: no `Range`, several parts at once, or one that is not
 * understood, which HTTP lets a server ignore. Safari plays a video only from
 * a server that answers one.
 */
export function rangeOf(headers: Headers): string | null {
  const asked = headers.get('range')?.trim() ?? '';
  return /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(asked) ? asked : null;
}

/** The first and last byte of `range` in a file of `size` bytes, or null when it has no such part. */
function bounds(range: string, size: number): [number, number] | null {
  const [from, to] = range.replace('bytes=', '').split('-');
  const first = from ? Number(from) : Math.max(0, size - Number(to));
  const last = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return first <= last ? [first, last] : null;
}

/**
 * A build's id: random, lower-case letters and digits, and never used twice
 * for the life of the store, so a path never comes back with other bytes.
 */
const BUILD_ID = /^[a-z0-9]{16,64}$/;
export const isBuildId = (v: unknown): v is string => typeof v === 'string' && BUILD_ID.test(v);

function checked(ok: boolean, what: string, v: unknown): void {
  // A bad part is a bug in the caller, never input to answer: fail closed before any store call.
  if (!ok) throw new Error(`Not a file path: ${what} is ${JSON.stringify(v)}.`);
}

/** A file inside a build, as a list of path segments, each one `isSegment`: the rule the studio gate reads a path by. */
const isFile = (segments: readonly string[]) => segments.length > 0 && segments.every(isSegment);

/**
 * Removes every file under a prefix, in the store's batches of 1,000, and
 * says how many there were. Takes a prefix one of the functions below built,
 * so it never reaches past its scope.
 */
export async function clearPrefix(files: Files, prefix: string): Promise<number> {
  const paths = await files.list(prefix);
  await removeAll(files, paths);
  return paths.length;
}

/** Removes these paths, in the store's batches of 1,000. */
export async function removeAll(files: Files, paths: string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += 1000) await files.remove(paths.slice(i, i + 1000));
}

/** Every file of one client, every project and build: what archiving the client removes. Ends in `/`. */
export function clientPrefix(client: string): string {
  checked(isClientSlug(client), 'client', client);
  return `c/${client}/`;
}

/** Every build of one project, ending in `/`, so `c/acme/rebrand/` never lists `c/acme/rebrand-2/`. */
export function projectPrefix(scope: Scope): string {
  checked(isClientSlug(scope.client), 'client', scope.client);
  checked(isProjectSlug(scope.project), 'project', scope.project);
  return `c/${scope.client}/${scope.project}/`;
}

/** The folder of one build of a project, ending in `/`. */
export function buildPrefix(scope: Scope, build: string): string {
  const prefix = projectPrefix(scope);
  checked(isBuildId(build), 'build', build);
  return `${prefix}${build}/`;
}

/** One file of one build: `c/<client>/<project>/<build>/<file>`, with `file` given as its segments. */
export function filePath(scope: Scope, build: string, file: readonly string[]): string {
  checked(isFile(file), 'file', file);
  return `${buildPrefix(scope, build)}${file.join('/')}`;
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  map: 'application/json',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml',
  pdf: 'application/pdf',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  wasm: 'application/wasm',
};

/**
 * Leave to upload one file of a share straight to the file store (M17,
 * section 3): `file` the path inside the build the Mac listed, `path` the
 * store's path it names, `token` what the store checks (one path, never over
 * a file, at most the listed size, this type, ten minutes), and `type` the
 * content type the upload sends, to the letter.
 */
export type Permit = { file: string; path: string; token: string; type: string };

/** The type a built file is stored with, from its extension. */
export function typeOf(path: string): string {
  const ext = path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(TYPES, ext) ? TYPES[ext] : 'application/octet-stream';
}

/** The files port in memory, for tests and for a studio run on one machine. */
export function memoryFiles(): Files {
  const files = new Map<string, StoredFile>();
  return {
    put: async (path, body, type) => {
      if (files.has(path)) throw new Error(`${path} exists; a build's paths are never overwritten.`);
      files.set(path, { body, type });
    },
    get: async (path, range) => {
      const file = files.get(path);
      if (!file || !(file.body instanceof Uint8Array)) return file ?? null;
      const size = file.body.byteLength;
      const at = range ? bounds(range, size) : null;
      if (!at) return { ...file, size };
      const body = file.body.slice(at[0], at[1] + 1);
      return { ...file, body, size: body.byteLength, part: `bytes ${at[0]}-${at[1]}/${size}` };
    },
    list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)).sort(),
    sizes: async (prefix) =>
      new Map(
        [...files]
          .filter(([p]) => p.startsWith(prefix))
          .map(([p, f]) => [p, f.body instanceof Uint8Array ? f.body.byteLength : 0]),
      ),
    remove: async (paths) => {
      for (const p of paths) files.delete(p);
    },
  };
}
