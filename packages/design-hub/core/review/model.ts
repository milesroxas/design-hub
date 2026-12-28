// The review domain: people who may comment on the deployed prototypes, and
// the comments they leave, pinned to a prototype, its state and an element.
// Pure: no I/O, no environment. Every limit and rule lives here once and is
// enforced by the service, whichever adapter (Vercel, Vite dev, the CLI)
// calls it.

import { CONTROL_KINDS, type ControlKind, isControlId } from '../controls.ts';
import { SLUG } from '../feature.ts';
import { isBuildId } from '../files.ts';
import { hostName, isClientSlug, isProjectSlug } from '../prototype.ts';

/** Which side a person is on: the studio that makes the work, or the client it is for. */
export const PERSON_KINDS = ['studio', 'client'] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

/**
 * Who a thread is for. Internal stays inside the studio; client-facing is
 * read by everyone. Fixed when the thread is made: no op changes it.
 */
const AUDIENCES = ['internal', 'client'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** How a comment is triaged: something broken, a design opinion, or the words. */
export const KINDS = ['bug', 'taste', 'copy'] as const;
export type Kind = (typeof KINDS)[number];

/** How long an unused sign-in link lasts. A link signs in one device, then stops working. */
export const LINK_DAYS = 14;

/**
 * How long a person keeps access: three months, six months, or open-ended.
 * The project sets a default; Studio can set it for one person.
 */
export const ACCESS = ['3m', '6m', 'open'] as const;
export type Access = (typeof ACCESS)[number];
/** The project default when none is set. */
export const DEFAULT_ACCESS: Access = '3m';
/**
 * How long a studio site's instance keeps a host's answer (server/hosts.ts):
 * archiving a client, or adding one, takes effect on every instance within it.
 */
export const HOST_SECONDS = 60;
/** How long a handoff lasts: Studio opens a client from the studio's host, and the client's host claims it within this. */
export const HANDOFF_SECONDS = 60;

/**
 * The studio's own host (`studio.<apex>`): its entry in the store's `hosts`,
 * in place of a client's slug, and the client a session on it is signed to.
 * Never a client's slug (RESERVED_CLIENTS), so no client host is ever it.
 */
export const STUDIO_SITE = 'studio';
/** What a studio site's host serves: one client, the studio's own host, or nothing. */
export type Site = Client | typeof STUDIO_SITE | null;

const ACCESS_MONTHS: Record<Exclude<Access, 'open'>, number> = { '3m': 3, '6m': 6 };

/** When access given at `from` ends, as an ISO time, or null for open-ended. */
export function accessEnd(access: Access, from: Date): string | null {
  if (access === 'open') return null;
  // On the same day of the month, or the target month's last day when it is shorter (30 Nov + 3m is 28 Feb).
  const end = new Date(from.getTime());
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + ACCESS_MONTHS[access]);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, last));
  return end.toISOString();
}

export const LIMITS = {
  name: 80,
  team: 80,
  body: 4000,
  url: 2000,
  target: 500,
  targetText: 120,
  dialsChars: 8000,
  stateChars: 8000,
  states: 50,
  stateName: 120,
} as const;

export type Person = {
  id: string;
  name: string;
  /** The group a person belongs to, shown beside their name: the studio, or the client's company. */
  team: string;
  kind: PersonKind;
  /**
   * The client a Client belongs to, or null for Studio, who works in every
   * client. Never stored in the profile: it is where the person's records live.
   */
  client: string | null;
  /**
   * The address they sign in with by code (lower case, trimmed), or null for
   * links only. Within one client's people, or the studio's own, one live
   * person holds an address (`emails` in store.ts). A profile stored before
   * email existed reads as null.
   */
  email: string | null;
  /** When their access ends (ISO time), or null for open-ended. Their sessions end with it. */
  accessEndsAt: string | null;
  createdAt: string;
  revokedAt: string | null;
  /** Bumped on revoke and on sign out everywhere, which ends every session signed with the old one. */
  epoch: number;
  /**
   * The clients a person may see: `'all'` for a Studio person, null for a
   * Client, who sees their own client alone (M7). `'all'` is the one value
   * there is until scoping gets a plan of its own. A profile stored before
   * this reads as `'all'` for Studio and null for a Client (clientsOf).
   */
  clients: 'all' | null;
  /** Their GitHub username (isGithub), or null. A profile stored before this reads as null. */
  github: string | null;
  /** Who added them, as they were then; absent on a profile stored before it was kept. */
  addedBy?: Author;
};

