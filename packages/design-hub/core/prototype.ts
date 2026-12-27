// What a prototype's slug may be, and where the files built from it live.
// One rule for the registry's scan, `design-hub new` and the gate, so a
// folder the hub lists is always a path the gate knows how to refuse.
import { SLUG } from './feature.ts';

/**
 * Never a project's or a prototype's slug: every first path segment the gate
 * answers itself (the link path, the review API, the gate's font, the built
 * prototypes, the shared bundle, the walkthroughs, the hub's own top files).
 */
export const RESERVED = [
  'invite',
  'api',
  '_gate',
  '_p',
  '_deck',
  'assets',
  'guide',
  'index.html',
  'favicon.svg',
] as const;

/** Never a client's slug: the studio's own host, the names a host is often given, and `mail`, the default sender's subdomain (email.md, E11). */
export const RESERVED_CLIENTS = ['studio', 'www', 'api', 'mail'] as const;

/**
 * Everything built from `prototypes/<slug>/` lands under `/_p/<slug>/`, and
 * Studio's list of every slug at `/_p/all.js`. `_p` can never be a slug: SLUG
 * has no underscore.
 */
export const PROTOTYPE_DIR = '_p';

/**
 * A presentation's own link, `/_deck/<token>/`, at the client's host root
 * (core/review/decks.ts), and the folder of a project's build that holds what
 * each one opens, `_deck/<prototype>/`. Under a project's path nothing there is served
 * to a Client: `_deck` is no prototype.
 */
export const DECK_DIR = '_deck';
export const deckPath = (token: string) => `/${DECK_DIR}/${token}/`;
export const isDeckToken = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{20,100}$/.test(v);

const FINGERPRINT = /-[\w-]{8}\.[a-z0-9]+$/i;
/**
 * Whether a build file's name carries a hash of its content
 * (`assets/index-BRDk38bD.js`, `_p/<slug>/<name>-CLQJ2bfl.css`), so the same
 * address never holds other bytes and a browser may keep it. Only the two
 * folders the build writes hashed names into count: a page, `_p/all.js` and
 * each `entry.js` keep their names from build to build and are never kept.
 */
export function isFingerprinted(file: readonly string[]): boolean {
  const inAssets = file.length === 2 && file[0] === 'assets';
  const inPrototype = file.length === 3 && file[0] === PROTOTYPE_DIR;
  return (inAssets || inPrototype) && FINGERPRINT.test(file[file.length - 1]);
}
export const ALL_FILE = `${PROTOTYPE_DIR}/all.js`;
export const entryFile = (slug: string) => `${PROTOTYPE_DIR}/${slug}/entry.js`;

/**
 * The studio page's list of a build's prototypes, at `/_p/index.json`: each
 * live one's slug, title, summary, status and feature, in the index's order.
 * Like `all.js` its name is no slug, so the gate never gives it to a Client.
 */
export const INDEX_FILE = `${PROTOTYPE_DIR}/index.json`;
export type Listed = { slug: string; title: string; summary: string; status: string; feature: string };

/** Whether `name` can be a prototype's folder: kebab-case and not one of the hub's own paths. */
export const isPrototypeSlug = (name: unknown): name is string =>
  typeof name === 'string' && SLUG.test(name) && !(RESERVED as readonly string[]).includes(name);

/** The list `index.json` holds, or null for anything that is not one; an entry that is not one is left out. */
export function readListed(json: unknown): Listed[] | null {
  if (typeof json !== 'string') return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return data
    .filter(
      (e): e is Record<string, unknown> => typeof e === 'object' && e !== null && isPrototypeSlug(e.slug),
    )
    .map((e) => ({
      slug: e.slug as string,
      title: text(e.title) || (e.slug as string),
      summary: text(e.summary),
      status: text(e.status),
      feature: text(e.feature),
    }));
}

/** A project is a first path segment too, below its client's host, so it follows the prototype's rule. */
export const isProjectSlug = isPrototypeSlug;

/** Whether `name` can be a client: kebab-case and not one of the studio's own host names. */
export const isClientSlug = (name: unknown): name is string =>
  typeof name === 'string' && SLUG.test(name) && !(RESERVED_CLIENTS as readonly string[]).includes(name);

