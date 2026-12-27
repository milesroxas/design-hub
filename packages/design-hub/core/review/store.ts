// The one storage port the review service needs: a few Redis-shaped hash
// and set operations. A studio's is Upstash Redis over REST or Postgres
// (server/stores/); dev and tests use the in-memory store below, which
// the dev server persists to a file (server/file-kv.ts).
import { SLUG } from '../feature.ts';
import { isClientSlug, isProjectSlug } from '../prototype.ts';
import { LOCAL_CLIENT, type Scope } from './model.ts';

/** A comment's or a control's prototype: any kebab-case name, so reading one that is reserved finds nothing, as before. */
const isKebab = (v: unknown): v is string => typeof v === 'string' && SLUG.test(v);
/** A minute's number in a key: a whole count, never anything that could hold a `:`. */
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export interface KV {
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<void>;
  /** How many fields it removed: 1, or 0 when the field was not there. Atomic, so it can claim a record. */
  hdel(key: string, field: string): Promise<number>;
  /** Sets a field only when it is not there: true when this call set it. Atomic, so of two at once one claims it. */
  hsetnx(key: string, field: string, value: string): Promise<boolean>;
  hgetall(key: string): Promise<Record<string, string>>;
  /** Adds `by` to a field's integer (absent is 0) and returns the result. Atomic: two calls always add both. */
  hincrby(key: string, field: string, by: number): Promise<number>;
  sadd(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
  /** Removes a whole key, a hash or a set; one that is not there is no error. */
  del(key: string): Promise<void>;
  /**
   * Removes every key, hash or set, whose name starts with `prefix`, taken as
   * plain text (no character in it is a pattern); none is no error. Not one
   * atomic step: a key written while it runs may stay. Redis: SCAN … MATCH,
   * then DEL; Postgres: DELETE … WHERE key LIKE, the prefix escaped.
   */
  delPrefix(prefix: string): Promise<void>;
}

/**
 * Every key the hub writes starts here, so a shared Redis never mixes it with
 * another app's data. Bumped when the stored shapes change without a
 * migration: records under an older prefix are simply never read.
 */
const PREFIX = 'hub4:';

/**
 * The studio's own records: Studio people (profile, revocation, epoch and
 * links, as a client's below) and `settings`, one field each: `access` is the
 * default access length, `hostProvenAt` when the studio's own host first
 * answered its proof, `owner` the id of the studio's owner (M13: a role is
 * read from it, never stored on a person), `studioOpenAt` when Studio
 * people's end dates were cleared, once (M12), `plan` the hosting plan
 * `studio deploy` last read, `free` or `paid` (absent reads as free, so the
 * file budget holds). `usage`: the files the site permitted shares to
 * upload, by UTC day, `<yyyy-mm-dd>` to a count raised by HINCRBY, the free
 * plan's budget summed over 32 of them (core/review/shares.ts).
 * `githubHome`, in settings: the studio's GitHub home as `github home` read
 * it (core/review/github.ts). `github`: what the owner's Mac reported of the
 * GitHub changes it makes (M6, M19), a change's id to `{ invited, doneAt }`;
 * the waiting list itself is never stored (core/review/github.ts). `proof`: while a command waits for the studio's own
 * host, one field, hex(sha256(ask)) to the answer the gate gives there.
 * `mark`, one field, `id`: the id of the one studio
 * this database serves (its studio.json `id`), set once by `studio create`
 * and checked by every command before it acts (server/mark.ts). No other
 * key names a studio, so two studios on one database would be one studio.
 * `mail`, two fields, `okAt` and `failedAt`: when a mail the studio sends was
 * last taken and last not, set after every send by whoever sent it.
 * `hits:<minute>` (minutes since the epoch): the gate's cap per network
 * address, `<kind>:<HMAC of the address>` to the requests counted that
 * minute, raised by HINCRBY, so the count is the cap; the key of two minutes
 * before goes on the next count.
 *
 * Macs (M3). `connect`: a Mac asking to join, hex(sha256(secret)) to
 * `{ code, name, expiresAt }`, swept of ended ones when another starts; and
 * `ok:<that hash>` to the id of the Studio person who allowed it, written
 * with HSETNX, so one Allow holds. `join` collects once: deleting the
 * request (HDEL) decides who. `devices`: hex(sha256(token)) to a Device,
 * written once with HSETNX and deleted when the Mac is removed. `seen`: the
 * same hash to when the Mac was last used, kept apart so its hourly write
 * can never bring back a removed Mac. Never a secret or a token.
 *
 * `brand`: the studio's own name and logo (core/review/brand.ts), the
 * owner's to set. `name`, the name; `logo`, the logo's meta as JSON
 * (`{ type, width, height, id }`); `logoData`, its bytes in base64, read
 * only when the gate serves it, so a page's read of the brand stays small.
 */
type StudioName =
  | 'people'
  | 'revoked'
  | 'epochs'
  | 'links'
  | 'settings'
  | 'mark'
  | 'proof'
  | 'mail'
  | 'connect'
  | 'devices'
  | 'seen'
  | 'usage'
  | 'github'
  | 'brand';

/**
 * The studio's clients, outside every scope: `clients`, a client's slug to
 * its Client; `hosts`, a host name to the slug of the client it serves, or
 * to `studio` (STUDIO_SITE) for the studio's own host, which no client slug is;
 * `claims`, one counter per slug (`client:<slug>`) and per host
 * (`host:<host>`), raised by HINCRBY when a client is added: whoever raised
 * it to 1 holds it, so two adds at once never both get one. Archiving a
 * client deletes its fields, so the slug and the host can be claimed again.
 * `held`, the same fields, each the time a client that had it was archived:
 * neither is added again until every gate's cached answer for the host has
 * surely run out (REUSE_SECONDS in service.ts).
 */
type DirectoryName = 'clients' | 'hosts' | 'claims' | 'held';
const DIRECTORY: readonly string[] = ['clients', 'hosts', 'claims', 'held'];

/**
 * A client's people, in four records. `people`: a profile, everything but
 * revocation and epoch, which nothing here can overwrite. `revoked`: when a
 * person was revoked, written once by revoke, never cleared; and beside it,
 * field `<id>:by`, who revoked them (an Author), written once too. `epochs`: a
 * person's session epoch, only ever raised, by HINCRBY; absent is 0.
 * `links`: one-time sign-in links, hex(sha256(token)) to a Link. And
 * `projects`: the client's projects, a slug to its Project. `proof`: while
 * `client add` waits for the client's host, one field, hex(sha256(ask)) to
 * the answer the gate gives for that ask (PROOF_PATH in prototype.ts).
 * `handoffs`: Studio opening this client from the studio's host,
 * hex(sha256(token)) to a Handoff, deleted when the client's host claims it.
 * `requests`: projects a studio person asked the owner for (requests.ts),
 * an id to a ProjectRequest, deleted when the project is made or the request
 * removed. `decks`: the links that open one presentation with no sign-in
 * (core/review/decks.ts), a link's token to its record.
 *
 * Email sign-in, kept the same way for a client's people and the studio's
 * own: `emails`, an address to the id of the one live person holding it,
 * claimed with HSETNX and released when the address changes or the person is
 * revoked. `codes`, a person's id to their one live Code; a dead or expired
 * one stays until a new code replaces it or a right answer removes it.
 * `tries`, `<person id>:<code's end, ms>` to the wrong tries on that code,
 * raised by HINCRBY before each compare, so each code counts its own and no
 * reset is ever raced; ended codes' fields go when a new code is made. `sends`,
 * `<person id>:<hour>` (hours since the epoch) to the codes made for them
 * that hour, raised by HINCRBY before a code is made, so the count is the
 * limit; their other hours' fields go on their next ask. `asks`,
 * `<person id>:<minute>` to the asks of that clock minute, raised by HINCRBY:
 * only the ask that raised it to 1 may make a code, so two at once make one;
 * their other minutes' fields go on their next ask. `used` (email.md
 * calls it `claims`, which the studio's directory already names), what a
 * used link or code was claimed by, for a second press from the same browser:
 * hex(sha256(token)) of a link, or a code's HMAC, to a Claim, written with
 * HSETNX, so of two claims at once one holds; and a person's id to their one
 * Claim's field, so their earlier one goes when they make a new one.
 */
type ClientName =
  | 'people'
  | 'revoked'
  | 'epochs'
  | 'links'
  | 'emails'
  | 'codes'
  | 'tries'
  | 'sends'
  | 'asks'
  | 'used';
type ClientOnlyName = 'projects' | 'proof' | 'handoffs' | 'requests' | 'decks';

/**
 * A project's records. `audiences`: which prototypes are client-facing,
 * field `<slug>`, value `client`; only client-facing is stored, internal is
 * the field's absence, and any other value reads as internal too.
 * `counters`: the last thread number given on each prototype, only ever
 * raised by HINCRBY: field `<prototype>` counts client-facing threads,
 * `<prototype>:internal` internal ones. `prototypes`: the set of prototypes
 * with comments. `comments`, per prototype: one field per comment.
 * `controls`, per prototype: what Studio marked on its controls
 * (core/controls.ts): field `dial:<id>` is `client` or `internal`, overruling
 * the code either way; field `variant:<name>` is `client`, and internal is
 * its absence. One field per control, so two people marking at once never
 * undo each other. `builds`: every build a share started for the project,
 * field `<build>` to `{ n, live }`: `n` is the order it was started in, from
 * field `next` (HINCRBY), and `live` whether the project ever pointed at it
 * (startBuild and setBuild in service.ts); a share through the Mac door adds
 * who started it, the build live then, and, once its files are checked, its
 * commit and when. Beside them, `after:<build>` (`after:none` before any
 * build) to the build that claimed the swap from it, written with HSETNX, so
 * of two shares from the same live build one goes live (M17, shares.ts).
 */
type ProjectName = 'audiences' | 'counters' | 'prototypes' | 'builds';
type PrototypeName = 'comments' | 'controls';

const PROJECT_NAMES: readonly string[] = [
  'audiences',
  'counters',
  'prototypes',
  'builds',
  'comments',
  'controls',
];
const PER_PROTOTYPE: readonly string[] = ['comments', 'controls'];

function part<T extends string | number>(ok: (v: unknown) => v is T, v: unknown, what: string): T {
  // A bad part is a bug in the caller, never input to answer: fail closed before any store call.
  if (!ok(v)) throw new Error(`Not a store key: ${what} is ${JSON.stringify(v)}.`);
  return v;
}

const clientPrefix = (client: unknown) => `${PREFIX}c:${part(isClientSlug, client, 'client')}:`;
const projectPrefix = (scope: Scope) =>
  `${clientPrefix(scope.client)}p:${part(isProjectSlug, scope.project, 'project')}:`;

/**
 * Every store key, and the only place one is built. `'studio'` names the
 * studio's own records; a Scope names its client's, and its project's for a
 * project name. Every part is checked (a client slug, a project slug, a
 * kebab-case prototype), so no value can reach into another client's keys:
 * no part can hold the `:` that joins them.
 */
export function keyOf(scope: 'studio', name: StudioName | DirectoryName): string;
export function keyOf(scope: 'studio', name: 'hits', minute: number): string;
export function keyOf(scope: 'studio' | Scope, name: ClientName): string;
export function keyOf(scope: Scope, name: ClientOnlyName | ProjectName): string;
export function keyOf(scope: Scope, name: PrototypeName, prototype: string): string;
export function keyOf(scope: 'studio' | Scope, name: string, prototype?: string | number): string {
  if (scope === 'studio' && name === 'hits')
    return `${PREFIX}studio:hits:${part(isCount, prototype, 'minute')}`;
  if (scope === 'studio') return DIRECTORY.includes(name) ? `${PREFIX}${name}` : `${PREFIX}studio:${name}`;
  if (!PROJECT_NAMES.includes(name)) return `${clientPrefix(scope.client)}${name}`;
  const project = `${projectPrefix(scope)}${name}`;
  return PER_PROTOTYPE.includes(name) ? `${project}:${part(isKebab, prototype, 'prototype')}` : project;
}

/**
 * What every key of a client starts with, or of one of its projects when the
 * scope names one: what `delPrefix` takes to sweep that scope clean, whatever
 * index names its keys or not. Built by the parts keyOf builds keys from, and
 * ending in the `:` no part can hold, so `acme` never reaches `acme-two` and
 * no client reaches the studio's keys. Never the local store's client: its
 * records are this machine's own, and nothing archives or reuses it.
 */
export function sweepPrefix(scope: Scope): string {
  if (scope.client === LOCAL_CLIENT) throw new Error('Not a scope to sweep: the local store’s records stay.');
  return scope.project === undefined ? clientPrefix(scope.client) : projectPrefix(scope);
}

export type Snapshot = { hashes: Record<string, Record<string, string>>; sets: Record<string, string[]> };

export function memoryKV(initial: Snapshot = { hashes: {}, sets: {} }, onChange?: (s: Snapshot) => void): KV {
  const hashes = new Map(Object.entries(initial.hashes).map(([k, v]) => [k, new Map(Object.entries(v))]));
  const sets = new Map(Object.entries(initial.sets).map(([k, v]) => [k, new Set(v)]));
  const changed = () =>
    onChange?.({
      hashes: Object.fromEntries([...hashes].map(([k, v]) => [k, Object.fromEntries(v)])),
      sets: Object.fromEntries([...sets].map(([k, v]) => [k, [...v]])),
    });
  const hash = (key: string) => hashes.get(key) ?? hashes.set(key, new Map()).get(key)!;
  return {
    hget: async (key, field) => hashes.get(key)?.get(field) ?? null,
    hset: async (key, field, value) => {
      hash(key).set(field, value);
      changed();
    },
    hdel: async (key, field) => {
      if (!hashes.get(key)?.delete(field)) return 0;
      changed();
      return 1;
    },
    hsetnx: async (key, field, value) => {
      if (hashes.get(key)?.has(field)) return false;
      hash(key).set(field, value);
      changed();
      return true;
    },
    hgetall: async (key) => Object.fromEntries(hashes.get(key) ?? []),
    hincrby: async (key, field, by) => {
      const n = Number(hash(key).get(field) ?? 0) + by;
      hash(key).set(field, String(n));
      changed();
      return n;
    },
    sadd: async (key, member) => {
      (sets.get(key) ?? sets.set(key, new Set()).get(key)!).add(member);
      changed();
    },
    smembers: async (key) => [...(sets.get(key) ?? [])],
    del: async (key) => {
      const had = hashes.delete(key);
      if (sets.delete(key) || had) changed();
    },
    delPrefix: async (prefix) => {
      const gone = [...hashes.keys(), ...sets.keys()].filter((k) => k.startsWith(prefix));
      for (const key of gone) {
        hashes.delete(key);
        sets.delete(key);
      }
      if (gone.length) changed();
    },
  };
}