/**
 * A Studio person's role, read from the studio's `settings.owner` and never
 * stored on a person (M13): the owner runs the studio's own people, a member
 * does everything else a Studio person does (roleOf in policy.ts).
 */
export type Role = 'owner' | 'member';

/**
 * The id the commands that hold the store's keys act under (the CLI's
 * actor). They act as the owner (M13): whoever holds the keys can already do
 * anything to the store. No stored person has it (newId gives 19
 * characters), so no session, link or handoff ever names it.
 */
export const KEY_HOLDER = 'cli';

/** The clients a person of `kind` may see, from what their profile stores: Studio's `'all'`, absent included; a Client's always null. */
export const clientsOf = (kind: PersonKind, stored: unknown): 'all' | null =>
  kind === 'studio' && (stored === undefined || stored === 'all') ? 'all' : null;

/**
 * A GitHub username by GitHub's own rule: 1 to 39 letters, digits and
 * hyphens, no hyphen first or last, and never two together.
 */
export const isGithub = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(v);
const GITHUB_PROBLEM = 'github: Type their username, such as max-example.';

/**
 * A GitHub repo's name by GitHub's own rule: 1 to 100 letters, digits, `.`,
 * `-` and `_`. Never `.`, nothing with `..`, and no `-` first, so a name can
 * never read as a path or as an option to a command. A name ending in `.git`
 * is refused too: a clone address drops it, so it could never match the
 * copy's origin (the CLI drops it from what a person pastes).
 */
const isRepoName = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^(?!-)[\w.-]{1,100}$/.test(v) &&
  v !== '.' &&
  !v.includes('..') &&
  !/\.git$/i.test(v);

/**
 * A project's source (M4): a repo on GitHub, its owner a GitHub username or
 * organization (the same rule) and its name. The studio records it; the
 * share rule of M18 checks the copy against it.
 */
export type Repo = { host: 'github'; owner: string; name: string };

const isRepo = (v: unknown): v is Repo =>
  isRecord(v) && v.host === 'github' && isGithub(v.owner) && isRepoName(v.name);

/**
 * A project's repo as the studio records it: the repo, who set it and when
 * (setRepo). The person who set it, or the owner, may change or clear it. A
 * repo recorded before this was kept reads with no one (null).
 */
export type RecordedRepo = Repo & { by: Author | null; at: string | null };