/**
 * A path segment that names one file wherever it is read: the characters a
 * URL path carries as they are (RFC 3986: ASCII letters and digits,
 * `-._~!$&'()*+,;=:@`), letters, marks and digits of any script, and spaces
 * inside a name. Never a control character, `%`, `?`, `#`, a backslash or a slash,
 * which a URL parser drops, cuts at or rewrites (`.<tab>.` becomes `..`), and
 * never `.` or `..`.
 */
const SEGMENT = /^(?! )[\w\p{L}\p{M}\p{N} .~!$&'()*+,;=:@-]+(?<! )$/u;
export const isSegment = (s: string): boolean => SEGMENT.test(s) && s !== '.' && s !== '..';

/**
 * A path's segments as a file server might read them, or null when the path
 * could mean more than one file: it does not decode, or a segment, decoded, is
 * not `isSegment` (a `%` left after decoding, `%255F`, a backslash, a control
 * character, `.`, `..`, or empty other than the last). The gate sends those
 * nowhere, for anyone, rather than guess how a server resolves them. An
 * encoded space or letter decodes and passes.
 */
function segments(pathname: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const parts = decoded.split('/').slice(1);
  if (parts.at(-1) === '') parts.pop();
  return parts.every(isSegment) ? parts : null;
}

/**
 * The first path segments that are the hub's own, for anyone signed in: the
 * walkthroughs, the review API, the shared bundle, the gate's font folder,
 * and the files the hub serves at the top (shell/index.html,
 * shell/public/favicon.svg). `invite` and `_p` are reserved too but are not
 * the hub's: the gate answers a link itself, and `_p` is a prototype's.
 */
const HUB_ROOT: readonly string[] = ['guide', 'api', 'assets', '_gate', 'index.html', 'favicon.svg'];

/**
 * Which prototype a project's file belongs to, for the gate, from the path's
 * segments below the project: null for a hub path (none, or a first segment
 * in HUB_ROOT). The first segment must be one of those, `_p`, or a prototype
 * slug; anything else (`_P`, `_p;x`, `_p.`, a full-width `＿p`) belongs to
 * `''`, refused like an internal prototype. A path under `_p/` always
 * belongs to one, so its name may be no slug at all (`all.js`), which no
 * audience makes client-facing.
 */
function prototypeOfParts([first, second]: readonly string[]): string | null {
  if (first === undefined || HUB_ROOT.includes(first)) return null;
  if (first === PROTOTYPE_DIR) return second ?? '';
  return isPrototypeSlug(first) ? first : '';
}

/** The one-time link path, matched on the path as sent, as the gate always has. */
export const LINK_PATH = /^\/invite\/([\w-]{20,100})\/?$/;
/** What the gate pages load before sign-in, at the host root: the hub's face and the favicon. */
export const GATE_FONT = '/_gate/geist.woff2';
const GATE_ASSETS: readonly string[] = [GATE_FONT, '/favicon.svg'];
/**
 * The host proof `client add` asks a new client's host for: the studio gate
 * answers a GET of it with the proof's answer only when the store holds that
 * ask for the host's client. Otherwise it is a hub path like any other.
 */
export const PROOF_PATH = /^\/_gate\/proof\/([\w-]{20,100})$/;
export const proofPath = (ask: string) => `/_gate/proof/${ask}`;
/**
 * A handoff's claim, on a client's host: the studio's host sends a Studio
 * person here with a one-time token, and the gate signs them in on this host.
 */
const HANDOFF_PATH = /^\/_gate\/handoff\/([\w-]{20,100})$/;
export const handoffPath = (token: string) => `/_gate/handoff/${token}`;
/** Where the studio hub asks for a handoff, on the studio's own host: a POST of the client and the project. */
export const HANDOFF_START = '/_gate/handoff';
/**
 * Email sign-in, on a client's host and on the studio's (email.md): a POST of
 * an address asks for a code, a POST of the code uses it. The gate answers
 * them only when the studio has a mailer; otherwise each is what any other
 * path there is.
 */
export const CODE_ASK = '/_gate/code';
export const CODE_USE = '/_gate/code/use';
type CodeStep = 'ask' | 'use';
const codeStep = (pathname: string): CodeStep | null =>
  pathname === CODE_ASK ? 'ask' : pathname === CODE_USE ? 'use' : null;
/**
 * The studio site's functions, at a client host's root: the review API, and
 * the files function the gate rewrites a project's files to. The gate passes
 * them to anyone signed in; each checks the request again itself.
 */
const FUNCTIONS: readonly string[] = ['review', 'files'];

/**
 * Where a request on a studio site goes:
 *
 * - `none`: nothing; the gate's plain 404, whoever asks.
 * - `link`: `/invite/<token>`, at the host root only.
 * - `handoff`: `/_gate/handoff/<token>`, a handoff's claim, at the host root only.
 * - `asset`: the gate's font and the favicon, served before sign-in.
 * - `code`: `/_gate/code` and `/_gate/code/use`, email sign-in, when the studio has a mailer.
 * - `hub`: the client's hub page and its own files (`/`, `/index.html`, `/assets/…`, `/_gate/…`).
 * - `deck`: `/_deck/<token>/…`, a presentation's own link, and the file of its build it asks for.
 * - `api`: a function at the root (`project` null), or a project's review API, `/<project>/api/review`.
 * - `file`: a file of a project's build, as its segments ([] for the project's own page), and
 *   the prototype it belongs to (`prototypeOfParts`), read below the project.
 */
export type Where =
  | { kind: 'none' }
  | { kind: 'link'; token: string }
  | { kind: 'handoff'; token: string }
  | { kind: 'asset' }
  | { kind: 'code'; step: CodeStep }
  | { kind: 'hub' }
  | { kind: 'deck'; token: string; file: string[] }
  | { kind: 'api'; project: string | null }
  | { kind: 'file'; project: string; file: string[]; prototype: string | null };

/** Where a request goes, and the host it was sent to: lower case, no port, or '' when it is no host name. */
export type Route = { host: string } & Where;

/** A host name as a lookup key: lower case, no port, no trailing dot; '' for anything that is not one. */
export function hostName(host: string): string {
  const name = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return name.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name) ? name : '';
}

