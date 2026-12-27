// The studio site's files function (api/files.ts): a project's build, read
// from the file store by the build its record points at. The gate rewrites
// `/<project>/<file>` here as `/api/files?path=/<project>/<file>`, but this
// trusts nothing the gate did or set (S5): it finds the host's client, checks
// the session and the boundary itself with the gate's own code (`admit`), and
// answers a refused request exactly as the gate would. A file whose name
// carries a hash of its content goes out `private, immutable`, so a browser
// keeps it and a second visit asks only for the page and what changed; every
// other file goes out `private, no-store`. Nothing has an ETag: no 304. A
// request for a part of a file (`Range`) gets that part, which is what an
// iPhone asks for before it plays a video.
import { type Files, filePath, rangeOf, type StoredFile } from '../core/files.ts';
import { isFingerprinted } from '../core/prototype.ts';
import type { Scope } from '../core/review/model.ts';
import { blobFiles } from '../server/blob.ts';
import {
  admit,
  type Ctx,
  DEFAULT_SITE_NAME,
  findPlace,
  isRead,
  notFound,
  plain,
  refuse,
  storeDown,
} from '../server/gate.ts';
import { type HostLookup, hostCache } from '../server/hosts.ts';

export type FilesOptions = {
  /** The file store; the studio's private Vercel Blob store when not given. */
  files?: Files;
  /** The function's clock; tests move it instead of waiting. */
  now?: () => Date;
};

/** A path's last segment names a file (`app.js`) rather than a page of the hub (`guide`, a prototype). */
const isFileName = (file: string[]) => (file.at(-1) ?? '').includes('.');

/**
 * The file a request names in the project's current build. A page of the
 * project (no file name) is the build's `index.html`, as the hub's own
 * routes are, read straight away: a build holds no file without an
 * extension, so looking for one first is a store fetch that never finds
 * anything. A file that is not in this build is not there, whichever build
 * once held it.
 */
function read(
  files: Files,
  scope: Scope,
  build: string,
  file: string[],
  range: string | null,
): Promise<StoredFile | null> {
  return files.get(filePath(scope, build, file.length && isFileName(file) ? file : ['index.html']), range);
}

async function serve(files: Files, hosts: HostLookup, ctx: Ctx): Promise<Response> {
  const { request, at } = ctx;
  if (!isRead(request)) return plain(request, 405, 'Method not allowed', { allow: 'GET, HEAD' });
  const path = new URL(request.url).searchParams.get('path') ?? '';
  const found = await findPlace(request, path, hosts, at);
  if ('refused' in found) return refuse(ctx, found);
  const admitted = await admit(found, request, at);
  if ('refused' in admitted) return refuse(ctx, admitted);
  const { route, project } = admitted;
  if (route.kind !== 'file' || !project?.build) return notFound(request);
  let file: StoredFile | null;
  try {
    file = await read(
      files,
      { client: project.client, project: project.slug },
      project.build,
      route.file,
      rangeOf(request.headers),
    );
  } catch (error) {
    console.error('[files]', error);
    return storeDown(request);
  }
  return file ? sent(request, file, isFingerprinted(route.file)) : notFound(request);
}

/** How long a browser keeps a fingerprinted file: a year, the longest a cache honours. */
const KEPT = 'private, max-age=31536000, immutable';

function sent(request: Request, { body, type, size, part }: StoredFile, kept: boolean): Response {
  if (request.method === 'HEAD' && body instanceof ReadableStream) void body.cancel();
  return new Response(request.method === 'HEAD' ? null : body, {
    status: part ? 206 : 200,
    headers: {
      'content-type': type,
      'accept-ranges': 'bytes',
      ...(size === undefined ? {} : { 'content-length': String(size) }),
      ...(part ? { 'content-range': part } : {}),
      'cache-control': kept ? KEPT : 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}

/** The function a studio site's api/files.ts default-exports. */
export function filesFunction({ files = blobFiles(), now = () => new Date() }: FilesOptions = {}) {
  const hosts = hostCache(now);
  return {
    fetch: (request: Request) => serve(files, hosts, { siteName: DEFAULT_SITE_NAME, request, at: now() }),
  };
}