const isAuthorRecord = (v: unknown): v is Author =>
  isRecord(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.team === 'string';

/** A stored repo record, well formed, or null. */
function readRepo(v: unknown): RecordedRepo | null {
  if (!isRepo(v)) return null;
  const { by, at } = v as { by?: unknown; at?: unknown };
  return {
    host: v.host,
    owner: v.owner,
    name: v.name,
    by: isAuthorRecord(by) ? { id: by.id, name: by.name, team: by.team } : null,
    at: typeof at === 'string' ? at : null,
  };
}

export const REPO_PROBLEM = 'repo: a GitHub repo as <owner>/<name>, such as acme/rebrand';

/** A repo as `<owner>/<name>` names it, by GitHub's rules for both, or null for anything else. */
export function repoOf(text: unknown): Repo | null {
  const [owner, name, ...rest] = typeof text === 'string' ? text.split('/') : [];
  const repo = { host: 'github' as const, owner, name };
  return rest.length === 0 && isRepo(repo) ? repo : null;
}

/** The same repo: GitHub compares owner and name with no regard to case. */
export const sameRepo = (a: Repo | null, b: Repo | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.name.toLowerCase() === b.name.toLowerCase());

/** `<owner>/<name>`, as a person reads it and the CLI takes it. */
export const repoName = (r: Repo): string => `${r.owner}/${r.name}`;

/** A repo the door is sent, as `<owner>/<name>`, or null to clear it: checked by GitHub's rules, nothing else passes. */
export function checkRepo(input: unknown): Checked<Repo | null> {
  if (input === null) return { ok: true, value: null };
  const repo = repoOf(input);
  return repo ? { ok: true, value: repo } : { ok: false, problems: [REPO_PROBLEM] };
}

/**
 * Where an op runs: one client, and one of its projects for anything about
 * prototypes and comments. Every service method takes one, every store key is
 * built from one (store.ts), and a Client acts only inside their own client.
 */
export type Scope = { client: string; project?: string };

/**
 * The one client of this machine's own store, which `design-hub dev` and
 * `--local` commands use (LOCAL_SCOPE in server/local.ts). It has no record
 * and is never added or archived, so ops in it need none (`allow` in
 * service.ts), and no studio may add a client by this name.
 */
export const LOCAL_CLIENT = 'site';

/**
 * The studio's own projects (internal.md, I4): a client record like any
 * other, on its own host (`internal.<apex>`), added and proven by `client
 * add internal`, but Studio's alone. No Client is ever in its scope and it
 * has no people of its own (inScope and can in policy.ts), and only a Studio
 * session holds on its host (the gate).
 */
export const INTERNAL_SPACE = 'internal';

/** A slug a studio's client can have: a client slug, and never the local store's. */
export const isStudioClient = (slug: unknown): slug is string => isClientSlug(slug) && slug !== LOCAL_CLIENT;
/** A project request's id (requests.ts), as newId makes them: base 36 time, then hex. */
export const isRequestId = (v: unknown): v is string => typeof v === 'string' && /^[a-z\d]{10,40}$/.test(v);
/** What a slug that cannot be a studio's client is told. */
export const STUDIO_CLIENT_SLUG = 'slug: kebab-case, and not studio, www, api or site';

/**
 * A client of the studio: one host (`<client>.<apex>`, or a codename below
 * the apex), every project of it, its Client people. An archived client's
 * host is the plain 404. `access` is its default access length, unused until
 * clients set one. `provenAt` is when its host proved it is this studio's
 * site (endProof in service.ts); until then the client is still being added
 * (isAdded).
 */
export type Client = {
  slug: string;
  host: string;
  name: string;
  access: Access | null;
  createdAt: string;
  archivedAt: string | null;
  provenAt: string | null;
};

/**
 * Whether a client has finished being added: its host has proved it is this
 * studio's site. A record with no such mark is still being added, whatever
 * became of its proof, so nothing of a project and no sign-in link goes to
 * its host, and `client add` with the same flags finishes it.
 */
export const isAdded = (client: Client): boolean => client.provenAt !== null;

/** A project of one client, served at `/<slug>/` on its host from the build `build` points at, or not at all while it is null. */
export type Project = {
  slug: string;
  client: string;
  name: string;
  build: string | null;
  createdAt: string;
  /** Who started it, as they were then; absent on a project stored before it was kept. */
  createdBy?: Author;
  /**
   * The share that put `build` live (M10): who sent it, from which commit
   * (null when the project is not a git repo), and when. Recorded, not shown
   * yet; absent on a build that went live before shares were recorded.
   */
  shared?: Shared;
  /** The project's source on GitHub (M4), or null; a project stored before this reads as null (readProject). */
  repo: RecordedRepo | null;
};

/** Who shared a project's live build, from which commit, and when (M10). */
export type Shared = { by: Author; commit: string | null; at: string };

/** A one-time sign-in link, stored under the hash of its token and deleted when used. */
export type Link = { person: string; expiresAt: string };

/**
 * A person's one live sign-in code (`codes` in store.ts): an HMAC of the code
 * under a key the service is given, never the code or a bare digest, since
 * 8 digits can be tried in full. A new code replaces it; a right answer
 * removes it.
 */
export type Code = { hash: string; expiresAt: string; sentAt: string };

/** The code rules (E6): 8 digits, 10 minutes, 5 wrong tries, one a minute and 5 an hour per person. */
export const CODE = { digits: 8, minutes: 10, tries: 5, gapSeconds: 60, perHour: 5 } as const;

/**
 * A Mac a Studio person let in (M3): stored with the studio under the hash of
 * its token (`devices` in store.ts), written once when `join` collects the
 * token and deleted when the Mac is removed, so nothing can bring a removed
 * Mac back. When it was last used is kept beside it (`seen`) and read into
 * `lastUsedAt`; never the token.
 */
export type Device = { id: string; person: string; name: string; createdAt: string; lastUsedAt: string };

/**
 * The rules for letting a Mac in (M3): a code of 8 letters for the person to
 * check, good for 10 minutes and used once; "last used" written at most once
 * an hour; a Mac unused for 90 days must join again. The letters leave out
 * vowels and look-alikes, so a code never spells a word and reads one way.
 */
export const MAC = {
  letters: 'BCDFGHJKLMNPQRSTVWXZ',
  length: 8,
  minutes: 10,
  seenHours: 1,
  idleDays: 90,
  nameLength: 80,
} as const;

/**
 * The Mac door's API number (M14): it goes up only when a call to `/api/mac`
 * changes shape. The CLI sends MAC_API on every call; the site serves the
 * range MAC_APIS and answers it on every call, so either side can tell the
 * other is too old.
 */
export const MAC_API = 1;
export const MAC_APIS = { min: 1, max: 1 } as const;
/**
 * The door's words for an op it does not have. A site on this API number
 * that says it is older than this CLI: ops are added without raising it.
 */
export const UNKNOWN_OP = 'Unknown op.';
/** The door's words when the host the call reached is not the studio's own. */
export const NOT_THE_STUDIO = 'Not found.';

/** A code as a person reads it: two groups of four, `BCDF-GHJK`. */
export const showCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** A typed or linked code as it is stored: its letters, upper case, without the hyphen or spaces; null when it cannot be one. */
export function macCodeOf(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 20) return null;
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return code.length === MAC.length && [...code].every((c) => MAC.letters.includes(c)) ? code : null;
}