const ROOT_HUB: readonly string[] = ['assets', '_gate', 'index.html'];

/** Below a project: its review API, or one of its build's files. */
function projectRoute(project: string, rest: string[]): Where {
  if (rest[0] !== 'api') return { kind: 'file', project, file: rest, prototype: prototypeOfParts(rest) };
  return rest.length === 2 && rest[1] === 'review' ? { kind: 'api', project } : { kind: 'none' };
}

const deckRoute = ([token = '', ...file]: string[]): Where =>
  isDeckToken(token) ? { kind: 'deck', token, file } : { kind: 'none' };

function where(pathname: string): Where {
  const linked = pathname.match(LINK_PATH);
  if (linked) return { kind: 'link', token: linked[1] };
  const handoff = pathname.match(HANDOFF_PATH);
  if (handoff) return { kind: 'handoff', token: handoff[1] };
  if (GATE_ASSETS.includes(pathname)) return { kind: 'asset' };
  const step = codeStep(pathname);
  if (step) return { kind: 'code', step };
  const parts = segments(pathname);
  if (!parts) return { kind: 'none' };
  const [first, ...rest] = parts;
  if (first === undefined || ROOT_HUB.includes(first)) return { kind: 'hub' };
  if (first === DECK_DIR) return deckRoute(rest);
  if (first === 'api')
    return rest.length === 1 && FUNCTIONS.includes(rest[0])
      ? { kind: 'api', project: null }
      : { kind: 'none' };
  return isProjectSlug(first) ? projectRoute(first, rest) : { kind: 'none' };
}

/**
 * The studio hub's own files, which the studio site's build puts beside the
 * client hub (studioConfig in vite/plugin.ts): its page, and its bundle under
 * one folder. Neither is a path a client's host answers: `_studio` and
 * `studio.html` are no project slug, so routeOf sends both nowhere.
 */
export const STUDIO_DIR = '_studio';
export const STUDIO_PAGE = '/studio.html';

/**
 * Where a request on the studio's own host (`studio.<apex>`) goes. Only
 * Studio signs in here, and nothing of a client's host is answered:
 *
 * - `none`: nothing; the gate's plain 404.
 * - `link`: `/invite/<token>`, a Studio person's link.
 * - `asset`: the gate's font and the favicon, served before sign-in.
 * - `page`: `/`, the studio hub.
 * - `file`: the studio hub's bundle, below `/_studio/`.
 * - `api`: `/api/review`, where the studio hub reads every client.
 * - `handoff`: `/_gate/handoff`, where the studio hub asks to open a client.
 * - `code`: `/_gate/code` and `/_gate/code/use`, a Studio person's email sign-in.
 * - `proof`: `/_gate/proof/<ask>`, the host proof `studio create` and
 *   `studio deploy` ask the studio's own host for, as `client add` asks a client's.
 * - `mac`: `/api/mac`, the Mac door (M15), which checks a Mac's token itself
 *   and so passes the gate with no session.
 * - `connect`: `/connect`, where a signed-in Studio person allows a Mac (M3).
 * - `open`: `/open?at=<host>&to=<path>`, a page of a client's host, opened signed in.
 */
