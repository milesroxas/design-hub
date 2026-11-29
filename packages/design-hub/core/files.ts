// The files port: where a studio keeps every project's builds. A build is
// uploaded under `c/<client>/<project>/<build>/…`, and the studio site serves
// the one the project's record points at (`Project.build`). Production is a
// private Vercel Blob store (server/blob.ts); tests use the in-memory store
// below. Every path is built here, from checked parts, so no request can name
// a file outside its own client and project.
import { isClientSlug, isProjectSlug, isSegment } from './prototype.ts';
import type { Scope } from './review/model.ts';

/** A file's bytes as the store hands them, and the type it was stored with. */
export type StoredFile = { body: ReadableStream<Uint8Array> | Bytes; type: string };
type Bytes = Uint8Array<ArrayBuffer>;

export interface Files {
  /** Writes a file that is not there yet. A build's paths are never overwritten. */
  put(path: string, body: Bytes, type: string): Promise<void>;
  /** The file and its type, or null when there is none. */
  get(path: string): Promise<StoredFile | null>;
  /** Every path that starts with `prefix`. A scope's prefix ends in `/`, so `c/acme/` never lists `c/acme-co/`. */
  list(prefix: string): Promise<string[]>;
  /** Removes these paths; one that is not there is no error. */
  remove(paths: string[]): Promise<void>;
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
    get: async (path) => files.get(path) ?? null,
    list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)).sort(),
    remove: async (paths) => {
      for (const p of paths) files.delete(p);
    },
  };
}