/** A Mac's name as `join` sends it (its ComputerName): printable, trimmed, at most MAC.nameLength characters; null for none. */
export function macNameOf(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  const name = input.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return name ? [...name].slice(0, MAC.nameLength).join('') : null;
}

/**
 * A handoff: a Studio person, signed in on the studio's host, opening one
 * client's hub (or one of its projects) on that client's host. Stored with
 * the client under the hash of its token, deleted when its host claims it,
 * good for HANDOFF_SECONDS. `project` is a project of the client with a
 * build when it was made, or null for the client's hub; `prototype`, one
 * prototype's slug in that project to open on, absent for the project's home.
 * `path`: the page of the client's host to open instead, when the person
 * came from that page's sign-in; the gate checks it is a path on the host.
 */
export type Handoff = {
  person: string;
  project: string | null;
  prototype?: string;
  path?: string;
  expiresAt: string;
};

/** A comment's author as it was when they wrote it, so a revoked person's comments still read. */
export type Author = Pick<Person, 'id' | 'name' | 'team'>;

export type Anchor = {
  prototype: string;
  feature: string;
  /** Path, query and hash when the comment was written: reopening it reopens the state. */
  url: string;
  /** Every dial panel's values by panel name, so the state includes what the dials were set to. */
  dials: Record<string, Record<string, unknown>>;
  /**
   * State the prototype keeps for itself (a step, an open card), by the name it
   * registered with @kit/kept-state. Absent on comments written before it existed.
   */
  state?: Record<string, unknown>;
  /** A CSS selector for the element the pin sits on, or null for the page as a whole. */
  target: string | null;
  /**
   * The element's words when the comment was written, cut short. The selector
   * is a path of positions, so on another route, or another state of the
   * page, it can find an unrelated element; a pin shows only while its
   * element still reads the same. Absent on comments written before it existed.
   */
  text?: string;
  /** Where on the target, as fractions of its box. */
  offset: { x: number; y: number } | null;
  viewport: { width: number; height: number };
};