export type StudioWhere =
  | { kind: 'none' }
  | { kind: 'link'; token: string }
  | { kind: 'asset' }
  | { kind: 'page' }
  | { kind: 'file' }
  | { kind: 'api' }
  | { kind: 'handoff' }
  | { kind: 'code'; step: CodeStep }
  | { kind: 'proof'; ask: string }
  | { kind: 'mac' }
  | { kind: 'connect' }
  | { kind: 'open' };

/** The studio's own host's page that allows a Mac, and the Mac door. */
export const CONNECT_PATH = '/connect';
const MAC_DOOR = '/api/mac';

/**
 * Where a client host's sign-in page sends the studio's own people: they
 * sign in on the studio's host if they must, then go back to the page they
 * asked for (`to`) on the client's host (`at`), signed in there.
 */
const OPEN_PATH = '/open';
export const openPath = (at: string, to: string) => `${OPEN_PATH}?${new URLSearchParams({ at, to })}`;

/** The one place a request's path on the studio's own host is read. It fails closed, as routeOf does. */
export function studioRouteOf(pathname: string): StudioWhere {
  const linked = pathname.match(LINK_PATH);
  if (linked) return { kind: 'link', token: linked[1] };
  if (GATE_ASSETS.includes(pathname)) return { kind: 'asset' };
  if (pathname === '/') return { kind: 'page' };
  if (pathname === '/api/review') return { kind: 'api' };
  if (pathname === MAC_DOOR) return { kind: 'mac' };
  if (pathname === CONNECT_PATH) return { kind: 'connect' };
  if (pathname === OPEN_PATH) return { kind: 'open' };
  if (pathname === HANDOFF_START) return { kind: 'handoff' };
  const step = codeStep(pathname);
  if (step) return { kind: 'code', step };
  const proof = pathname.match(PROOF_PATH);
  if (proof) return { kind: 'proof', ask: proof[1] };
  const parts = segments(pathname);
  return parts && parts.length > 1 && parts[0] === STUDIO_DIR ? { kind: 'file' } : { kind: 'none' };
}

/**
 * The one place a studio site reads a request's path. It fails closed: a
 * path that could mean more than one file (`segments`) goes nowhere. Which client a host is, is the store's to say (a host may be a
 * codename): this names the host, never the client.
 */
export function routeOf(host: string, pathname: string): Route {
  const name = hostName(host);
  return { host: name, ...(name ? where(pathname) : { kind: 'none' }) };
}

/**
 * Whether a built prototype's entry is there for this person, asked with a
 * HEAD before it is imported. Not there: a 404 (the gate's answer for a
 * prototype this person may not open, or none at all), or a 200 that is not
 * JavaScript (the host's page for an entry that was never built). Any other
 * answer (401, 500, 503) is an error, never "not there", so an outage never
 * reads as nothing shared.
 */
export async function probeEntry(path: string, fetcher: typeof fetch): Promise<boolean> {
  const head = await fetcher(path, { method: 'HEAD', credentials: 'same-origin' });
  if (head.status === 404) return false;
  if (head.status !== 200) throw new Error(`${path} answered ${head.status}.`);
  return /javascript/.test(head.headers.get('content-type') ?? '');
}

/**
 * A prototype's entry, loaded straight away with no check first: the index
 * asks for slugs the server just named, so nearly every one is there, and a
 * check per prototype is a request spent for nothing. Only when the load
 * fails is the entry probed, to tell "not there" (null) from an outage,
 * which throws as before.
 */
export async function openEntry<T>(
  path: string,
  load: (path: string) => Promise<T>,
  fetcher: typeof fetch,
): Promise<T | null> {
  try {
    return await load(path);
  } catch (error) {
    if (await probeEntry(path, fetcher)) throw error;
    return null;
  }
}
