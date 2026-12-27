// The review use cases over the storage port. Every adapter (the Vercel
// function, the Vite dev server, the CLI) builds one of these and calls it;
// none of them touches the store directly, so the rules in model.ts and
// policy.ts hold everywhere. Writes are per record (one hash field per
// person, per comment), so two people commenting at once never collide;
// two edits of the same comment at once keep the last.
//
// Every method takes the Scope it runs in first, and every key it reads or
// writes is built from that scope (keyOf in store.ts). A person outside the
// scope gets the answer an unknown id gets, never forbidden, so no answer
// says what another client holds.
import { base64url, hex, sha256 } from '../bytes.ts';
import { type ControlKind, controlField, type Marks, readMarks } from '../controls.ts';
import { isBuildId } from '../files.ts';
import { hostName, isClientSlug, isProjectSlug, isPrototypeSlug } from '../prototype.ts';
import {
  type Brand,
  brandOf,
  checkLogo,
  checkName,
  checkStudioName,
  type Logo,
  type LogoMeta,
  logoBytes,
  readLogoMeta,
} from './brand.ts';
import { deckOps } from './decks.ts';
import { deviceOps } from './devices.ts';
import { githubOps } from './github.ts';
import {
  type Access,
  type Anchor,
  type Audience,
  accessEnd,
  authorOf,
  type Checked,
  type Client,
  CODE,
  type Code,
  type Comment,
  checkAccess,
  checkAnchor,
  checkAudience,
  checkBody,
  checkClientInput,
  checkControl,
  checkEmail,
  checkPersonInput,
  checkProjectInput,
  checkPrototypeAudience,
  checkRepo,
  checkStates,
  checkTriage,
  checkViewAs,
  clientsOf,
  DEFAULT_ACCESS,
  EMAIL_PROBLEM,
  emailOf,
  HANDOFF_SECONDS,
  type Handoff,
  HOST_SECONDS,
  hasAccess,
  INTERNAL_SPACE,
  isAdded,
  isGithub,
  isProfile,
  isRecord,
  isRoot,
  isStudioClient,
  KEY_HOLDER,
  LIMITS,
  LINK_DAYS,
  type Link,
  LOCAL_CLIENT,
  NOT_AN_EMAIL,
  NOT_VALID,
  type Person,
  type PersonKind,
  type Profile,
  type Project,
  type RecordedRepo,
  type Role,
  readClient,
  readComment,
  readProject,
  repoName,
  type Scope,
  type Site,
  STUDIO_SITE,
  sameRepo,
  type Triage,
} from './model.ts';
import {
  type Action,
  audienceFor,
  can,
  inScope,
  isStudioWide,
  ownsStudio,
  roleOf,
  viewOf,
  visibleTo,
} from './policy.ts';
import { requestOps } from './requests.ts';
import { type Build, buildsIn, readBuildEntry, shareOps } from './shares.ts';
import { type KV, keyOf, sweepPrefix } from './store.ts';

export type ErrorCode = 'unauthorized' | 'forbidden' | 'not_found' | 'invalid' | 'conflict';

/** What a refusal over fields says: a sentence when the address is the one thing wrong, else that fields are not valid. */
const notValid = (problems: string[]) =>
  problems.length === 1 && problems[0] === EMAIL_PROBLEM ? NOT_AN_EMAIL : NOT_VALID;

/** What a refusal may add for a command to act on: a reason by name (the Mac door answers it as `code`) and what to do. */
export type Said = { reason?: string; fix?: string };

/** What a refused brand says: the one sentence for its one problem, else the fields'. */
const brandRefusal = (problems: string[]) =>
  problems.length > 1
    ? NOT_VALID
    : problems[0].startsWith('logo:')
      ? 'Use a PNG, JPEG or SVG logo of 40 KB at most.'
      : `Give the studio a name of ${LIMITS.team} characters at most, with no control characters.`;
/** What a refused name of one's own says. */
const NAME_REFUSAL = `Give a name of ${LIMITS.name} characters at most, with no control characters.`;

export class ReviewError extends Error {
  code: ErrorCode;
  problems: string[];
  said: Said;
  constructor(code: ErrorCode, message: string, problems: string[] = [], said: Said = {}) {
    super(message);
    this.code = code;
    this.problems = problems;
    this.said = said;
  }
}

export type TriageInput = { body: string; prototype: string; url: string; states: string[] };
/** Classifies a new comment; null when it cannot (TypeSafe off, slow, unsure). */
export type Triager = (input: TriageInput) => Promise<Triage | null>;

export type Deps = {
  now: () => Date;
  random: (bytes: number) => Uint8Array;
  triage: Triager | null;
  /**
   * The key a sign-in code is stored under, as an HMAC (on a studio site, the
   * gate's secret). The service reads no environment: a caller that makes or
   * checks codes gives it; without one, askCode and useCode throw.
   */
  codeKey: string | null;
};

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

const defaults: Deps = {
  now: () => new Date(),
  random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  triage: null,
  codeKey: null,
};

const encoder = new TextEncoder();

/** HMAC-SHA256 of `message` under `key`, as hex. */
async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode(message))));
}