export type Triage = {
  kind: Kind | null;
  /** A row of the prototype README's States table. */
  state: string | null;
  by: 'jev' | 'person';
  confidence: number | null;
  /** Who sorted it, when a person did; absent for Jev, and on a triage stored before it was kept. */
  person?: Author;
};

export type Comment = {
  id: string;
  /** The root comment's id; a root's thread is its own id. */
  thread: string;
  author: Author;
  body: string;
  createdAt: string;
  editedAt: string | null;
  /** Roots only. */
  anchor: Anchor | null;
  status: 'open' | 'resolved';
  resolvedBy: Author | null;
  /** Who last reopened it, when anyone has since it was kept. */
  reopenedBy?: Author;
  triage: Triage | null;
  /** The thread's audience. Set on the root when it is made and copied onto every reply; never changed. */
  audience: Audience;
  /**
   * The thread's number on its prototype and audience, from 1, copied onto every reply.
   * Internal and client-facing threads count apart, so a Client's numbers run 1, 2, 3 with no
   * gap where an internal thread sits; `threadLabel` tells the two apart. Never reused, so a
   * deleted thread moves no other number. 0 for a thread stored before numbers existed.
   */
  number: number;
};

/**
 * How a thread is named in words, for a screen reader and an agent: `I2` for internal thread 2,
 * `2` for client-facing thread 2, '' for a thread stored before numbers. The pin, the card
 * and `comments pull` use it, so "fix I2" names one thread. The pin and the card's badge show
 * the bare number; their amber says internal.
 */
export const threadLabel = (c: Pick<Comment, 'audience' | 'number'>): string =>
  !c.number ? '' : c.audience === 'internal' ? `I${c.number}` : String(c.number);

/**
 * A stored comment as the rules read it. A record with no audience, or one
 * that is not a known value, is internal: a missing field never shows a
 * Client anything. A missing or broken number reads as 0, no number.
 */
export function readComment(json: string): Comment {
  const c = JSON.parse(json) as Comment;
  const audience: Audience = c.audience === 'client' ? 'client' : 'internal';
  const number = Number.isInteger(c.number) && c.number > 0 ? c.number : 0;
  return { ...c, audience, number };
}

const isText = (v: unknown) => typeof v === 'string';
const isTextOrNull = (v: unknown) => v === null || typeof v === 'string';

/** What a stored profile must hold to be a person; anything else is no person at all. */
const PROFILE_RULES: [string, (v: unknown) => boolean][] = [
  ['id', (v) => isText(v) && v !== ''],
  ['name', isText],
  ['team', isText],
  ['kind', (v) => PERSON_KINDS.includes(v as PersonKind)],
  // Absent on a profile stored before email existed: it reads as null (no migration).
  ['email', (v) => v === undefined || isTextOrNull(v)],
  // Absent on a profile stored before them: clientsOf and null (no migration).
  ['clients', (v) => v === undefined || v === null || v === 'all'],
  ['github', (v) => v === undefined || v === null || isGithub(v)],
  ['accessEndsAt', isTextOrNull],
  ['createdAt', isText],
];

/** What a person's profile record holds: everything but revocation, epoch and client, which live elsewhere. */
export type Profile = Omit<Person, 'revokedAt' | 'epoch' | 'client'>;

/** Whether a stored profile is well formed. */
export function isProfile(v: unknown): v is Profile {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return PROFILE_RULES.every(([key, ok]) => ok(o[key]));
}

/**
 * Whether someone may sign in at `at`: not revoked, and an access end that is
 * open (null) or a parseable time still ahead. An access end that does not
 * parse is no access.
 */
export function hasAccess(p: Pick<Person, 'revokedAt' | 'accessEndsAt'>, at: Date): boolean {
  if (p.revokedAt !== null) return false;
  if (p.accessEndsAt === null) return true;
  const end = Date.parse(p.accessEndsAt);
  return Number.isFinite(end) && end > at.getTime();
}

export const authorOf = (p: Person): Author => ({ id: p.id, name: p.name, team: p.team });
export const isRoot = (c: Comment) => c.thread === c.id;

// Every input from outside goes through one of these checks.

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: string[] };

