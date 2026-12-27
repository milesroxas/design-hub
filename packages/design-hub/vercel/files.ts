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
// iPhone asks for before it plays a video. A presentation's own link
// (`/_deck/<token>/…`) is served from that presentation's folder of the build,
// by the gate's checks of a link (`admitDeck`), again run here.
import { type Files, filePath, rangeOf, type StoredFile } from '../core/files.ts';
import { DECK_DIR, isFingerprinted } from '../core/prototype.ts';
import type { Project } from '../core/review/model.ts';
import { blobFiles } from '../server/blob.ts';
import {
  admit,
  admitDeck,
  type Ctx,
  DEFAULT_SITE_NAME,
  type Found,
  findPlace,
  isRead,
  notFound,
  plain,
  type Refusal,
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
 * A page of a build is its `index.html`, as the hub's own routes are, read
 * straight away: a build holds no file without an extension, so looking for
 * one first is a store fetch that never finds anything.
 */
const page = (file: string[]) => (file.length && isFileName(file) ? file : ['index.html']);

/** A file a request may have: its project, the folder of the build it is in, and its path there. */
type Asked = { project: Project; below: string[]; route: string[] };

/** What a request may have, by a presentation's own link or as someone signed in, or why nothing. */
async function fileAsked(found: Found, request: Request, at: Date): Promise<Asked | Refusal> {
  const { route } = found;
  if (route.kind === 'deck') {
    const open = await admitDeck(found, route.token, request, at);
    if ('refused' in open) return open;
    return { project: open.project, below: [DECK_DIR, open.prototype], route: route.file };
  }
  const admitted = await admit(found, request, at);
  if ('refused' in admitted) return admitted;
  if (route.kind !== 'file' || !admitted.project) return { refused: 'not-found' };
  return { project: admitted.project, below: [], route: route.file };
}

async function serve(files: Files, hosts: HostLookup, ctx: Ctx): Promise<Response> {
  const { request, at } = ctx;
  if (!isRead(request)) return plain(request, 405, 'Method not allowed', { allow: 'GET, HEAD' });
  const path = new URL(request.url).searchParams.get('path') ?? '';
  const found = await findPlace(request, path, hosts, at);
  if ('refused' in found) return refuse(ctx, found);
  const asked = await fileAsked(found, request, at);
  if ('refused' in asked) return refuse(ctx, asked);
  const { project, below, route } = asked;
  if (!project.build) return notFound(request);
  let file: StoredFile | null;
  try {
    // A file that is not in this build is not there, whichever build once held it.
    file = await files.get(
      filePath({ client: project.client, project: project.slug }, project.build, [...below, ...page(route)]),
      rangeOf(request.headers),
    );
  } catch (error) {
    console.error('[files]', error);
    return storeDown(request);
  }
  return file ? sent(request, file, isFingerprinted(route)) : notFound(request);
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