/** Whether two hex digests are equal, looking at every character whatever differs. */
function sameDigest(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

/** What a typed code is: its digits, spaces allowed between them, exactly CODE.digits of them; else null. */
function codeOf(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const digits = input.replace(/\s+/g, '');
  return digits.length === CODE.digits && /^\d+$/.test(digits) ? digits : null;
}

/** A stored code that is well formed, or null. */
function readCode(json: string | null): Code | null {
  try {
    const c = json === null ? null : JSON.parse(json);
    return c && typeof c.hash === 'string' && typeof c.expiresAt === 'string' && typeof c.sentAt === 'string'
      ? { hash: c.hash, expiresAt: c.expiresAt, sentAt: c.sentAt }
      : null;
  } catch {
    return null;
  }
}

/** What a link's token looks like: 32 random bytes, base64url. Anything else is never looked up. */
const LINK_TOKEN = /^[\w-]{20,100}$/;
const linkKey = async (token: string) => hex(await sha256(token));

/**
 * What a link or a code was claimed by, for a second press (email.md,
 * section 3): the person, their epoch then, a hash of the browser's `try`
 * cookie (null when it sent none), and when.
 */
type Claim = { person: string; epoch: number; by: string | null; at: string };
/** How long a claim stands for the browser that made it: a second press of the same link or code inside it signs that browser in. */
const CLAIM_SECONDS = 60;

function readClaim(json: string | null): Claim | null {
  try {
    const c = json === null ? null : JSON.parse(json);
    return c && typeof c.person === 'string' && Number.isInteger(c.epoch) && typeof c.at === 'string'
      ? { person: c.person, epoch: c.epoch, by: typeof c.by === 'string' ? c.by : null, at: c.at }
      : null;
  } catch {
    return null;
  }
}

/** A browser's `try` cookie as a claim keeps it: its hash, or null for none, or one that is not a value the gate makes. */
const browserOf = async (value: string | null | undefined) =>
  typeof value === 'string' && LINK_TOKEN.test(value) ? hex(await sha256(`try\n${value}`)) : null;

/**
 * The gate's cap per network address, per clock minute (email.md, section 3):
 * sign-in POSTs (a link's Continue, asking for a code, using one), views of
 * a link's page, Macs asking to join (`devices.start`), and a Mac collecting
 * its token or asking who it is (`devices.collect`, `whoami`), each counted
 * apart. `join --wait` asks every 2 seconds, 30 a minute, so `mac` leaves
 * room for a few people joining from one office at once.
 */
const CAP = { post: 10, view: 60, join: 10, mac: 120, deck: 10 } as const;
export type CapKind = keyof typeof CAP;

/** What a mail provider answered a send: taken, refused, or no answer at all (server/mailer.ts). */
export type Sent = 'sent' | 'refused' | 'down';
/** When a mail the studio sent was last taken, and last not: null for never. */
export type MailRecord = { okAt: string | null; failedAt: string | null };

/**
 * How long a slug or host stays out of reach after its client is archived:
 * twice the time a studio site's instance keeps a host's answer. An instance
 * that cached the archived client's record keeps accepting that client's
 * fresh tokens until its answer runs out; if the slug came back sooner, it
 * would show them the new client's projects.
 */
export const REUSE_SECONDS = 2 * HOST_SECONDS;

/** What an archive answers: the archived record, and whether its host is the client's own to take off the site. */
export type Archived = { client: Client; ownHost: boolean };

const tooSoon = (seconds: number) =>
  new ReviewError(
    'invalid',
    `That client or host was archived moments ago: add it again in ${seconds} seconds.`,
    [`wait: ${seconds} seconds`],
  );

/** What an op answers when what it names is not there, or is outside the actor's scope. */
const NO_COMMENT = 'No such comment.';
const NO_PERSON = 'No such person.';
/** Why an owner-only op is refused while the studio has no owner (`settings.owner` unset, or revoked or ended). */
const NO_OWNER = 'The studio has no owner right now. Ask whoever deploys the studio to set one.';
const NO_PROTOTYPE = 'No such prototype.';
export const NO_CLIENT = 'No such client.';
export const NO_PROJECT = 'No such project.';

/**
 * Where a person's records live: Studio's with the studio, a Client's with
 * their client. A scope reaches its own client's people and the studio's.
 */
type Home = 'studio' | Scope;
const homeOf = ({ client }: Pick<Person, 'client'>): Home => (client === null ? 'studio' : { client });

/**
 * What a host the gate answers runs in: one client's scope, or the studio's
 * own host (STUDIO_SITE), where only Studio people sign in.
 */
export type HostScope = Scope | typeof STUDIO_SITE;
/** Whether a person may be signed in where `at` is: in the client's scope, or Studio on the studio's host. */
const reaches = (p: Person, at: HostScope) => (at === STUDIO_SITE ? isStudioWide(p) : inScope(p, at));

/** A person and a new one-time link's token for them. */
type Issued = { person: Person; token: string };

/** The field of `revoked` that holds who revoked a person, beside the time under their id (store.ts). */
const revokerField = (id: string) => `${id}:by`;

export function createReview(kv: KV, overrides: Partial<Deps> = {}) {
  const deps = { ...defaults, ...overrides };
  const now = () => deps.now().toISOString();
  // Sortable by time, unique without coordination.
  const newId = () => `${deps.now().getTime().toString(36).padStart(9, '0')}${hex(deps.random(5))}`;

  const parse = <T>(json: string | null): T | null => (json === null ? null : (JSON.parse(json) as T));
  /** A stored value that may not be JSON at all: null rather than a throw. */
  const safeParse = (json: string | null): unknown => {
    try {
      return json === null ? null : JSON.parse(json);
    } catch {
      return null;
    }
  };

  /** Signed in, then in scope. Out of scope answers `missing`, what the op answers an unknown id. */
  function admit(scope: Scope, actor: Person | null, missing: string): asserts actor is Person {
    if (!actor) throw new ReviewError('unauthorized', 'Sign in with your link to do that.');
    if (!inScope(actor, scope)) throw new ReviewError('not_found', missing);
  }

  /**
   * Whether ops may run in a client: its record is there and not archived,
   * or it is the local store's, which never has one (LOCAL_CLIENT).
   */
  const isLive = async (client: string) =>
    client === LOCAL_CLIENT || (await clientAt(client))?.archivedAt === null;

  /**
   * The first check of every op with an actor that runs in a client: signed
   * in, in scope, the scope's client live, then allowed. Out of scope, or a
   * client archived or gone, answers `missing`, what the op answers an
   * unknown id, so it never tells a Client whether another client holds
   * anything. The client is read here, from the store, on every op: a host's
   * answer cached by an instance can name a client archived since, and
   * nothing may write into the keys its archive swept.
   */
  async function allow(scope: Scope, actor: Person | null, action: Action, missing: string): Promise<Person> {
    admit(scope, actor, missing);
    if (!(await isLive(scope.client))) throw new ReviewError('not_found', missing);
    permit(scope, actor, action);
    return actor;
  }

  /**
   * The first check of an op on a client's record itself (add, read,
   * archive, forget), which runs while the record is absent or archived:
   * signed in, in scope, then Studio. Nothing it does writes in the client.
   */
  function allowRecord(scope: Scope, actor: Person | null): asserts actor is Person {
    admit(scope, actor, NO_CLIENT);
    permit(scope, actor, 'setup');
  }

  /**
   * The first check of an op on the studio as a whole, which names no client:
   * signed in, then Studio. A Client is refused; no answer names a client.
   */
  function allowStudio(actor: Person | null): asserts actor is Person {
    if (!actor) throw new ReviewError('unauthorized', 'Sign in with your link to do that.');
    if (!isStudioWide(actor) || actor.revokedAt) throw new ReviewError('forbidden', 'You cannot do that.');
  }

  /** The studio's owner (`settings.owner`), a person's id, or null while none is set. */
  const ownerId = () => kv.hget(keyOf('studio', 'settings'), 'owner');
  /** The actor's role, read from the studio's owner: null for a Client (roleOf). */
  const roleFor = async (actor: Person): Promise<Role | null> => roleOf(actor, await ownerId());

  /**
   * The owner-only check (M13), after the op's own check has passed: in a
   * client's scope by the policy's `studio` action, on the studio's own
   * host (or an op that names no client) by the same rule. A member is
   * told who to ask, and `task`, what only the owner can do.
   */
  async function allowOwner(
    at: HostScope,
    actor: Person,
    task = 'change the studio’s own people',
  ): Promise<void> {
    const owner = await ownerId();
    const ranked = { ...actor, role: roleOf(actor, owner) };
    if (at === STUDIO_SITE ? ownsStudio(ranked) : can(ranked, at, 'studio')) return;
    // An owner revoked or past their end date is no one to ask: the next `studio deploy` sets another.
    const p = owner === null ? null : await personAt('studio', owner);
    throw new ReviewError('forbidden', active(p) ? `Only ${p.name} can ${task}. Ask ${p.name}.` : NO_OWNER);
  }

  /**
   * Whether the actor runs the studio's GitHub side, which names usernames
   * and the changes made for them: the studio folder's key holder, or the
   * owner once one is set. While none is set nobody does, though every
   * Studio person passes the older owner-only ops then.
   */
  async function runsGithub(actor: Person): Promise<boolean> {
    if (actor.id === KEY_HOLDER) return true;
    const owner = await ownerId();
    return owner !== null && actor.id === owner && !actor.revokedAt && isStudioWide(actor);
  }

  /** The check of every GitHub op (runsGithub): a member is told who to ask, `task` what only the owner can do. */
  async function allowGithub(actor: Person, task: string): Promise<void> {
    if (await runsGithub(actor)) return;
    if ((await ownerId()) !== null) await allowOwner(STUDIO_SITE, actor, task);
    throw new ReviewError('forbidden', NO_OWNER);
  }

  /**
   * A GitHub username given, changed or cleared: on the studio's own host by
   * its owner, or by the key holder. Never from a client's host, where a
   * prototype runs on the same origin as its API.
   */
  async function allowUsername(at: HostScope, actor: Person): Promise<void> {
    if (at !== STUDIO_SITE && actor.id !== KEY_HOLDER)
      throw new ReviewError('forbidden', 'A GitHub username is set on the studio’s own site.');
    await allowGithub(actor, 'change a GitHub username');
  }

  /**
   * Refuses a change to a recorded repo by anyone but the owner, once the
   * person who set it is ruled out: the refusal names who can, by `code`.
   */
  async function mayMoveRepo(actor: Person, repo: RecordedRepo): Promise<void> {
    try {
      await allowOwner(STUDIO_SITE, actor, 'change this repo');
      return;
    } catch (error) {
      if (!(error instanceof ReviewError) || error.code !== 'forbidden') throw error;
    }
    const id = await ownerId();
    const owner = id === null ? null : await personAt('studio', id);
    const who = [repo.by?.name, active(owner) ? owner.name : null].filter(
      (n, i, all): n is string => !!n && all.indexOf(n) === i,
    );
    const named = who.length ? who.join(' or ') : 'the studio’s owner';
    throw new ReviewError(
      'forbidden',
      `Only ${named} can change or clear this project’s repo, ${repoName(repo)}.`,
      [],
      {
        reason: 'repo_locked',
        fix: `Tell the user. If ${repoName(repo)} is the wrong repo, ${named} runs design-hub project link with --repo <owner>/<name>, or --repo none to clear it.`,
      },
    );
  }

  /** Whether the actor may act on this thread, or on `subject`, a reply in it. */
  function permit(scope: Scope, actor: Person, action: Action, root?: Comment, subject?: Comment): void {
    if (!can(actor, scope, action, root, subject)) throw new ReviewError('forbidden', 'You cannot do that.');
  }

  function valid<T>(checked: Checked<T>): T {
    if (!checked.ok) throw new ReviewError('invalid', notValid(checked.problems), checked.problems);
    return checked.value;
  }

  // Every field checked before any throws, so one save names every problem.
  function validAll<T extends unknown[]>(...checks: { [K in keyof T]: Checked<T[K]> }): T {
    const problems = checks.flatMap((c) => (c.ok ? [] : c.problems));
    if (problems.length) throw new ReviewError('invalid', NOT_VALID, problems);
    return checks.map((c) => (c as { value: unknown }).value) as T;
  }

  // A person is three records. The profile (`people`) is read-modify-write, so
  // a stale write of it can land after anything. Revocation and the epoch live
  // outside it: revocation is written once and never cleared, the epoch only
  // rises (HINCRBY), so no profile write, however stale, can revive a session.
  // A person's client is where the three live, never a field anyone writes.
  const compose = (
    home: Home,
    json: string | null,
    revoked: string | null | undefined,
    epoch: string | null | undefined,
  ): Person | null => {
    const profile = safeParse(json);
    if (!isProfile(profile)) return null;
    // Studio lives with the studio and a Client with their client: a profile anywhere else is no person.
    if ((profile.kind === 'studio') !== (home === 'studio')) return null;
    // Any revocation record means revoked, an empty one included: it reads as the start of time.
    const revokedAt = revoked == null ? null : revoked || new Date(0).toISOString();
    const client = home === 'studio' ? null : home.client;
    // A profile stored before email existed has none: links only. One stored before clients and
    // github reads as every client for Studio, none for a Client, and no GitHub username.
    return {
      ...profile,
      email: profile.email ?? null,
      clients: clientsOf(profile.kind, profile.clients),
      github: profile.github ?? null,
      client,
      revokedAt,
      epoch: Number(epoch ?? 0),
    };
  };
  const personAt = async (home: Home, id: string): Promise<Person | null> => {
    const [json, revoked, epoch] = await Promise.all([
      kv.hget(keyOf(home, 'people'), id),
      kv.hget(keyOf(home, 'revoked'), id),
      kv.hget(keyOf(home, 'epochs'), id),
    ]);
    return compose(home, json, revoked, epoch);
  };
  /** Someone the scope reaches: a Client of its client, else a Studio person. */
  const person = async (scope: Scope, id: string): Promise<Person | null> =>
    (await personAt(scope, id)) ?? personAt('studio', id);
  /** Every person at one home, skipping any profile that is not a well-formed person. */
  const peopleAt = async (home: Home): Promise<Person[]> => {
    const [profiles, revoked, epochs] = await Promise.all([
      kv.hgetall(keyOf(home, 'people')),
      kv.hgetall(keyOf(home, 'revoked')),
      kv.hgetall(keyOf(home, 'epochs')),
    ]);
    return Object.entries(profiles)
      .map(([id, json]) => compose(home, json, revoked[id], epochs[id]))
      .filter((p): p is Person => p !== null);
  };
  /** Writes the profile alone, at the person's home: revocation, epoch and client are never part of it. */
  const savePerson = ({ revokedAt: _r, epoch: _e, client, ...profile }: Person) =>
    kv.hset(keyOf(homeOf({ client }), 'people'), profile.id, JSON.stringify(profile satisfies Profile));
  /** Not revoked, and their access has not ended. */
  const active = (p: Person | null): p is Person => !!p && hasAccess(p, deps.now());

  // Email sign-in. An address belongs to one live person among their home's
  // people (a client's, or the studio's own): the `emails` entry is the claim,
  // taken before the profile names the address, so it is the one truth a code
  // is sent by. A person past their access end keeps theirs (E5).

  /** Whether someone at `home` still holds `address`: there, not revoked, and their profile names it. */
  const holds = async (home: Home, id: string, address: string) => {
    const p = await personAt(home, id);
    return !!p && p.revokedAt === null && p.email === address;
  };

  /**
   * Claims `address` for `p` among their home's people: true when it is
   * theirs. An entry whose holder no longer holds it (revoked, gone, or on
   * another address, after a revoke or a change that stopped part way) is
   * taken over; a live holder's is refused.
   */
  async function claimEmail(p: Person, address: string): Promise<boolean> {
    const key = keyOf(homeOf(p), 'emails');
    if (await kv.hsetnx(key, address, p.id)) return true;
    const holder = await kv.hget(key, address);
    if (holder === p.id) return true;
    if (holder !== null && (await holds(homeOf(p), holder, address))) return false;
    if (holder !== null) await kv.hdel(key, address);
    return kv.hsetnx(key, address, p.id);
  }

  /** Frees `address` when `p` holds it; an entry someone else holds stays. */
  async function releaseEmail(p: Person, address: string | null): Promise<void> {
    if (address === null) return;
    const key = keyOf(homeOf(p), 'emails');
    if ((await kv.hget(key, address)) === p.id) await kv.hdel(key, address);
  }

  const takenEmail = () =>
    new ReviewError('invalid', 'Someone here already signs in with that address.', [
      'email: another person’s here',
    ]);

  /** Saves a new person, their address claimed first: one a live person here holds is refused, with nothing written. */
  async function saveNew(p: Person): Promise<void> {
    if (p.email !== null && !(await claimEmail(p, p.email))) throw takenEmail();
    await savePerson(p);
  }

  /**
   * Who an address signs in where `at` is: on a client's host, that client's
   * people first, then the studio's own, who reach every client; on the
   * studio's own host and the internal space's, the studio's own only. An
   * address both hold on a client's host is the client's person there.
   * Another client's address is nobody. Null too for someone who may not
   * sign in, or whose profile has moved on.
   */
  async function emailPerson(at: HostScope, address: string): Promise<Person | null> {
    const studioOnly = at === STUDIO_SITE || at.client === INTERNAL_SPACE;
    const homes: Home[] = studioOnly ? ['studio'] : [{ client: at.client }, 'studio'];
    for (const home of homes) {
      const id = await kv.hget(keyOf(home, 'emails'), address);
      const p = id === null ? null : await personAt(home, id);
      if (active(p) && p.email === address && reaches(p, at)) return p;
    }
    return null;
  }

  /** The studio's own host, or null before it has one. */
  async function ownHost(): Promise<string | null> {
    const hosts = await kv.hgetall(keyOf('studio', 'hosts'));
    return (
      Object.keys(hosts)
        .filter((h) => hosts[h] === STUDIO_SITE)
        .sort()[0] ?? null
    );
  }

  /** The key codes are stored under; a service given none cannot make or check one. */
  function codeKey(): string {
    if (!deps.codeKey) throw new Error('The review service was given no key for sign-in codes.');
    return deps.codeKey;
  }

  /** What a code's HMAC is taken over: the person, so one code's hash says nothing of another's. */
  const codeHash = (key: string, id: string, code: string) => hmacHex(key, `code\n${id}\n${code}`);

  /** CODE.digits random digits, each value equally likely. */
  function newCode(): string {
    const space = 10 ** CODE.digits;
    // The largest multiple of `space` four bytes hold: a value at or past it is drawn again, so no code is likelier.
    const limit = Math.floor(2 ** 32 / space) * space;
    for (;;) {
      const n = deps.random(4).reduce((acc, byte) => acc * 256 + byte, 0);
      if (n < limit) return String(n % space).padStart(CODE.digits, '0');
    }
  }

  /** Removes one person's fields, `<id>:<suffix>`, from `key`, but those whose suffix `keep` says to keep. */
  async function dropFields(key: string, id: string, keep: (suffix: string) => boolean): Promise<void> {
    for (const field of Object.keys(await kv.hgetall(key)))
      if (field.startsWith(`${id}:`) && !keep(field.slice(id.length + 1))) await kv.hdel(key, field);
  }

  /**
   * Counts one more code made for a person this hour, before it is made: the
   * count is the limit, so of two asks at once both count and neither is a
   * 6th that passes. Their earlier hours' fields go. True while within CODE.perHour.
   */
  async function countSend(home: Home, id: string, at: number): Promise<boolean> {
    const hour = String(Math.floor(at / HOUR_MS));
    const key = keyOf(home, 'sends');
    const n = await kv.hincrby(key, `${id}:${hour}`, 1);
    await dropFields(key, id, (h) => h === hour);
    return n <= CODE.perHour;
  }

  /**
   * Claims this clock minute's code for a person: true for the ask that
   * raised the count to 1. HINCRBY, so of two asks at once (a double press
   * of Send code) one makes a code and the other none. Their earlier
   * minutes' fields go.
   */
  async function claimMinute(home: Home, id: string, at: number): Promise<boolean> {
    const minute = String(Math.floor(at / MINUTE_MS));
    const key = keyOf(home, 'asks');
    const n = await kv.hincrby(key, `${id}:${minute}`, 1);
    await dropFields(key, id, (m) => m === minute);
    return n === 1;
  }

  /**
   * The field a code's wrong tries are counted in: the person and when the
   * code ends. Each code counts its own, so a new code starts at none with no
   * reset that a try landing at the same moment could slip past.
   */
  const triesField = (id: string, code: Code) => `${id}:${Date.parse(code.expiresAt)}`;

  /**
   * Claims `field` (a used link's or code's hash) for `p`, by the browser
   * `by`: true when this call wrote it. HSETNX, so of two claims at once one
   * holds, and the loser reads the winner's record (reclaim). The person's
   * earlier claim goes: they keep one.
   */
  async function claimUse(home: Home, field: string, p: Person, by: string | null): Promise<boolean> {
    const key = keyOf(home, 'used');
    const record: Claim = { person: p.id, epoch: p.epoch, by, at: now() };
    if (!(await kv.hsetnx(key, field, JSON.stringify(record)))) return false;
    const last = await kv.hget(key, p.id);
    await kv.hset(key, p.id, field);
    if (last !== null && last !== field) await kv.hdel(key, last);
    return true;
  }

  /**
   * A second press: who the claim on `field` signs in again, for the same
   * browser (`by`) inside CLAIM_SECONDS, read again and still able to sign in
   * where `at` is, on the same epoch (and `address`, for a code). Null for
   * anyone else, or later.
   */
  async function reclaim(
    at: HostScope,
    home: Home,
    field: string,
    by: string | null,
    address: string | null = null,
  ): Promise<Person | null> {
    if (by === null) return null;
    const c = readClaim(await kv.hget(keyOf(home, 'used'), field));
    if (!c || c.by === null || !sameDigest(c.by, by)) return null;
    const age = deps.now().getTime() - Date.parse(c.at);
    if (!(age >= 0 && age < CLAIM_SECONDS * 1000)) return null;
    const p = await personAt(home, c.person);
    if (!active(p) || p.epoch !== c.epoch || !reaches(p, at)) return null;
    return address === null || p.email === address ? p : null;
  }

  /** Takes `field` in `key` (a link or a code) after its claim: true when it was there; if not, the claim goes again. */
  async function take(home: Home, key: string, field: string, claimed: string): Promise<boolean> {
    if ((await kv.hdel(key, field)) === 1) return true;
    await kv.hdel(keyOf(home, 'used'), claimed);
    return false;
  }

  /**
   * A code's first use: the wrong tries raised before the compare, so the
   * count is the limit (past CODE.tries the code is dead, a right answer
   * too, and no two requests at once get a 6th try), the compare in constant
   * time, then the claim, then the code taken. True when this answer used
   * it; false for a wrong, ended or dead code; 'taken' when there is no live
   * code to try, or another answer claimed it first.
   */
  async function firstUse(
    home: Home,
    p: Person,
    hash: string,
    by: string | null,
  ): Promise<boolean | 'taken'> {
    const codes = keyOf(home, 'codes');
    const live = readCode(await kv.hget(codes, p.id));
    if (!live) return 'taken';
    if (live.expiresAt <= now()) return false;
    if ((await kv.hincrby(keyOf(home, 'tries'), triesField(p.id, live), 1)) > CODE.tries) return 'taken';
    // The end again, after the count: a count dropped as ended (askCode) and raised again is never compared.
    if (live.expiresAt <= now()) return false;
    if (!sameDigest(hash, live.hash)) return false;
    if (!(await claimUse(home, hash, p, by))) return 'taken';
    return take(home, codes, p.id, hash);
  }

  async function issueLink(p: Person): Promise<string> {
    // The link carries the token; the store keeps only its hash, so a leaked store signs nobody in.
    const token = base64url(deps.random(32));
    const link: Link = {
      person: p.id,
      expiresAt: new Date(deps.now().getTime() + LINK_DAYS * DAY_MS).toISOString(),
    };
    // A link lives with its person, so it signs in only where that person's scope reaches.
    await kv.hset(keyOf(homeOf(p), 'links'), await linkKey(token), JSON.stringify(link));
    return token;
  }

  async function dropLinks(p: Person): Promise<void> {
    const links = keyOf(homeOf(p), 'links');
    for (const [hash, json] of Object.entries(await kv.hgetall(links)))
      if ((JSON.parse(json) as Link).person === p.id) await kv.hdel(links, hash);
  }

  type Found = { home: Home; hash: string; link: Link };

  /**
   * The link a token names where `at` reaches: a client's scope finds its
   * own client's links and the studio's; the studio's own host only the
   * studio's. Null for a malformed or unknown token.
   */
  async function findLink(at: HostScope, token: string): Promise<Found | null> {
    if (!LINK_TOKEN.test(token)) return null;
    const hash = await linkKey(token);
    const homes: Home[] = at === STUDIO_SITE ? ['studio'] : [at, 'studio'];
    for (const home of homes) {
      const link = parse<Link>(await kv.hget(keyOf(home, 'links'), hash));
      if (link) return { home, hash, link };
    }
    return null;
  }

  /** A link already used, pressed again: the browser that claimed it, inside CLAIM_SECONDS (reclaim), where `at` reaches. */
  async function againLink(at: HostScope, token: string, by: string | null): Promise<Person | null> {
    if (by === null) return null;
    const hash = await linkKey(token);
    for (const home of at === STUDIO_SITE ? ['studio' as const] : [at, 'studio' as const]) {
      const p = await reclaim(at, home, hash, by);
      if (p) return p;
    }
    return null;
  }

  /** The person a current link signs in, while they may sign in here. */
  async function linkPerson(at: HostScope, { home, link }: Found): Promise<Person | null> {
    if (link.expiresAt <= now()) return null;
    const p = await personAt(home, link.person);
    return active(p) && reaches(p, at) ? p : null;
  }

  async function studioDefault(): Promise<Access> {
    const stored = await kv.hget(keyOf('studio', 'settings'), 'access');
    return checkAccess(stored).ok ? (stored as Access) : DEFAULT_ACCESS;
  }

  /** How long a new Client of the scope's client keeps access: the client's default, else the studio's, else 3m. */
  async function readDefault(scope: Scope): Promise<Access> {
    const own = isClientSlug(scope.client) ? (await clientAt(scope.client))?.access : null;
    return own && checkAccess(own).ok ? own : studioDefault();
  }

  /** A new Studio person, with no link yet; their records live with the studio. */
  async function newStudioPerson(input: unknown): Promise<Person> {
    const { access, team, ...fields } = valid(checkPersonInput({ ...(input as object), kind: 'studio' }));
    // The studio's first person names the studio's team: there is no one to take it from.
    if (!team) throw new ReviewError('invalid', 'Name the team.', ['team: required']);
    const p: Person = {
      id: newId(),
      ...fields,
      team,
      client: null,
      clients: 'all',
      // M12: no end date unless one is set.
      accessEndsAt: accessEnd(access ?? 'open', deps.now()),
      createdAt: now(),
      revokedAt: null,
      epoch: 0,
    };
    if (p.github) await refuseGithub(p.github, null);
    await saveNew(p);
    return p;
  }

  /**
   * Seconds until a slug or host archived lately (`held`) may be added
   * again; 0 when it was not, or long enough ago.
   */
  async function heldFor(field: string): Promise<number> {
    const at = Date.parse((await kv.hget(keyOf('studio', 'held'), field)) ?? '');
    if (Number.isNaN(at)) return 0;
    return Math.max(0, Math.ceil((at + REUSE_SECONDS * 1000 - deps.now().getTime()) / 1000));
  }

  /**
   * Whether no client but `client` has the host: none serves it and no live
   * client's record names it. Only then is its claim this client's to free.
   */
  async function hostIsFree(client: string, host: string): Promise<boolean> {
    const served = await kv.hget(keyOf('studio', 'hosts'), host);
    if (served !== null && served !== client) return false;
    const records = Object.values(await kv.hgetall(keyOf('studio', 'clients'))).map(readClient);
    return !records.some((o) => o && o.slug !== client && o.host === host && o.archivedAt === null);
  }

  /** Raises a claim counter; true when this call raised it to 1 and so holds it. */
  const claim = async (field: string) => (await kv.hincrby(keyOf('studio', 'claims'), field, 1)) === 1;
  const release = (field: string) => kv.hdel(keyOf('studio', 'claims'), field);

  /**
   * Removes everything stored under a client's keys, or one project's, by
   * their prefix: whatever an index names and whatever none does, such as a
   * write that passed the live check before an archive and landed after it.
   * Never the local store's (sweepPrefix refuses it). Run only on a client
   * that is not live: one being added, once its slug is claimed, or one
   * archived; or on a project not yet added.
   */
  const sweep = (scope: Scope) => kv.delPrefix(sweepPrefix(scope));

  /**
   * The client an op on a client's record names (archive, forget): a slug a
   * studio client can have. Never the local store's, which has no record and
   * is never archived; it answers as a client that is not there.
   */
  function recordSlug(scope: Scope): string {
    if (!isStudioClient(scope.client)) throw new ReviewError('not_found', NO_CLIENT);
    return scope.client;
  }

  /**
   * The first check of an op on people, where `at` is: in a client's scope,
   * as `allow` checks every op there; on the studio's own host, Studio, over
   * the studio's own people alone.
   */
  async function allowPeople(at: HostScope, actor: Person | null): Promise<Person> {
    if (at !== STUDIO_SITE) return allow(at, actor, 'people', NO_PERSON);
    allowStudio(actor);
    return actor;
  }

  /** Someone `at` reaches: a Client of the scope's client or a Studio person; on the studio's host, Studio only. */
  const personHere = (at: HostScope, id: string): Promise<Person | null> =>
    at === STUDIO_SITE ? personAt('studio', id) : person(at, id);

  /**
   * A client the studio's own host may act for: a studio client's slug, its
   * record there and not archived, added (provenAt), on a host name. Else
   * null, whatever the reason, so each reads as an unknown client.
   */
  async function openable(slug: unknown): Promise<Client | null> {
    const c = isStudioClient(slug) ? await clientAt(slug) : null;
    return c && c.archivedAt === null && isAdded(c) && hostName(c.host) === c.host ? c : null;
  }

  /** Someone Studio can still give a link to. */
  async function needActive(scope: HostScope, id: string): Promise<Person> {
    const p = await needPerson(scope, id);
    if (p.revokedAt) throw new ReviewError('invalid', 'That person is revoked; add them again.');
    if (!active(p)) throw new ReviewError('invalid', 'Their access has ended; change their access first.');
    return p;
  }

  async function needPerson(scope: HostScope, id: string): Promise<Person> {
    const p = await personHere(scope, id);
    if (!p) throw new ReviewError('not_found', NO_PERSON);
    return p;
  }

  // Every comment read goes through readComment, so a record with no audience reads as internal.
  // Unfiltered: nothing below hands these out without visibleTo or seen.
  /**
   * The next thread number for an audience on a prototype. Atomic and only raised: two threads at
   * once get two numbers, and a failed save skips one. Client-facing threads keep the field
   * numbers always had. Internal threads count in their own, which starts past any internal
   * thread numbered before the two counted apart, so no internal number is given twice.
   */
  const nextNumber = async (scope: Scope, prototype: string, audience: Audience): Promise<number> => {
    const counters = keyOf(scope, 'counters');
    if (audience === 'client') return kv.hincrby(counters, prototype, 1);
    const field = `${prototype}:internal`;
    const n = await kv.hincrby(counters, field, 1);
    if (n !== 1) return n;
    const before = Math.max(
      0,
      ...(await commentsOf(scope, prototype)).filter((c) => c.audience === 'internal').map((c) => c.number),
    );
    return before ? kv.hincrby(counters, field, before) : n;
  };

  const commentsOf = async (scope: Scope, prototype: string) =>
    Object.values(await kv.hgetall(keyOf(scope, 'comments', prototype)))
      .map(readComment)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  const commentAt = async (scope: Scope, prototype: string, id: string): Promise<Comment | null> => {
    const json = await kv.hget(keyOf(scope, 'comments', prototype), id);
    return json === null ? null : readComment(json);
  };

  const saveComment = (scope: Scope, prototype: string, c: Comment) =>
    kv.hset(keyOf(scope, 'comments', prototype), c.id, JSON.stringify(c));

  const isClientFacing = async (scope: Scope, prototype: string) =>
    isPrototypeSlug(prototype) && (await kv.hget(keyOf(scope, 'audiences'), prototype)) === 'client';

  /**
   * Marks a prototype client-facing or internal. Only client-facing is
   * stored, so internal deletes the field and a prototype nobody marked is
   * internal. Studio only.
   */
  async function setAudience(
    scope: Scope,
    actor: Person | null,
    prototype: unknown,
    audience: unknown,
  ): Promise<Audience> {
    await allow(scope, actor, 'audience', NO_PROTOTYPE);
    const [slug, value] = validAll<[string, Audience]>(
      isPrototypeSlug(prototype)
        ? { ok: true, value: prototype }
        : { ok: false, problems: ['prototype: a prototype slug'] },
      checkPrototypeAudience(audience),
    );
    if (value === 'client') await kv.hset(keyOf(scope, 'audiences'), slug, 'client');
    else await kv.hdel(keyOf(scope, 'audiences'), slug);
    return value;
  }

  /**
   * Whether a view reaches a prototype's comments at all. A Client's view
   * reaches only a client-facing prototype: on any other, every op answers
   * as if it had no comments, so no answer confirms an internal slug.
   */
  const reachable = async (scope: Scope, view: PersonKind, prototype: string) =>
    view === 'studio' || (await isClientFacing(scope, prototype));

  /**
   * A comment and its thread's root, if `actor` may see both; else null. A
   * reply whose root is gone is not there either.
   */
  async function seen(
    scope: Scope,
    actor: Person,
    prototype: string,
    id: string,
  ): Promise<{ comment: Comment; root: Comment } | null> {
    if (!(await reachable(scope, viewOf(actor), prototype))) return null;
    const comment = await commentAt(scope, prototype, id);
    if (!comment) return null;
    const root = isRoot(comment) ? comment : await commentAt(scope, prototype, comment.thread);
    return root && can(actor, scope, 'read', root, comment) ? { comment, root } : null;
  }

  /**
   * The comment an op names, and its root. One that `actor` may not see gets
   * the same answer as one that does not exist, so an id never tells a Client
   * an internal thread is there.
   */
  async function needThread(
    scope: Scope,
    actor: Person | null,
    prototype: string,
    id: string,
  ): Promise<{ actor: Person; comment: Comment; root: Comment }> {
    const by = await allow(scope, actor, 'read', NO_COMMENT);
    const found = await seen(scope, by, prototype, id);
    if (!found) throw new ReviewError('not_found', NO_COMMENT);
    return { actor: by, ...found };
  }

  async function needRoot(
    scope: Scope,
    actor: Person | null,
    prototype: string,
    id: string,
  ): Promise<{ actor: Person; root: Comment }> {
    const found = await needThread(scope, actor, prototype, id);
    if (!isRoot(found.comment)) throw new ReviewError('invalid', 'That is a reply; act on its thread.');
    return { actor: found.actor, root: found.comment };
  }

  const clientAt = async (slug: string): Promise<Client | null> => {
    const c = readClient(await kv.hget(keyOf('studio', 'clients'), slug));
    return c?.slug === slug ? c : null;
  };
  /** The scope's project, when its record is well formed and its own. */
  const projectAt = async ({ client, project }: Scope): Promise<Project | null> => {
    if (!isClientSlug(client) || !isProjectSlug(project)) return null;
    const p = readProject(await kv.hget(keyOf({ client }, 'projects'), project));
    return p?.client === client && p.slug === project ? p : null;
  };
  const saveProject = (p: Project) =>
    kv.hset(keyOf({ client: p.client }, 'projects'), p.slug, JSON.stringify(p));
  /** Every well-formed project of a client, by name, built or not. */
  const projectsOf = async (client: string): Promise<Project[]> =>
    Object.values(await kv.hgetall(keyOf({ client }, 'projects')))
      .map(readProject)
      .filter((p): p is Project => p?.client === client)
      .sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));

  /**
   * What a host serves: null for a host no client has, an archived client,
   * or records that disagree, so an unknown host is never a scope; the
   * studio's own host when its entry names it (setStudioHost).
   */
  async function siteOfHost(host: string): Promise<Site> {
    const name = hostName(host);
    if (!name) return null;
    const slug = await kv.hget(keyOf('studio', 'hosts'), name);
    if (slug === STUDIO_SITE) return STUDIO_SITE;
    const c = isClientSlug(slug) ? await clientAt(slug) : null;
    return c && c.host === name && c.archivedAt === null ? c : null;
  }

  /** A stored handoff that is still good, or null for one past its time or not well formed. */
  function readHandoff(json: string | null): Handoff | null {
    const h = safeParse(json) as Partial<Handoff> | null;
    if (!h || typeof h.person !== 'string' || typeof h.expiresAt !== 'string' || h.expiresAt <= now())
      return null;
    const project = h.project ?? null;
    if (project !== null && !isProjectSlug(project)) return null;
    // A prototype is opened only inside a project: one with no project, or no slug, is no handoff.
    if (h.prototype !== undefined && (project === null || !isPrototypeSlug(h.prototype))) return null;
    return {
      person: h.person,
      project,
      ...(h.prototype === undefined ? {} : { prototype: h.prototype }),
      ...(typeof h.path === 'string' ? { path: h.path } : {}),
      expiresAt: h.expiresAt,
    };
  }

  const studioActor = (actor: Person | null): Person => {
    allowStudio(actor);
    return actor;
  };

  const devices = deviceOps({
    kv,
    now: () => deps.now(),
    random: (n) => deps.random(n),
    newId,
    studioPerson: (id) => personAt('studio', id),
    active,
    studioActor,
    allowOwner,
    refuse: (code, message) => new ReviewError(code, message),
  });

  const github = githubOps({
    kv,
    now: () => deps.now(),
    studioActor,
    allowGithub,
    ownerId,
    studioPeople: async () => (await peopleAt('studio')).filter((p) => active(p) && isStudioWide(p)),
    formerPeople: async () => (await peopleAt('studio')).filter((p) => !active(p) && isStudioWide(p)),
    projectRepos,
    refuse: (code, message, problems) => new ReviewError(code, message, problems),
  });

  const requests = requestOps({
    kv,
    now: () => deps.now(),
    newId,
    allowSetup: (scope, actor) => allow(scope, actor, 'setup', NO_CLIENT),
    runsGithub,
    allowOwner: (actor, task) => allowOwner(STUDIO_SITE, actor, task),
    projectAt,
    projectRepos,
    refuse: (code, message, problems, said) => new ReviewError(code, message, problems, said),
  });

  /** The repo of every project of every live client, as recorded: who recorded it decides whether it gives access. */
  async function projectRepos(): Promise<RecordedRepo[]> {
    const clients = Object.values(await kv.hgetall(keyOf('studio', 'clients')))
      .map(readClient)
      .filter((c): c is Client => c !== null && c.archivedAt === null);
    return (await Promise.all(clients.map((c) => projectsOf(c.slug)))).flat().flatMap((p) => p.repo ?? []);
  }

  /** Refuses a username that is the home's own account or another live studio person's (`except`: the person it is for). */
  async function refuseGithub(name: string, except: string | null): Promise<void> {
    const problem = await github.githubRefusal(name, except);
    if (problem) throw new ReviewError('invalid', problem.slice(problem.indexOf(':') + 2), [problem]);
  }

  /**
   * A Studio person's GitHub username as their Mac's `gh` reports it at
   * `join`: kept only when it passes GitHub's rule and they have none. Never the home's own account or
   * another live studio person's. Anything else changes nothing.
   */
  async function fillGithub(id: string, name: unknown): Promise<void> {
    if (!isGithub(name)) return;
    const p = await personAt('studio', id);
    if (!active(p) || p.github !== null || (await github.githubRefusal(name, id))) return;
    await savePerson({ ...p, github: name });
  }

  /** The brand every page shows: the owner's name for the studio, else the owner's team, and the logo, if any. */
  async function readBrand(): Promise<Brand> {
    const at = keyOf('studio', 'brand');
    const [named, meta] = await Promise.all([kv.hget(at, 'name'), kv.hget(at, 'logo')]);
    const id = named ? null : await ownerId();
    const owner = id ? await personAt('studio', id) : null;
    return brandOf(named ?? owner?.team ?? null, readLogoMeta(meta));
  }

  /** A new logo: its bytes first, then the meta that names them, so no read finds meta without its bytes. */
  async function saveLogo({ data, ...meta }: Logo): Promise<void> {
    const at = keyOf('studio', 'brand');
    await kv.hset(at, 'logoData', data);
    await kv.hset(at, 'logo', JSON.stringify(meta satisfies LogoMeta));
  }

  return {
    person,

    ...devices,

    /**
     * collectDevice (devices.ts), and, once the Mac has its token, the
     * username `gh` on it reports (`github`), for a person who has none.
     */
    async collectDevice(secret: unknown, earlier?: unknown, githubName?: unknown) {
      const collected = await devices.collectDevice(secret, earlier);
      if (collected?.state === 'done' && githubName !== undefined)
        await fillGithub(collected.person.id, githubName);
      return collected;
    },

    ...github,

    ...requests,

    ...shareOps({
      kv,
      now: () => deps.now(),
      random: (n) => deps.random(n),
      allowSetup: (scope, actor) => allow(scope, actor, 'setup', NO_PROJECT),
      studioActor: (actor) => {
        allowStudio(actor);
        return actor;
      },
      allowOwner: (actor, task) => allowOwner(STUDIO_SITE, actor, task),
      projectAt,
      saveProject,
      refuse: (code, message, problems, said) => new ReviewError(code, message, problems, said),
    }),

    ...deckOps({
      kv,
      now: () => deps.now(),
      random: (n) => deps.random(n),
      allow: (scope, actor) => allow(scope, actor, 'audience', NO_PROJECT),
      audienceOf: async (scope, slug) => ((await isClientFacing(scope, slug)) ? 'client' : 'internal'),
      setAudience,
      projectAt,
      refuse: (code, message, problems, said) => new ReviewError(code, message, problems, said),
    }),

    /** The id of the studio this store serves (its studio.json `id`, the store's mark), or null for a store no studio marked. */
    async studioId(): Promise<string | null> {
      return kv.hget(keyOf('studio', 'mark'), 'id');
    },

    /**
     * The client a host serves, asked by the gate and the studio's functions
     * with no actor: null for a host no client has, an archived client, or
     * records that disagree, so an unknown host is never a scope.
     */
    async clientOfHost(host: string): Promise<Client | null> {
      const site = await siteOfHost(host);
      return site === STUDIO_SITE ? null : site;
    },

    /**
     * What a host serves, asked by the gate and the studio's functions with
     * no actor: a client (as clientOfHost), the studio's own host, or null.
     */
    siteOfHost,

    /**
     * Whether the studio's own host has answered its proof (endStudioProof):
     * from then on commands leave it be, and its owner has had a link there.
     * Studio only.
     */
    async studioHostProven(actor: Person | null): Promise<boolean> {
      allowStudio(actor);
      return (await kv.hget(keyOf('studio', 'settings'), 'hostProvenAt')) !== null;
    },

    /**
     * A new proof for the studio's own host, in place of any before it, as
     * startProof is for a client's: only the gate reading this store answers
     * its ask there. Studio only.
     */
    async startStudioProof(actor: Person | null): Promise<{ ask: string; answer: string }> {
      allowStudio(actor);
      const ask = base64url(deps.random(32));
      const answer = base64url(deps.random(32));
      const key = keyOf('studio', 'proof');
      await kv.del(key);
      await kv.hset(key, await linkKey(ask), answer);
      return { ask, answer };
    },

    /** Ends the studio host's proof once it answered, marking the host proven; the mark goes on first. Studio only. */
    async endStudioProof(actor: Person | null): Promise<void> {
      allowStudio(actor);
      await kv.hsetnx(keyOf('studio', 'settings'), 'hostProvenAt', now());
      await kv.del(keyOf('studio', 'proof'));
    },

    /** The answer to the studio host's proof, asked by the gate on that host with no actor: null for any other ask. */
    async studioProofAnswer(ask: string): Promise<string | null> {
      if (typeof ask !== 'string' || !LINK_TOKEN.test(ask)) return null;
      return kv.hget(keyOf('studio', 'proof'), await linkKey(ask));
    },

    /**
     * Makes `host` the studio's own host (`studio.<apex>`), where Studio
     * signs in and sees every client. Refused for a host a client has, or
     * one that is not a host name. Safe to run again. Studio only.
     */
    async setStudioHost(actor: Person | null, host: string): Promise<'added' | 'kept'> {
      allowStudio(actor);
      if (hostName(host) !== host)
        throw new ReviewError('invalid', NOT_VALID, ['host: a host name in lower case']);
      const hosts = keyOf('studio', 'hosts');
      if (await kv.hsetnx(hosts, host, STUDIO_SITE)) return 'added';
      if ((await kv.hget(hosts, host)) === STUDIO_SITE) return 'kept';
      throw new ReviewError('invalid', 'That host already serves a client.', ['host: the studio’s own']);
    },

    /**
     * The studio's own host (setStudioHost), so a Studio person on a client's
     * host has a way back to every client: null before it has one. The first
     * by name if a host was moved and the old entry stayed. Studio only.
     */
    async studioHost(actor: Person | null): Promise<string | null> {
      allowStudio(actor);
      return ownHost();
    },

    /** The studio's own host for the gate, with no actor: a client's sign-in page links the studio's people to it. */
    signInHost: (): Promise<string | null> => ownHost(),

    /**
     * Every client record the studio has, by name, each with all its
     * projects by name, archived ones too (an archive that stopped part way).
     * The studio's own view, for its hub and `client list`. Studio only.
     */
    async listClients(actor: Person | null): Promise<{ client: Client; projects: Project[] }[]> {
      allowStudio(actor);
      const records = Object.entries(await kv.hgetall(keyOf('studio', 'clients')))
        .map(([slug, json]) => ({ slug, c: readClient(json) }))
        .filter((r): r is { slug: string; c: Client } => r.c?.slug === r.slug)
        .map((r) => r.c)
        .sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
      return Promise.all(
        records.map(async (client) => ({ client, projects: await projectsOf(client.slug) })),
      );
    },

    /**
     * The client an op on the studio's own host names, for its people: known,
     * not archived and added, as a handoff checks it (openable). Anything
     * else is not found, an unknown client's answer. Studio only.
     */
    async studioClient(actor: Person | null, slug: unknown): Promise<Client> {
      allowStudio(actor);
      const c = await openable(slug);
      if (!c) throw new ReviewError('not_found', NO_CLIENT);
      return c;
    },

    /**
     * A handoff: the actor, a Studio person signed in on the studio's host,
     * opens one client's hub, or one of its projects with a build, on the
     * client's host. Answers the host from the client's record and a new
     * token, which the host claims once within HANDOFF_SECONDS (claimHandoff).
     * A client archived, gone or still being added (no provenAt), a project
     * it does not have or has not built, and a host that is no host name are
     * all not found. `prototype`, a slug in that project, opens on that
     * prototype instead of the project's home; the gate still decides on the
     * client's host whether it is there. `path`, a page of the client's host
     * the gate has checked, opens that page. The store keeps the token as its
     * hash. Studio only.
     */
    async startHandoff(
      actor: Person | null,
      input: { client: unknown; project: unknown; prototype?: unknown; path?: string },
    ): Promise<{ host: string; token: string }> {
      allowStudio(actor);
      const c = await openable(input.client);
      if (!c) throw new ReviewError('not_found', NO_CLIENT);
      const project = input.project ?? null;
      if (project !== null) {
        const p = isProjectSlug(project) ? await projectAt({ client: c.slug, project }) : null;
        if (!p?.build) throw new ReviewError('not_found', NO_PROJECT);
      }
      const prototype = input.prototype ?? null;
      if (prototype !== null && (project === null || !isPrototypeSlug(prototype)))
        throw new ReviewError('not_found', NO_PROJECT);
      const key = keyOf({ client: c.slug }, 'handoffs');
      // Handoffs nobody claimed go as new ones are made, so the record never grows past a few.
      for (const [hash, json] of Object.entries(await kv.hgetall(key)))
        if (!readHandoff(json)) await kv.hdel(key, hash);
      const token = base64url(deps.random(32));
      const handoff: Handoff = {
        person: actor.id,
        project: project as string | null,
        ...(prototype === null ? {} : { prototype: prototype as string }),
        path: input.path,
        expiresAt: new Date(deps.now().getTime() + HANDOFF_SECONDS * 1000).toISOString(),
      };
      await kv.hset(key, await linkKey(token), JSON.stringify(handoff));
      return { host: c.host, token };
    },

    /**
     * Claims a handoff on the scope's client's host, asked by the gate with
     * no actor: the Studio person it was made for and the project to open
     * (null for the client's hub), or null. Only a handoff made for this
     * client is found; one past HANDOFF_SECONDS, one for a client no longer
     * added, or a person who may no longer sign in is null. The delete is
     * the claim, as useLink's, so of two requests with one token only one
     * gets a person; every check comes before it.
     */
    async claimHandoff(
      scope: Scope,
      token: string,
    ): Promise<{
      person: Person;
      project: string | null;
      prototype: string | null;
      path: string | null;
    } | null> {
      if (!isStudioClient(scope.client) || typeof token !== 'string' || !LINK_TOKEN.test(token)) return null;
      const key = keyOf({ client: scope.client }, 'handoffs');
      const hash = await linkKey(token);
      const handoff = readHandoff(await kv.hget(key, hash));
      if (!handoff) return null;
      const { project } = handoff;
      const prototype = handoff.prototype ?? null;
      const path = handoff.path ?? null;
      const c = await clientAt(scope.client);
      if (!c || c.archivedAt !== null || !isAdded(c)) return null;
      const p = await personAt('studio', handoff.person);
      if (!active(p)) return null;
      if ((await kv.hdel(key, hash)) !== 1) return null;
      // A revoke or sign out everywhere can land between the check and the claim: read again.
      const after = await personAt('studio', p.id);
      return active(after) && after.epoch === p.epoch ? { person: after, project, prototype, path } : null;
    },

    /** One project of the scope's client, asked with no actor: null when the client has none by that name. */
    projectOf: projectAt,

    /** Every project of the scope's client that has a build to open, by name. */
    async listProjects(scope: Scope, actor: Person | null): Promise<Project[]> {
      await allow(scope, actor, 'read', NO_PROJECT);
      return (await projectsOf(scope.client)).filter((p) => p.build !== null);
    },

    /**
     * A new client and its host. Studio only. The slug and the host are each
     * claimed (`claims` in store.ts), so of two adds at once only one gets
     * either, and a slug or a host already taken is refused. The record goes
     * in between the two claims, so a host's claim is only ever held while a
     * record names the host: an add that stops part way leaves a record that
     * `archiveClient` and `forgetClient` find, and so free. A slug or host
     * archived less than REUSE_SECONDS ago is refused, with how long to wait.
     * Once the slug is claimed, everything stored under the slug's prefix is
     * removed before the record goes in, so the client starts clean whatever
     * was written under the slug before, and whether or not a record named it.
     */
    async addClient(actor: Person | null, input: unknown): Promise<Client> {
      const fields = valid(checkClientInput(input));
      allowRecord({ client: fields.slug }, actor);
      const slug = `client:${fields.slug}`;
      const host = `host:${fields.host}`;
      const slugHeld = await claim(slug);
      if (!slugHeld || (await clientAt(fields.slug))) {
        if (slugHeld) await release(slug);
        throw new ReviewError('invalid', 'That client exists, or an add or archive of it stopped part way.', [
          'slug: archive the client to free it',
        ]);
      }
      const slugWait = await heldFor(slug);
      if (slugWait) {
        await release(slug);
        throw tooSoon(slugWait);
      }
      // A new client starts clean: whatever an earlier client of the slug left, or a write that landed
      // after its archive swept, goes before the record makes the client live.
      await sweep({ client: fields.slug });
      const c: Client = { ...fields, access: null, createdAt: now(), archivedAt: null, provenAt: null };
      const clients = keyOf('studio', 'clients');
      await kv.hset(clients, c.slug, JSON.stringify(c));
      const hostHeld = await claim(host);
      const hostWait = hostHeld ? await heldFor(host) : 0;
      if (!hostHeld || hostWait || (await kv.hget(keyOf('studio', 'hosts'), fields.host))) {
        if (hostHeld) await release(host);
        await kv.hdel(clients, c.slug);
        await release(slug);
        if (hostWait) throw tooSoon(hostWait);
        throw new ReviewError('invalid', 'That host already serves a client.', ['host: another host']);
      }
      await kv.hset(keyOf('studio', 'hosts'), c.host, c.slug);
      await kv.hdel(keyOf('studio', 'held'), slug);
      await kv.hdel(keyOf('studio', 'held'), host);
      return c;
    },

    /**
     * How many seconds until this slug and host may be added again: 0 when
     * neither was archived in the last REUSE_SECONDS. `client add` asks
     * before it changes any DNS or domain. Studio only.
     */
    async clientWait(actor: Person | null, input: { slug: string; host: string }): Promise<number> {
      allowStudio(actor);
      return Math.max(await heldFor(`client:${input.slug}`), await heldFor(`host:${input.host}`));
    },

    /**
     * A new host proof for the scope's client, in place of any before it:
     * `ask` goes to the client's host and `answer` must come back, which only
     * the gate with this store can give (PROOF_PATH). The store keeps the ask
     * as its hash, so a leaked store answers nothing. Studio only.
     */
    async startProof(scope: Scope, actor: Person | null): Promise<{ ask: string; answer: string }> {
      await allow(scope, actor, 'setup', NO_CLIENT);
      const ask = base64url(deps.random(32));
      const answer = base64url(deps.random(32));
      const key = keyOf({ client: scope.client }, 'proof');
      await kv.del(key);
      await kv.hset(key, await linkKey(ask), answer);
      return { ask, answer };
    },

    /**
     * Ends the scope's client's host proof, once its host has answered it,
     * and marks the client proven: it has finished being added (isAdded).
     * The mark goes on first, so a run stopped between the two leaves a
     * proven client with a stale proof, which answers nothing anyone holds.
     * Studio only.
     */
    async endProof(scope: Scope, actor: Person | null): Promise<Client> {
      await allow(scope, actor, 'setup', NO_CLIENT);
      const c = await clientAt(scope.client);
      if (!c) throw new ReviewError('not_found', NO_CLIENT);
      const proven = c.provenAt ? c : { ...c, provenAt: now() };
      if (proven !== c) await kv.hset(keyOf('studio', 'clients'), c.slug, JSON.stringify(proven));
      await kv.del(keyOf({ client: scope.client }, 'proof'));
      return proven;
    },

    /** The answer to a host proof's ask in the scope's client, asked by the gate with no actor: null for any other ask. */
    async proofAnswer(scope: Scope, ask: string): Promise<string | null> {
      if (!isClientSlug(scope.client) || typeof ask !== 'string' || !LINK_TOKEN.test(ask)) return null;
      return kv.hget(keyOf({ client: scope.client }, 'proof'), await linkKey(ask));
    },

    /** The scope's client record. Studio only. */
    async clientRecord(scope: Scope, actor: Person | null): Promise<Client> {
      allowRecord(scope, actor);
      const c = await clientAt(scope.client);
      if (!c) throw new ReviewError('not_found', NO_CLIENT);
      return c;
    },

    /** Sets how long the scope's client's new people keep access by default; null leaves it to the studio's. Studio only. */
    async setClientAccess(scope: Scope, actor: Person | null, access: unknown): Promise<Client> {
      await allow(scope, actor, 'setup', NO_CLIENT);
      const length = access === null ? null : valid(checkAccess(access));
      const c = await clientAt(scope.client);
      if (!c) throw new ReviewError('not_found', NO_CLIENT);
      const next = { ...c, access: length };
      await kv.hset(keyOf('studio', 'clients'), c.slug, JSON.stringify(next));
      return next;
    },

    /**
     * Archives the scope's client, the first of two steps: its record is
     * marked archived, so its host stops serving at once (clientOfHost), then
     * its host entry, then everything under its prefix (people, links,
     * projects, each project's records, and any key no record names). The record stays, naming the host, until
     * forgetClient, so `client archive` stopped part way and run again still
     * knows the host to take off the site. Answers the record, and whether
     * the host is the client's own to take off: not when another client
     * serves it or a live client's record names it. null when there is no
     * record. Safe to run again. The client's files are the caller's to
     * remove (the files port). Studio only.
     */
    async archiveClient(scope: Scope, actor: Person | null): Promise<Archived | null> {
      allowRecord(scope, actor);
      const client = recordSlug(scope);
      const found = await clientAt(client);
      const c = found && found.archivedAt === null ? { ...found, archivedAt: now() } : found;
      if (c && c !== found) await kv.hset(keyOf('studio', 'clients'), client, JSON.stringify(c));
      const hosts = keyOf('studio', 'hosts');
      if (c && (await kv.hget(hosts, c.host)) === client) await kv.hdel(hosts, c.host);
      await sweep({ client });
      return c ? { client: c, ownHost: await hostIsFree(client, c.host) } : null;
    },

    /**
     * The second step, once the caller has removed the client's files, DNS
     * record and domain: its keys once more (anything written meanwhile),
     * then the time on its slug and host (`held`), then the host's claim
     * unless another client holds it, then its record, then the slug's claim.
     * With no record, it frees the slug alone: an add that stopped before its
     * record held no host. Refused while the client is not archived. Studio only.
     */
    async forgetClient(scope: Scope, actor: Person | null): Promise<void> {
      allowRecord(scope, actor);
      const client = recordSlug(scope);
      const c = await clientAt(client);
      if (c && c.archivedAt === null) throw new ReviewError('invalid', 'Archive the client first.');
      if (c) {
        await sweep({ client });
        const at = now();
        await kv.hset(keyOf('studio', 'held'), `client:${client}`, at);
        await kv.hset(keyOf('studio', 'held'), `host:${c.host}`, at);
        if (await hostIsFree(client, c.host)) await release(`host:${c.host}`);
        await kv.hdel(keyOf('studio', 'clients'), client);
      }
      await release(`client:${client}`);
    },

    /**
     * A new project of the scope's client, with no build yet, who started it,
     * and its repo (`repo`: `<owner>/<name>`, checked by GitHub's rules) or
     * none. Studio only.
     */
    async addProject(scope: Scope, actor: Person | null, input: unknown): Promise<Project> {
      const by = await allow(scope, actor, 'setup', NO_CLIENT);
      const fields = valid(checkProjectInput(input));
      const repo = valid(checkRepo((input as { repo?: unknown } | null)?.repo ?? null));
      if (await projectAt({ client: scope.client, project: fields.slug }))
        throw new ReviewError('invalid', 'That project exists.');
      const p: Project = {
        ...fields,
        client: scope.client,
        build: null,
        createdAt: now(),
        createdBy: authorOf(by),
        repo: repo && { ...repo, by: authorOf(by), at: now() },
      };
      // A new project starts clean too: whatever a write left under its slug, outside any record, goes first.
      await sweep({ client: p.client, project: p.slug });
      await saveProject(p);
      return p;
    },

    /**
     * Records the scope's project's repo (`<owner>/<name>`, checked by
     * GitHub's rules), as `project link --repo` sends it, with who set it and
     * when. Whoever may start the project sets one where none is recorded;
     * the same repo again keeps it. Changing a recorded repo, or clearing it
     * (null), is for the person who set it and the owner (M13): the repo is
     * what every Mac's share is checked against (M18), so a slip is theirs to
     * put right and no one else moves it. Studio only.
     */
    async setRepo(
      scope: Scope,
      actor: Person | null,
      input: unknown,
    ): Promise<{ project: Project; record: 'set' | 'kept' }> {
      const by = await allow(scope, actor, 'setup', NO_PROJECT);
      const repo = valid(checkRepo(input));
      const p = await projectAt(scope);
      if (!p) throw new ReviewError('not_found', NO_PROJECT);
      if (sameRepo(p.repo, repo)) {
        // The owner linking a repo a member recorded makes it the owner's: its access waits from then on.
        if (!p.repo || p.repo.by?.id === by.id || !(await runsGithub(by)))
          return { project: p, record: 'kept' };
        const kept: Project = { ...p, repo: { ...p.repo, by: authorOf(by), at: now() } };
        await saveProject(kept);
        return { project: kept, record: 'kept' };
      }
      if (p.repo !== null && p.repo.by?.id !== by.id) await mayMoveRepo(by, p.repo);
      const next: Project = { ...p, repo: repo && { ...repo, by: authorOf(by), at: now() } };
      await saveProject(next);
      return { project: next, record: 'set' };
    },

    /**
     * Renames the scope's project: its name in the studio and on its
     * client's hub. Its slug, and so its address, its repo and its builds,
     * stay as they are. The name is checked as a new project's is; the same
     * name again keeps the record. Studio only.
     */
    async renameProject(
      scope: Scope,
      actor: Person | null,
      input: unknown,
    ): Promise<{ project: Project; record: 'renamed' | 'kept' }> {
      await allow(scope, actor, 'setup', NO_PROJECT);
      const p = await projectAt(scope);
      if (!p) throw new ReviewError('not_found', NO_PROJECT);
      const { name } = valid(checkProjectInput({ slug: p.slug, name: input }));
      if (name === p.name) return { project: p, record: 'kept' };
      // Read again just before the write: a share or a repo set that lands in the few calls between is
      // still written over, as setBuild's is; the next share or link puts it right.
      const next: Project = { ...((await projectAt(scope)) ?? p), name };
      await saveProject(next);
      return { project: next, record: 'renamed' };
    },

    /*
     * startBuild and setBuild move the pointer with no claim (M17). They are
     * kept for `design-hub dev`'s sample studio (server/dev-studio.ts) and for
     * test setups only: nothing a Mac or a browser on a deployed site can call
     * reaches them. The Mac door (server/mac.ts) and the review API
     * (server/api.ts) never name them, and a share goes live through
     * finishShare's claim alone. server/dev-studio.test.ts holds this.
     */

    /**
     * Starts a build of the scope's project, before any of its files go up:
     * it takes the next number in the project's own order of builds, from
     * the store, never a clock. Only a started build can go live, and setBuild
     * refuses one while a build started after it is live. A build started for
     * a project that was archived and made again was started for none of
     * the new one's. Studio only.
     */
    async startBuild(scope: Scope, actor: Person | null, build: unknown): Promise<void> {
      await allow(scope, actor, 'setup', NO_PROJECT);
      if (!isBuildId(build)) throw new ReviewError('invalid', NOT_VALID, ['build: a build id']);
      if (!(await projectAt(scope))) throw new ReviewError('not_found', NO_PROJECT);
      const key = keyOf(scope, 'builds');
      const n = await kv.hincrby(key, 'next', 1);
      if (!(await kv.hsetnx(key, build, JSON.stringify({ n, live: false }))))
        throw new ReviewError('invalid', 'That build was started already.', ['build: a new build id']);
    },

    /**
     * Points the scope's project at a build. The caller has checked that
     * every file of it is in the file store. Refused for a build never
     * started for this project, or one started before the build the pointer
     * names when this call reads it: a share overtaken by a newer one does
     * not take the project back, which is what lets pruning remove the
     * builds before the live one. The check reads and then writes, with no
     * lock, so of two calls for one project within the same few store calls
     * both can pass and the older build's write can land last; and a build
     * pruned meanwhile, not yet marked live, is still pointed at, with no
     * files. The next share's call puts either right. The build is marked
     * live before the pointer moves. Studio only.
     */
    async setBuild(scope: Scope, actor: Person | null, build: unknown): Promise<Project> {
      await allow(scope, actor, 'setup', NO_PROJECT);
      if (!isBuildId(build)) throw new ReviewError('invalid', NOT_VALID, ['build: a build id']);
      const p = await projectAt(scope);
      if (!p) throw new ReviewError('not_found', NO_PROJECT);
      const key = keyOf(scope, 'builds');
      const entry = readBuildEntry(await kv.hget(key, build));
      if (!entry)
        throw new ReviewError('invalid', 'That build was never started for this project.', [
          'build: one started for this project',
        ]);
      const live = p.build && p.build !== build ? readBuildEntry(await kv.hget(key, p.build)) : null;
      if (live && live.n > entry.n)
        throw new ReviewError('invalid', 'A build started after this one is live.', [
          'build: started after the live one',
        ]);
      await kv.hset(key, build, JSON.stringify({ ...entry, live: true }));
      const next = { ...p, build };
      await saveProject(next);
      return next;
    },

    /** The scope's project's live build and every build started for it, in the order they were started. Studio only. */
    async buildsOf(scope: Scope, actor: Person | null): Promise<{ live: string | null; builds: Build[] }> {
      await allow(scope, actor, 'setup', NO_PROJECT);
      const p = await projectAt(scope);
      if (!p) throw new ReviewError('not_found', NO_PROJECT);
      return { live: p.build, builds: buildsIn(await kv.hgetall(keyOf(scope, 'builds'))) };
    },

    /** Forgets builds of the scope's project, once their files are gone; never the live one. Studio only. */
    async forgetBuilds(scope: Scope, actor: Person | null, builds: string[]): Promise<void> {
      await allow(scope, actor, 'setup', NO_PROJECT);
      const live = (await projectAt(scope))?.build;
      for (const build of builds)
        if (isBuildId(build) && build !== live) await kv.hdel(keyOf(scope, 'builds'), build);
    },

    /** The person a signed session names, if they still may sign in with it, here: in a client's scope, or Studio on the studio's host. */
    async sessionPerson(at: HostScope, id: string, epoch: number): Promise<Person | null> {
      const p = at === STUDIO_SITE ? await personAt('studio', id) : await person(at, id);
      return active(p) && p.epoch === epoch && reaches(p, at) ? p : null;
    },

    /** The scope's Clients and every Studio person; on the studio's own host, the Studio people alone. */
    async listPeople(at: HostScope, actor: Person | null): Promise<Person[]> {
      await allowPeople(at, actor);
      const all = [...(await peopleAt('studio')), ...(at === STUDIO_SITE ? [] : await peopleAt(at))];
      return all.sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name));
    },

    /**
     * A new person and their first link: a Client of the scope's client, or a
     * Studio person; on the studio's own host, a Studio person only. Without
     * an access length, a Client gets the default and Studio is open-ended.
     * Without a team, a Studio person gets the studio's, which every Studio
     * person carries, so the adder's; a Client gets their client's name.
     * An email, when given, is claimed first: an address a live person of
     * the same home holds is refused, with nothing written. The service
     * never mails anyone; whoever calls it does.
     */
    async addPerson(at: HostScope, actor: Person | null, input: unknown): Promise<Issued> {
      const by = await allowPeople(at, actor);
      const { access, team, ...fields } = valid(checkPersonInput(input));
      // A Client belongs to one client: the studio's own host names none.
      const scope = fields.kind === 'studio' ? null : at;
      if (scope === STUDIO_SITE) throw new ReviewError('invalid', NOT_VALID, ['kind: studio here']);
      if (!scope) await allowOwner(at, by);
      // S13: the person's own length, else (a Client) the client's default, then the studio's, then 3m.
      // M12: a Studio person's has no end unless one is set.
      const length = access ?? (scope ? await readDefault(scope) : 'open');
      const p: Person = {
        id: newId(),
        ...fields,
        team: team ?? (scope ? ((await clientAt(scope.client))?.name ?? 'Client') : by.team),
        client: scope ? scope.client : null,
        clients: scope ? null : 'all',
        accessEndsAt: accessEnd(length, deps.now()),
        createdAt: now(),
        addedBy: authorOf(by),
        revokedAt: null,
        epoch: 0,
      };
      if (p.github) {
        await allowUsername(at, by);
        await refuseGithub(p.github, null);
      }
      await saveNew(p);
      return { person: p, token: await issueLink(p) };
    },

    /** Another one-time link, for another device. Their sessions and other unused links stay. */
    async newLink(scope: HostScope, actor: Person | null, id: string): Promise<Issued> {
      const by = await allowPeople(scope, actor);
      const p = await needActive(scope, id);
      if (p.kind === 'studio') await allowOwner(scope, by);
      return { person: p, token: await issueLink(p) };
    },

    /** Ends every session they hold, every unused link and their sign-in code, and gives one new link. */
    async signOutEverywhere(scope: HostScope, actor: Person | null, id: string): Promise<Issued> {
      const by = await allowPeople(scope, actor);
      const p = await needActive(scope, id);
      if (p.kind === 'studio') await allowOwner(scope, by);
      // The epoch first: a failure after it has still ended every session. Atomic, so two at once raise it twice.
      const next = { ...p, epoch: await kv.hincrby(keyOf(homeOf(p), 'epochs'), id, 1) };
      // An unused code is an unused way in, as a link is.
      await kv.hdel(keyOf(homeOf(p), 'codes'), id);
      await dropLinks(p);
      return { person: next, token: await issueLink(next) };
    },

    async revoke(scope: HostScope, actor: Person | null, id: string): Promise<Person> {
      const by = await allowPeople(scope, actor);
      if (by.id === id) throw new ReviewError('invalid', 'You cannot revoke yourself.');
      const p = await needPerson(scope, id);
      if (p.kind === 'studio') await allowOwner(scope, by);
      const revokedAt = p.revokedAt ?? now();
      // Revocation and the epoch before the links go, so a failure part-way never leaves an active
      // person; a leftover link opens nothing for someone revoked.
      if (!p.revokedAt) await kv.hset(keyOf(homeOf(p), 'revoked'), id, revokedAt);
      const epoch = await kv.hincrby(keyOf(homeOf(p), 'epochs'), id, 1);
      // Who revoked them, beside the revocation and never in the profile, which a stale write could
      // carry back: written once, so a revoke run again keeps the first.
      await kv.hsetnx(keyOf(homeOf(p), 'revoked'), revokerField(id), JSON.stringify(authorOf(by)));
      // Revoked, they hold their address no more: someone added again may have it (E5). Their code
      // signs nobody in, since useCode reads them again.
      await releaseEmail(p, p.email);
      await dropLinks(p);
      return { ...p, revokedAt, epoch };
    },

    /** Sets one person's access length, counted from now. Their sessions follow at the gate's next check, within five minutes. */
    async setAccess(scope: HostScope, actor: Person | null, id: string, access: unknown): Promise<Person> {
      const by = await allowPeople(scope, actor);
      const length = valid(checkAccess(access));
      const p = await needPerson(scope, id);
      if (p.kind === 'studio') await allowOwner(scope, by);
      if (p.revokedAt) throw new ReviewError('invalid', 'That person is revoked; add them again.');
      // Ended, they held their username no more: if another live person holds it now, theirs is cleared.
      const ended = p.accessEndsAt !== null && p.accessEndsAt <= now();
      const freed = ended && p.github !== null && (await github.githubRefusal(p.github, p.id)) !== null;
      await savePerson({
        ...p,
        accessEndsAt: accessEnd(length, deps.now()),
        ...(freed ? { github: null } : {}),
      });
      // Read back, so the answer carries a revocation or epoch that landed meanwhile.
      return (await personAt(homeOf(p), id)) as Person;
    },

    /**
     * Sets, changes or clears (null, or empty) the address one person signs
     * in with by code. The new address is claimed before the profile names
     * it, and refused while another live person of the same home holds it;
     * the old one is freed after. The same address saved again claims it
     * again, which mends an entry left missing or stale. Any change ends their live code, which was
     * sent to the old address. Studio only (the `people` action).
     */
    async setEmail(at: HostScope, actor: Person | null, id: string, email: unknown): Promise<Person> {
      const by = await allowPeople(at, actor);
      const address = valid(checkEmail(email));
      const p = await needPerson(at, id);
      if (p.kind === 'studio') await allowOwner(at, by);
      if (p.revokedAt) throw new ReviewError('invalid', 'That person is revoked; add them again.');
      // Claimed even when the profile names it already: saving it again mends an entry that a change at
      // the same moment, or a step that stopped part way, left missing or someone else's.
      if (address !== null && !(await claimEmail(p, address))) throw takenEmail();
      if (address === p.email) return p;
      await savePerson({ ...p, email: address });
      await releaseEmail(p, p.email);
      await kv.hdel(keyOf(homeOf(p), 'codes'), id);
      return (await personAt(homeOf(p), id)) as Person;
    },

    /**
     * Sets, changes or clears (null, or empty) a live Studio person's GitHub
     * username. Refused for the home's own account or another live studio
     * person's. The waiting list follows: it lists only what the studio asks
     * for now. The
     * owner's alone: nobody else changes anyone's, their own included.
     */
    async setGithub(at: HostScope, actor: Person | null, id: string, input: unknown): Promise<Person> {
      const by = studioActor(actor);
      await allowUsername(at, by);
      const name = typeof input === 'string' ? input.trim() || null : (input ?? null);
      if (name !== null && !isGithub(name))
        throw new ReviewError('invalid', 'Type their username, such as max-example.', [
          'github: Type their username, such as max-example.',
        ]);
      const p = await needPerson(STUDIO_SITE, id);
      if (p.kind !== 'studio' || !active(p))
        throw new ReviewError('invalid', 'That person is not in the studio.');
      if (name !== null) await refuseGithub(name, p.id);
      if (name === p.github) return p;
      await savePerson({ ...p, github: name });
      return (await personAt('studio', id)) as Person;
    },

    /** How long a new Client of the scope's client keeps access unless Studio says otherwise: the client's default, else the studio's. */
    async defaultAccess(scope: Scope, actor: Person | null): Promise<Access> {
      await allow(scope, actor, 'people', NO_PERSON);
      return readDefault(scope);
    },

    /**
     * Sets what defaultAccess reads for the scope: the client's own default
     * on a studio site's client host, the studio's in the local store, whose
     * client has no record. Never the studio's for a client whose record is
     * gone. Studio only.
     */
    async setDefaultAccess(scope: Scope, actor: Person | null, access: unknown): Promise<Access> {
      const by = await allow(scope, actor, 'people', NO_PERSON);
      const length = valid(checkAccess(access));
      if (scope.client === LOCAL_CLIENT) {
        // The local store's default is the studio's own setting: the owner's (M13).
        await allowOwner(scope, by);
        await kv.hset(keyOf('studio', 'settings'), 'access', length);
        return length;
      }
      const c = await clientAt(scope.client);
      if (!c) throw new ReviewError('not_found', NO_PERSON);
      await kv.hset(keyOf('studio', 'clients'), c.slug, JSON.stringify({ ...c, access: length }));
      return length;
    },

    /** A new Studio person, who works in every client. No link: each comes from newStudioLink, for one host. Studio only. */
    async addStudioPerson(actor: Person | null, input: unknown): Promise<Person> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor);
      const given = (input as { github?: unknown } | null)?.github;
      if (given != null && !(typeof given === 'string' && !given.trim()))
        await allowGithub(actor, 'change a GitHub username');
      return newStudioPerson(input);
    },

    /** Another one-time link for a Studio person: it signs in one device, on the studio's host or whichever client host it is opened. Studio only. */
    async newStudioLink(actor: Person | null, id: string): Promise<Issued> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor);
      const p = await personAt('studio', id);
      if (!p) throw new ReviewError('not_found', NO_PERSON);
      if (!active(p)) throw new ReviewError('invalid', 'That person is revoked or their access has ended.');
      return { person: p, token: await issueLink(p) };
    },

    /** The studio's default access length, what a client without its own gives. Studio only. */
    async studioAccess(actor: Person | null): Promise<Access> {
      allowStudio(actor);
      return studioDefault();
    },

    async setStudioAccess(actor: Person | null, access: unknown): Promise<Access> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor);
      const length = valid(checkAccess(access));
      await kv.hset(keyOf('studio', 'settings'), 'access', length);
      return length;
    },

    /**
     * Whether a people answer carries GitHub usernames for this actor
     * (runsGithub): the key holder, or the owner once one is set. The
     * adapters ask it on the studio's host and the owner's own Mac only.
     */
    async seesGithub(actor: Person | null): Promise<boolean> {
      return !!actor && actor.kind === 'studio' && runsGithub(actor);
    },

    /** The actor's role (M13), read from the studio's owner: null for a Client or nobody signed in. */
    async role(actor: Person | null): Promise<Role | null> {
      return actor ? roleFor(actor) : null;
    },

    /**
     * The studio's name, as its people see it named, for the first-sign-in
     * tour: its owner's team, which `studio create` sets to the name in
     * studio.json, else a Studio actor's own team. Anyone signed in may read
     * it; null for nobody, or a Client while the studio has no owner.
     */
    async studioName(actor: Person | null): Promise<string | null> {
      if (!actor) return null;
      const named = await kv.hget(keyOf('studio', 'brand'), 'name');
      if (named) return named;
      const id = await ownerId();
      const owner = id ? await personAt('studio', id) : null;
      return owner?.team ?? (actor.kind === 'studio' ? actor.team : null);
    },

    /**
     * The studio's brand, for every page and the sign-in pages before anyone
     * signs in, so it asks for no actor: the name the owner gave it, else the
     * owner's team (studioName's rule), and the logo's address, if any.
     */
    async brand(): Promise<Brand> {
      return readBrand();
    },

    /** The logo's bytes, for the gate to serve before sign-in: anyone may read it, as the sign-in page shows it. Null for none. */
    async logo(): Promise<(LogoMeta & { bytes: Uint8Array }) | null> {
      const at = keyOf('studio', 'brand');
      const [meta, data] = await Promise.all([kv.hget(at, 'logo'), kv.hget(at, 'logoData')]);
      const logo = readLogoMeta(meta);
      const bytes = logo && data ? logoBytes(data) : null;
      return logo && bytes ? { ...logo, bytes } : null;
    },

    /**
     * Sets the studio's name, its logo, or both: `name` a name, `logo`
     * `{ type, data }` (core/review/brand.ts) or null to take it off. A field
     * left out is kept. The owner's alone: a member is told to ask them.
     */
    async setBrand(actor: Person | null, input: unknown): Promise<Brand> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor, 'change the studio’s name and logo');
      const i = isRecord(input) ? input : {};
      const problems: string[] = [];
      const name = 'name' in i ? checkStudioName(i.name) : null;
      if (name && !name.ok) problems.push(...name.problems);
      const logo = 'logo' in i && i.logo !== null ? await checkLogo(i.logo) : null;
      if (logo && !logo.ok) problems.push(...logo.problems);
      if (problems.length) throw new ReviewError('invalid', brandRefusal(problems), problems);
      const at = keyOf('studio', 'brand');
      if (name?.ok) await kv.hset(at, 'name', name.value);
      if (logo?.ok) await saveLogo(logo.value);
      else if ('logo' in i && i.logo === null) {
        await kv.hdel(at, 'logo');
        await kv.hdel(at, 'logoData');
      }
      return readBrand();
    },

    /**
     * The actor changes their own name: anyone signed in and live, a Client
     * too, as it is theirs. Nobody changes another's name here.
     */
    async renameSelf(actor: Person | null, input: unknown): Promise<Person> {
      if (!actor) throw new ReviewError('unauthorized', 'Sign in with your link to do that.');
      const home = homeOf(actor);
      const p = await personAt(home, actor.id);
      if (!active(p)) throw new ReviewError('forbidden', 'You cannot do that.');
      const name = checkName(input, LIMITS.name);
      if (!name.ok) throw new ReviewError('invalid', NAME_REFUSAL, name.problems);
      if (name.value !== p.name) await savePerson({ ...p, name: name.value });
      return (await personAt(home, actor.id)) as Person;
    },

    /** The studio's owner, a person's id, or null while none is set. Studio only. */
    async owner(actor: Person | null): Promise<string | null> {
      allowStudio(actor);
      return ownerId();
    },

    /**
     * Makes a live Studio person (there, not revoked, access not ended) the
     * studio's owner. A live owner already set is kept (`kept`); one revoked
     * or past their end date is replaced (`changed`, `from` naming them). The
     * owner's alone, which every Studio person is while none is set, and the
     * commands that hold the keys always.
     */
    async setOwner(
      actor: Person | null,
      id: string,
    ): Promise<{ owner: string; state: 'set' | 'kept' | 'changed'; from?: string }> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor);
      const settings = keyOf('studio', 'settings');
      const kept = await ownerId();
      if (kept !== null && active(await personAt('studio', kept))) return { owner: kept, state: 'kept' };
      const p = await personAt('studio', id);
      if (!active(p)) throw new ReviewError('not_found', NO_PERSON);
      if (kept !== null) {
        await kv.hset(settings, 'owner', p.id);
        return { owner: p.id, state: 'changed', from: kept };
      }
      if (await kv.hsetnx(settings, 'owner', p.id)) return { owner: p.id, state: 'set' };
      return { owner: (await ownerId()) as string, state: 'kept' };
    },

    /**
     * M12, once per studio: clears the end date of every live Studio person
     * (not revoked, end date still ahead), from when Studio access ended like
     * a Client's. One whose access has already ended stays ended. Marked done
     * in `settings.studioOpenAt` after, so a later run leaves an end date the
     * owner set since; a run stopped part way clears again. Answers who it
     * cleared, or `kept` when it was done before. The owner's alone.
     */
    async openStudioPeople(
      actor: Person | null,
    ): Promise<{ state: 'cleared' | 'kept'; cleared: { id: string; name: string }[] }> {
      allowStudio(actor);
      await allowOwner(STUDIO_SITE, actor);
      const settings = keyOf('studio', 'settings');
      if ((await kv.hget(settings, 'studioOpenAt')) !== null) return { state: 'kept', cleared: [] };
      const cleared: { id: string; name: string }[] = [];
      for (const p of await peopleAt('studio'))
        if (active(p) && p.accessEndsAt !== null) {
          await savePerson({ ...p, accessEndsAt: null });
          cleared.push({ id: p.id, name: p.name });
        }
      await kv.hsetnx(settings, 'studioOpenAt', now());
      return { state: 'cleared', cleared };
    },

    /** Who a link signs in here, without using it: mail and chat previews open links too. */
    async peekLink(at: HostScope, token: string): Promise<Person | null> {
      const found = await findLink(at, token);
      return found ? linkPerson(at, found) : null;
    },

    /**
     * Uses a link up and returns who it signs in. The claim (HSETNX on
     * `used`, then the link's delete) decides: of two requests with one
     * token, only the one that wrote the claim gets a person, so a link signs
     * in one device at most. The other is a second press: it signs in only
     * the same browser (`browser`, its `try` cookie) inside CLAIM_SECONDS,
     * the person read again. Who it signs in is read and checked first. Only
     * a link of the scope's client, or a Studio person's, is found at all; on
     * the studio's own host, only a Studio person's.
     */
    async useLink(at: HostScope, token: string, browser: string | null = null): Promise<Person | null> {
      if (!LINK_TOKEN.test(token)) return null;
      const by = await browserOf(browser);
      const found = await findLink(at, token);
      // Every read and check comes before the claim, so a store failure before it leaves the link usable.
      const p = found && (await linkPerson(at, found));
      if (!found) return againLink(at, token, by);
      if (!p) return null;
      if (!(await claimUse(found.home, found.hash, p, by))) return reclaim(at, found.home, found.hash, by);
      if (!(await take(found.home, keyOf(found.home, 'links'), found.hash, found.hash))) return null;
      // A revoke or sign out everywhere can land between the check and the claim, before its
      // dropLinks reaches this link: read again, and sign in only someone still active on the same epoch.
      const after = await personAt(found.home, p.id);
      return active(after) && after.epoch === p.epoch ? after : null;
    },

    /**
     * A new sign-in code for whoever holds `email` where `at` is (emailPerson),
     * asked by the gate with no actor, in place of their live one: the person
     * and the code, for the caller to mail, or null. Null, never a throw, for
     * an address that is malformed, unknown here, revoked, past its access
     * end, asked again inside a minute, or past CODE.perHour this hour, so
     * the gate gives one answer whatever comes back. The store keeps only the
     * code's HMAC (`hash`, which the mail's idempotency key names); the new
     * code's wrong tries are counted apart from any other's.
     */
    async askCode(
      at: HostScope,
      email: unknown,
    ): Promise<{ person: Person; code: string; hash: string } | null> {
      const key = codeKey();
      const address = emailOf(email);
      const p = address === null ? null : await emailPerson(at, address);
      if (!p) return null;
      const home = homeOf(p);
      const t = deps.now().getTime();
      const live = readCode(await kv.hget(keyOf(home, 'codes'), p.id));
      // One a minute, read from the live code; two asks at once may both pass it, and claimMinute lets one on.
      if (live && t - Date.parse(live.sentAt) < CODE.gapSeconds * 1000) return null;
      // Two asks at once both pass that read: this claim lets one of them on.
      if (!(await claimMinute(home, p.id, t))) return null;
      if (!(await countSend(home, p.id, t))) return null;
      const code = newCode();
      const stored: Code = {
        hash: await codeHash(key, p.id, code),
        expiresAt: new Date(t + CODE.minutes * MINUTE_MS).toISOString(),
        sentAt: new Date(t).toISOString(),
      };
      await kv.hset(keyOf(home, 'codes'), p.id, JSON.stringify(stored));
      // The counts of codes already past their end go; a try counted on one after this is refused
      // by useCode's second look at the end, so no code ever gets its count back.
      await dropFields(keyOf(home, 'tries'), p.id, (end) => Number(end) > t);
      return { person: p, code, hash: stored.hash };
    },

    /**
     * Counts one request from a network address against the gate's cap
     * (CAP), in this clock minute, before anyone is looked up: true while it
     * is within. The address is kept as an HMAC under the code key, never as
     * it is; the minute two before goes, so the store holds about two.
     */
    async hit(kind: CapKind, address: string): Promise<boolean> {
      const minute = Math.floor(deps.now().getTime() / MINUTE_MS);
      const field = `${kind}:${await hmacHex(codeKey(), `hit\n${address}`)}`;
      const n = await kv.hincrby(keyOf('studio', 'hits', minute), field, 1);
      if (minute >= 2) await kv.del(keyOf('studio', 'hits', minute - 2));
      return n <= CAP[kind];
    },

    /** Records what a mail the studio sent was answered, for Studio: the time of the last that was taken, or of the last that was not. */
    async recordMail(answer: Sent): Promise<void> {
      await kv.hset(keyOf('studio', 'mail'), answer === 'sent' ? 'okAt' : 'failedAt', now());
    },

    /** When a mail the studio sent was last taken, and last not. */
    async mailRecord(): Promise<MailRecord> {
      const record = await kv.hgetall(keyOf('studio', 'mail'));
      return { okAt: record.okAt ?? null, failedAt: record.failedAt ?? null };
    },

    /**
     * Signs in with a code, asked by the gate with no actor: who it signs in,
     * or null. The wrong tries are raised before the compare, so the count is
     * the limit: past CODE.tries the code is dead, a right answer too, and no
     * two requests at once get a 6th try. The compare runs in constant time.
     * The claim is useLink's: of two right answers at once, one signs in, and
     * the other only when it is the same browser pressing again (`browser`).
     * The person is read again after it, so a revoke, a sign out everywhere
     * or a changed address that landed meanwhile signs nobody in.
     */
    async useCode(
      at: HostScope,
      email: unknown,
      code: unknown,
      browser: string | null = null,
    ): Promise<Person | null> {
      const key = codeKey();
      const address = emailOf(email);
      const given = codeOf(code);
      const p = address === null || given === null ? null : await emailPerson(at, address);
      if (!p || address === null || given === null) return null;
      const home = homeOf(p);
      const hash = await codeHash(key, p.id, given);
      const first = await firstUse(home, p, hash, await browserOf(browser));
      // A code already used, or one this answer did not claim: the browser that claimed it, pressing again.
      if (first === 'taken') return reclaim(at, home, hash, await browserOf(browser), address);
      const after = first ? await personAt(home, p.id) : null;
      return active(after) && after.epoch === p.epoch && after.email === address && reaches(after, at)
        ? after
        : null;
    },

    /**
     * A prototype's comments as the actor's view sees them. `viewAs: 'client'`
     * is Studio's Client view; it never widens a Client's.
     */
    async listComments(
      scope: Scope,
      actor: Person | null,
      prototype: string,
      viewAs?: unknown,
    ): Promise<Comment[]> {
      const by = await allow(scope, actor, 'read', NO_COMMENT);
      const view = viewOf(by, valid(checkViewAs(viewAs)));
      if (!(await reachable(scope, view, prototype))) return [];
      return visibleTo(view, await commentsOf(scope, prototype));
    },

    /** Every comment on every prototype of the scope's project the actor may see, for the CLI (which acts as Studio). */
    async allComments(scope: Scope, actor: Person | null): Promise<Comment[]> {
      const by = await allow(scope, actor, 'read', NO_COMMENT);
      const view = viewOf(by);
      const prototypes = [];
      for (const p of await kv.smembers(keyOf(scope, 'prototypes')))
        if (await reachable(scope, view, p)) prototypes.push(p);
      return visibleTo(view, (await Promise.all(prototypes.map((p) => commentsOf(scope, p)))).flat());
    },

    /**
     * A new thread. A Client's is client-facing whatever the input says;
     * Studio's is internal unless `audience` is 'client'. Its number is the
     * next of its audience on the prototype, never one used before.
     */
    async add(
      scope: Scope,
      actor: Person | null,
      input: { body?: unknown; anchor?: unknown; states?: unknown; audience?: unknown },
    ): Promise<Comment> {
      const by = await allow(scope, actor, 'comment', NO_COMMENT);
      const [body, anchor, asked] = validAll<[string, Anchor, Audience | null]>(
        checkBody(input.body),
        checkAnchor(input.anchor),
        checkAudience(input.audience),
      );
      // A Client's thread on a prototype that is not client-facing: the answer an unknown id gets.
      if (!(await reachable(scope, viewOf(by), anchor.prototype)))
        throw new ReviewError('not_found', NO_COMMENT);
      const id = newId();
      const triage = deps.triage
        ? await deps
            .triage({ body, prototype: anchor.prototype, url: anchor.url, states: checkStates(input.states) })
            // Triage is a convenience; a triager that throws never costs the comment.
            .catch(() => null)
        : null;
      const c: Comment = {
        id,
        thread: id,
        author: authorOf(by),
        body,
        createdAt: now(),
        editedAt: null,
        anchor,
        status: 'open',
        resolvedBy: null,
        triage,
        audience: audienceFor(by, asked),
        number: 0,
      };
      c.number = await nextNumber(scope, anchor.prototype, c.audience);
      await kv.sadd(keyOf(scope, 'prototypes'), anchor.prototype);
      await saveComment(scope, anchor.prototype, c);
      return c;
    },

    async reply(
      scope: Scope,
      actor: Person | null,
      input: { prototype: string; thread: string; body?: unknown },
    ): Promise<Comment> {
      const { actor: by, root } = await needRoot(scope, actor, input.prototype, input.thread);
      permit(scope, by, 'comment', root);
      const id = newId();
      const c: Comment = {
        id,
        thread: root.id,
        author: authorOf(by),
        body: valid(checkBody(input.body)),
        createdAt: now(),
        editedAt: null,
        anchor: null,
        status: 'open',
        resolvedBy: null,
        triage: null,
        // A reply follows its thread; nobody sets it.
        audience: root.audience,
        number: root.number,
      };
      await saveComment(scope, input.prototype, c);
      return c;
    },

    async edit(
      scope: Scope,
      actor: Person | null,
      input: { prototype: string; id: string; body?: unknown },
    ): Promise<Comment> {
      const { actor: by, comment: c, root } = await needThread(scope, actor, input.prototype, input.id);
      permit(scope, by, 'edit', root, c);
      const next = { ...c, body: valid(checkBody(input.body)), editedAt: now() };
      await saveComment(scope, input.prototype, next);
      return next;
    },

    /** Deletes a comment; deleting a thread's root deletes its replies with it. */
    async remove(
      scope: Scope,
      actor: Person | null,
      input: { prototype: string; id: string },
    ): Promise<string[]> {
      const { actor: by, comment: c, root } = await needThread(scope, actor, input.prototype, input.id);
      permit(scope, by, 'delete', root, c);
      const gone = isRoot(c)
        ? (await commentsOf(scope, input.prototype)).filter((x) => x.thread === c.id)
        : [c];
      for (const x of gone) await kv.hdel(keyOf(scope, 'comments', input.prototype), x.id);
      // The answer names only what the actor may see, judged with the thread's root beside it.
      const shown = new Set(visibleTo(viewOf(by), [root, ...gone]).map((x) => x.id));
      return gone.filter((x) => shown.has(x.id)).map((x) => x.id);
    },

    async resolve(
      scope: Scope,
      actor: Person | null,
      input: { prototype: string; id: string; resolved: boolean },
    ): Promise<Comment> {
      const { actor: by, root: c } = await needRoot(scope, actor, input.prototype, input.id);
      permit(scope, by, 'resolve', c);
      const next: Comment = input.resolved
        ? { ...c, status: 'resolved', resolvedBy: authorOf(by) }
        : { ...c, status: 'open', resolvedBy: null, reopenedBy: authorOf(by) };
      await saveComment(scope, input.prototype, next);
      return next;
    },

    async retriage(
      scope: Scope,
      actor: Person | null,
      input: { prototype: string; id: string; triage?: unknown; states?: unknown },
    ): Promise<Comment> {
      const by = await allow(scope, actor, 'triage', NO_COMMENT);
      const { root: c } = await needRoot(scope, actor, input.prototype, input.id);
      const states = checkStates(input.states);
      const { kind, state } = valid(checkTriage(input.triage, states.length ? states : null));
      const triage: Triage = { kind, state, by: 'person', confidence: null, person: authorOf(by) };
      const next: Comment = { ...c, triage };
      await saveComment(scope, input.prototype, next);
      return next;
    },

    setAudience,

    /**
     * What Studio marked on a prototype's dials and variants, with the view
     * the actor gets. A Client reads the marks too: their page needs a dial
     * Studio switched back to internal as much as one it shared, and the
     * names are in the prototype's own code already. An internal prototype
     * has none for a Client, as it has no comments.
     */
    async controlsOf(
      scope: Scope,
      actor: Person | null,
      prototype: unknown,
    ): Promise<{ view: PersonKind } & Marks> {
      const by = await allow(scope, actor, 'read', NO_PROTOTYPE);
      if (!isPrototypeSlug(prototype))
        throw new ReviewError('invalid', NOT_VALID, ['prototype: a prototype slug']);
      const view = viewOf(by);
      if (!(await reachable(scope, view, prototype))) throw new ReviewError('not_found', NO_PROTOTYPE);
      return { view, ...readMarks(await kv.hgetall(keyOf(scope, 'controls', prototype))) };
    },

    /**
     * Marks one dial or one variant client-facing or internal. A dial's mark
     * is stored either way, because it overrules what the code says; a
     * variant's internal is the field's absence. Studio only. The server
     * keeps no list of a prototype's controls, so any well-formed id is taken.
     */
    async setControl(
      scope: Scope,
      actor: Person | null,
      input: { prototype: unknown; kind: unknown; id: unknown; audience: unknown },
    ): Promise<{ kind: ControlKind; id: string; audience: Audience }> {
      await allow(scope, actor, 'audience', NO_PROTOTYPE);
      const [slug, mark] = validAll<[string, { kind: ControlKind; id: string; audience: Audience }]>(
        isPrototypeSlug(input.prototype)
          ? { ok: true, value: input.prototype }
          : { ok: false, problems: ['prototype: a prototype slug'] },
        checkControl(input),
      );
      const controls = keyOf(scope, 'controls', slug);
      const field = controlField(mark.kind, mark.id);
      if (mark.kind === 'variant' && mark.audience === 'internal') await kv.hdel(controls, field);
      else await kv.hset(controls, field, mark.audience);
      return mark;
    },

    /**
     * Who a prototype of the scope's project is for, asked by the gate with no
     * actor. Absent, or any value but `client`, is internal; a name that
     * cannot be a prototype is internal without asking the store.
     */
    async audienceOf(scope: Scope, prototype: string): Promise<Audience> {
      return (await isClientFacing(scope, prototype)) ? 'client' : 'internal';
    },

    /**
     * What the index is built from: the view the actor gets (Client view for
     * Studio with `viewAs: 'client'`) and every client-facing slug. The
     * server keeps no list of internal ones: Studio's view reads the build's
     * own list, which the gate refuses to a Client.
     */
    async visiblePrototypes(
      scope: Scope,
      actor: Person | null,
      viewAs?: unknown,
    ): Promise<{ view: PersonKind; clientFacing: string[] }> {
      const by = await allow(scope, actor, 'read', NO_PROTOTYPE);
      const view = viewOf(by, valid(checkViewAs(viewAs)));
      const all = await kv.hgetall(keyOf(scope, 'audiences'));
      const clientFacing = Object.entries(all)
        .filter(([slug, value]) => value === 'client' && isPrototypeSlug(slug))
        .map(([slug]) => slug)
        .sort();
      return { view, clientFacing };
    },

    /**
     * Where a comment lives, for the CLI, which has an id and no prototype;
     * null when the actor may not see it, and outside the actor's scope or in
     * a client that is not live, as for an id that is not there.
     */
    async locate(
      scope: Scope,
      actor: Person | null,
      id: string,
    ): Promise<{ prototype: string; comment: Comment } | null> {
      const by = await allow(scope, actor, 'read', NO_COMMENT).catch((error: unknown) => {
        if (error instanceof ReviewError && error.code === 'not_found') return null;
        throw error;
      });
      if (!by) return null;
      for (const prototype of await kv.smembers(keyOf(scope, 'prototypes'))) {
        const found = await seen(scope, by, prototype, id);
        if (found) return { prototype, comment: found.comment };
      }
      return null;
    },
  };
}

export type Review = ReturnType<typeof createReview>;