/** What a refusal says when it names fields only: the panel then shows the fields' problems. */
export const NOT_VALID = 'Some fields are not valid.';
/** What a refusal says when an address is the one thing wrong, so a person reads a sentence, not a field. */
export const NOT_AN_EMAIL =
  'That is not an email address. Use one such as name@example.com, or leave it empty.';

const text = (v: unknown, path: string, max: number, problems: string[]): string => {
  if (typeof v !== 'string' || !v.trim()) {
    problems.push(`${path}: required`);
    return '';
  }
  const s = v.trim();
  if (s.length > max) problems.push(`${path}: ${max} characters at most`);
  return s;
};

const fraction = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const size = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100_000;

const isAccess = (v: unknown): v is Access => ACCESS.includes(v as Access);
const ACCESS_PROBLEM = `access: one of ${ACCESS.join(', ')}`;

export function checkAccess(input: unknown): Checked<Access> {
  return isAccess(input) ? { ok: true, value: input } : { ok: false, problems: [ACCESS_PROBLEM] };
}

/**
 * What an address may be: the form a browser's email field takes (WHATWG),
 * lower case, 254 characters at most. Nothing in it can split a mail header
 * or name a second recipient: no space, comma, semicolon, angle bracket or quote.
 */
const EMAIL =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const EMAIL_MAX = 254;
export const EMAIL_PROBLEM = 'email: an address such as name@example.com, or empty for links only';

/** An address as stored: trimmed and lower case, or null when it is not one. */
export function emailOf(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const address = input.trim().toLowerCase();
  return address.length <= EMAIL_MAX && EMAIL.test(address) ? address : null;
}

/** An address as Studio sets it: null, or empty, is links only; anything else must be an address. */
export function checkEmail(input: unknown): Checked<string | null> {
  if (input === null || (typeof input === 'string' && input.trim() === '')) return { ok: true, value: null };
  const address = emailOf(input);
  return address ? { ok: true, value: address } : { ok: false, problems: [EMAIL_PROBLEM] };
}

/**
 * `team` absent: the service fills it, the studio's name for Studio and the
 * client's for a Client. `email` absent is links only. `github` is Studio's
 * alone, and optional.
 */
export type PersonInput = Pick<Person, 'name' | 'kind' | 'email' | 'github'> & {
  team?: string;
  access: Access | null;
};

/** A GitHub username as given (empty is none, as an address is), Studio's alone; a problem pushed for anything else. */
function githubOf(input: unknown, kind: unknown, problems: string[]): string | null {
  const github = typeof input === 'string' ? input.trim() || null : (input ?? null);
  if (github === null) return null;
  if (!isGithub(github)) problems.push(GITHUB_PROBLEM);
  else if (kind !== 'studio') problems.push('github: Studio people only');
  return isGithub(github) ? github : null;
}

export function checkPersonInput(input: unknown): Checked<PersonInput> {
  const i = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const name = text(i.name, 'name', LIMITS.name, problems);
  const email = checkEmail(i.email ?? null);
  if (!email.ok) problems.push(...email.problems);
  const team = i.team === undefined ? undefined : text(i.team, 'team', LIMITS.team, problems);
  // Most people added are on the client's side; Studio is the deliberate choice.
  const kind = i.kind ?? 'client';
  if (!PERSON_KINDS.includes(kind as PersonKind)) problems.push(`kind: one of ${PERSON_KINDS.join(', ')}`);
  // Absent, the service picks: the project default for a Client, open-ended for Studio.
  const access = i.access ?? null;
  if (access !== null && !isAccess(access)) problems.push(ACCESS_PROBLEM);
  const github = githubOf(i.github, kind, problems);
  return problems.length
    ? { ok: false, problems }
    : {
        ok: true,
        value: {
          name,
          ...(team === undefined ? {} : { team }),
          kind: kind as PersonKind,
          email: email.ok ? email.value : null,
          github,
          access: access as Access | null,
        },
      };
}

export type ClientInput = Pick<Client, 'slug' | 'host' | 'name'>;

/** A new client: a client slug, the host name it is served on (lower case), and its name. */
export function checkClientInput(input: unknown): Checked<ClientInput> {
  const i = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const name = text(i.name, 'name', LIMITS.name, problems);
  if (!isStudioClient(i.slug)) problems.push(STUDIO_CLIENT_SLUG);
  const host = typeof i.host === 'string' ? hostName(i.host) : '';
  if (!host || host !== i.host) problems.push('host: a host name in lower case, such as acme.example.com');
  return problems.length
    ? { ok: false, problems }
    : { ok: true, value: { slug: i.slug as string, host, name } };
}

export type ProjectInput = Pick<Project, 'slug' | 'name'>;

/**
 * A new project: a project slug (never a path the gate answers itself) and
 * its name, plain text with no control or direction characters, so it reads
 * on every page as it was typed.
 */
export function checkProjectInput(input: unknown): Checked<ProjectInput> {
  const i = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const name = text(i.name, 'name', LIMITS.name, problems);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
  if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name))
    problems.push('name: no control characters');
  if (!isProjectSlug(i.slug)) problems.push('slug: kebab-case, and not a path the hub answers itself');
  return problems.length ? { ok: false, problems } : { ok: true, value: { slug: i.slug as string, name } };
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** A stored client, or null for anything that is not a well-formed one. */
export function readClient(json: string | null): Client | null {
  const c = safeJson(json);
  if (!isRecord(c) || !isClientSlug(c.slug) || typeof c.host !== 'string' || !isText(c.name)) return null;
  if (!isText(c.createdAt) || !isTextOrNull(c.archivedAt) || !isTextOrNull(c.provenAt)) return null;
  return c as Client;
}

/** A stored project, or null for anything that is not a well-formed one. */
export function readProject(json: string | null): Project | null {
  const p = safeJson(json);
  if (!isRecord(p) || !isProjectSlug(p.slug) || !isClientSlug(p.client) || !isText(p.name)) return null;
  if (!isText(p.createdAt) || !(p.build === null || isBuildId(p.build))) return null;
  return { ...(p as Project), repo: readRepo(p.repo) };
}

function safeJson(json: string | null): unknown {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

/** A new thread's audience as asked: one of AUDIENCES, or null when none is given. */
export function checkAudience(input: unknown): Checked<Audience | null> {
  if (input === undefined || input === null) return { ok: true, value: null };
  return AUDIENCES.includes(input as Audience)
    ? { ok: true, value: input as Audience }
    : { ok: false, problems: [`audience: one of ${AUDIENCES.join(', ')}`] };
}

/** A prototype's audience as Studio sets it: one of AUDIENCES, required. */
export function checkPrototypeAudience(input: unknown): Checked<Audience> {
  return AUDIENCES.includes(input as Audience)
    ? { ok: true, value: input as Audience }
    : { ok: false, problems: [`audience: one of ${AUDIENCES.join(', ')}`] };
}

/** One control's mark as Studio sets it: which kind, its id, and who it is for. */
export function checkControl(input: {
  kind: unknown;
  id: unknown;
  audience: unknown;
}): Checked<{ kind: ControlKind; id: string; audience: Audience }> {
  const problems: string[] = [];
  if (!CONTROL_KINDS.includes(input.kind as ControlKind))
    problems.push(`kind: one of ${CONTROL_KINDS.join(', ')}`);
  if (!isControlId(input.id)) problems.push('id: the control’s name, one line of at most 200 characters');
  if (!AUDIENCES.includes(input.audience as Audience))
    problems.push(`audience: one of ${AUDIENCES.join(', ')}`);
  return problems.length
    ? { ok: false, problems }
    : {
        ok: true,
        value: {
          kind: input.kind as ControlKind,
          id: input.id as string,
          audience: input.audience as Audience,
        },
      };
}

/** Whose view of the comments is asked for: a person kind, or null for the caller's own. */
export function checkViewAs(input: unknown): Checked<PersonKind | null> {
  if (input === undefined || input === null) return { ok: true, value: null };
  return PERSON_KINDS.includes(input as PersonKind)
    ? { ok: true, value: input as PersonKind }
    : { ok: false, problems: [`viewAs: one of ${PERSON_KINDS.join(', ')}`] };
}

export function checkBody(body: unknown): Checked<string> {
  const problems: string[] = [];
  const value = text(body, 'body', LIMITS.body, problems);
  return problems.length ? { ok: false, problems } : { ok: true, value };
}

const isSlug = (v: unknown) => typeof v === 'string' && SLUG.test(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const PATH_BASE = 'https://path.invalid';
/**
 * A path on the page's own site. Starting with `/` is not enough: a browser
 * reads `//host`, `/\host` and `/<tab>/host` as another site, so the path is
 * resolved the way a browser would and must stay on the same origin.
 */
export function isSitePath(v: unknown): v is string {
  if (typeof v !== 'string' || !v.startsWith('/')) return false;
  try {
    return new URL(v, PATH_BASE).origin === PATH_BASE;
  } catch {
    return false;
  }
}

/** One rule per field: the field, whether a value passes, and what the field must be. */
const ANCHOR_RULES: [keyof Anchor, (v: unknown) => boolean, string][] = [
  ['prototype', isSlug, 'a prototype slug'],
  ['feature', (v) => v === '' || isSlug(v), 'a feature slug or empty'],
  [
    'url',
    (v) => isSitePath(v) && v.length <= LIMITS.url,
    `a path on this site starting with /, ${LIMITS.url} characters at most`,
  ],
  [
    'dials',
    (v) => isObject(v) && JSON.stringify(v).length <= LIMITS.dialsChars,
    `an object of panels, ${LIMITS.dialsChars} characters at most`,
  ],
  [
    'state',
    (v) => isObject(v) && JSON.stringify(v).length <= LIMITS.stateChars,
    `an object of named values, ${LIMITS.stateChars} characters at most`,
  ],
  [
    'target',
    (v) => v === null || (typeof v === 'string' && v.length <= LIMITS.target),
    `a selector, ${LIMITS.target} characters at most, or null`,
  ],
  [
    'text',
    (v) => v === undefined || (typeof v === 'string' && v.length <= LIMITS.targetText),
    `the element's words, ${LIMITS.targetText} characters at most`,
  ],
  [
    'offset',
    (v) => v === null || (isObject(v) && fraction(v.x) && fraction(v.y)),
    'x and y from 0 to 1, or null',
  ],
  ['viewport', (v) => isObject(v) && size(v.width) && size(v.height), 'width and height in pixels'],
];

export function checkAnchor(input: unknown): Checked<Anchor> {
  const given = isObject(input) ? input : {};
  // Absent optional fields take their empty form before the rules run.
  const a: Record<string, unknown> = { dials: {}, state: {}, target: null, offset: null, ...given };
  const problems = ANCHOR_RULES.filter(([key, passes]) => !passes(a[key])).map(
    ([key, , must]) => `anchor.${key}: ${must}`,
  );
  if (problems.length) return { ok: false, problems };
  // Every rule passed, so each field holds its Anchor type.
  const { prototype, feature, url, dials, state, target, text, offset, viewport } = a as unknown as Anchor;
  return {
    ok: true,
    value: {
      prototype,
      feature,
      url,
      dials,
      state,
      target,
      ...(text === undefined ? {} : { text }),
      offset,
      viewport,
    },
  };
}

/** The README states a client offers for triage: trimmed, capped, de-duplicated. */
export function checkStates(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const names = input
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim().slice(0, LIMITS.stateName));
  return [...new Set(names.filter(Boolean))].slice(0, LIMITS.states);
}

export function checkTriage(
  input: unknown,
  states: string[] | null,
): Checked<Pick<Triage, 'kind' | 'state'>> {
  const t = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const kind = t.kind ?? null;
  if (kind !== null && !KINDS.includes(kind as Kind))
    problems.push(`triage.kind: one of ${KINDS.join(', ')}, or null`);
  const state = t.state ?? null;
  if (
    state !== null &&
    (typeof state !== 'string' || state.length > LIMITS.stateName || (states && !states.includes(state)))
  )
    problems.push('triage.state: a row of the States table, or null');
  return problems.length
    ? { ok: false, problems }
    : { ok: true, value: { kind: kind as Kind | null, state: state as string | null } };
}
