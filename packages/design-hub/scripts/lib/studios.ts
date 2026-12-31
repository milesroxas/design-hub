/// <reference types="node" />
// Where a studio is, on this machine and on its accounts. A studio folder
// holds `studio.json` (its slug, apex, hosting team and project, DNS mode;
// no secrets) and a gitignored `.env` with its secrets. This machine keeps a
// list of its studios in `~/.design-hub/studios.json`, slug to folder, so a
// command finds a studio's credentials by its slug. A command acts on the
// studio its `--studio` names, or the studio folder it runs in; never on the
// only one listed, and never on one whose folder names another slug.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SLUG } from '../../core/feature.ts';
import { hostName, RESERVED_CLIENTS } from '../../core/prototype.ts';
import { isGithub } from '../../core/review/model.ts';
import type { StoreKind } from '../../server/stores/index.ts';
import { CliError } from './cli.ts';

/** Who serves DNS for the apex, and so how a client's host gets its record. */
export const DNS_PROVIDERS = ['vercel', 'cloudflare', 'manual'] as const;
export type DnsProvider = (typeof DNS_PROVIDERS)[number];
export type DnsMode = 'wildcard' | 'per-host' | 'manual';

/** Vercel DNS takes one wildcard for every client; Cloudflare gets a record per host by its API; anything else, a record a person adds. */
export const MODE_OF: Record<DnsProvider, DnsMode> = {
  vercel: 'wildcard',
  cloudflare: 'per-host',
  manual: 'manual',
};

export type StudioConfig = {
  /**
   * A random id `studio create` makes once and never changes: the review
   * store is marked with it (server/mark.ts), so no command acts on a
   * database that is another studio's. A slug can repeat across teams and
   * machines; this cannot. Absent only in a folder made before it existed,
   * which `studio create` run again gives one.
   */
  id?: string;
  slug: string;
  apex: string;
  /** The studio's name, shown beside its people's names. */
  name: string;
  vercel: { team: string; project: string };
  dns: { provider: DnsProvider; mode: DnsMode; zone: string | null };
  /** The first Studio person, who gets the first link, on the studio's own host. */
  owner: string | null;
  /** The database's kind, chosen at `studio create` (`--kv`), and the host the adapter is picked by (host.ts, hostFor). */
  providers: { kv: StoreKind; files: 'vercel-blob'; host: string };
  /**
   * The studio's GitHub home (M5, answer 4): the org or account new repos go
   * to, set by `design-hub github home`, which also records it in the
   * studio's store. Changing it moves no repo. Absent until it is set.
   */
  github?: string;
};

export const STUDIO_FILE = 'studio.json';
/** The kinds of database a studio can have. */
export const KV_PROVIDERS = ['upstash', 'postgres'] as const satisfies readonly StoreKind[];

/**
 * The names a studio's database comes in as, by kind, in its `.env` and the
 * site's env. Studios share none of them. Upstash needs both; Postgres
 * either, since Neon's integration sets both and Supabase's POSTGRES_URL only.
 */
export const STORE_NAMES: Record<StoreKind, readonly string[]> = {
  upstash: ['KV_REST_API_URL', 'KV_REST_API_TOKEN'],
  postgres: ['DATABASE_URL', 'POSTGRES_URL'],
};

/** Whether the names `has` says are there make a database of this kind. */
export const hasStore = (kind: StoreKind, has: (name: string) => boolean): boolean =>
  kind === 'upstash' ? STORE_NAMES.upstash.every(has) : STORE_NAMES.postgres.some(has);
export const BLOB_NAME = 'BLOB_READ_WRITE_TOKEN';
export const CLOUDFLARE_NAME = 'CLOUDFLARE_API_TOKEN';

/** A Vercel team or project name as the CLI takes it: lower-case letters, digits, `-`, `_` and `.`. */
const isVercelName = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(v);
/** An apex domain: a host name with at least one dot, as given. */
const isApex = (v: unknown): v is string => typeof v === 'string' && hostName(v) === v;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** A studio's id: 16 random bytes, hex. */
export const STUDIO_ID = /^[a-f0-9]{32}$/;

/** The problems with a studio.json, by path; none for a well-formed one. */
export function studioProblems(c: Partial<StudioConfig> | null): string[] {
  if (!c || typeof c !== 'object') return ['studio.json: an object'];
  const problems: string[] = [];
  if (c.id !== undefined && !STUDIO_ID.test(String(c.id))) problems.push('id: 32 hex characters');
  if (!SLUG.test(String(c.slug))) problems.push('slug: kebab-case');
  if (!isApex(c.apex)) problems.push('apex: a domain such as example.com, lower case');
  if (!isText(c.name)) problems.push('name: the studio’s name');
  if (!isVercelName(c.vercel?.team)) problems.push('vercel.team: the Vercel team slug');
  if (!isVercelName(c.vercel?.project)) problems.push('vercel.project: the Vercel project name');
  if (!KV_PROVIDERS.includes(c.providers?.kv as StoreKind))
    problems.push(`providers.kv: one of ${KV_PROVIDERS.join(', ')}`);
  if (c.github !== undefined && !isGithub(c.github)) problems.push('github: a GitHub org or account name');
  return [...problems, ...dnsProblems(c.dns)];
}

/** The problems with a studio.json's `dns`. */
function dnsProblems(dns: Partial<StudioConfig['dns']> | undefined): string[] {
  const provider = dns?.provider;
  const problems: string[] = [];
  if (!DNS_PROVIDERS.includes(provider as DnsProvider))
    problems.push(`dns.provider: one of ${DNS_PROVIDERS.join(', ')}`);
  else if (dns?.mode !== MODE_OF[provider as DnsProvider])
    problems.push(`dns.mode: ${MODE_OF[provider as DnsProvider]} for ${provider}`);
  if (dns?.zone != null && !/^[a-f0-9]{32}$/.test(dns.zone)) problems.push('dns.zone: a Cloudflare zone id');
  return problems;
}

/** The folder is a studio's: it holds a studio.json. A studio folder is never a project. */
export const isStudioFolder = (dir: string): boolean => existsSync(join(dir, STUDIO_FILE));

export function readStudio(dir: string): StudioConfig {
  const file = join(dir, STUDIO_FILE);
  if (!existsSync(file))
    throw new CliError(`${dir} is not a studio folder: it has no ${STUDIO_FILE}.`, {
      fix: 'design-hub studio create --dir <path> makes one.',
    });
  let parsed: Partial<StudioConfig> | null;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StudioConfig>;
  } catch {
    parsed = null;
  }
  const problems = studioProblems(parsed);
  if (problems.length) throw new CliError(`${file} is not a studio's settings.`, { problems });
  return parsed as StudioConfig;
}

export const writeStudio = (dir: string, config: StudioConfig) =>
  writeFileSync(join(dir, STUDIO_FILE), `${JSON.stringify(config, null, 2)}\n`);

/** This machine's design-hub folder: `$DESIGN_HUB_HOME`, else `~/.design-hub`. */
export const homeDir = (env: Record<string, string | undefined> = process.env) =>
  env.DESIGN_HUB_HOME ? resolve(env.DESIGN_HUB_HOME) : join(homedir(), '.design-hub');

/**
 * A studio this Mac joined (M16), under the studio's id: the address `join`
 * was given, the one place its token is ever sent, and its owner's name when
 * the studio gave one, for "ask <owner>" (M14).
 */
export type Joined = { address: string; owner: string | null };
/** A join started at an address and not collected yet: the id the studio there answered, and when its code ends. */
export type Pending = { id: string; expiresAt: string };
type List = {
  studios: Record<string, { dir: string }>;
  joined?: Record<string, Joined>;
  pending?: Record<string, Pending>;
};
const listFile = (home: string) => join(home, 'studios.json');

function readList(home: string): List {
  const file = listFile(home);
  if (!existsSync(file)) return { studios: {} };
  try {
    const list = JSON.parse(readFileSync(file, 'utf8')) as List;
    return list && typeof list.studios === 'object' && list.studios ? list : { studios: {} };
  } catch {
    throw new CliError(`${file} is not valid JSON.`, {
      fix: 'Fix it, or delete it and run design-hub studio link.',
    });
  }
}

const real = (dir: string) => {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
};

/** Lists a studio's folder under its slug. A slug already listed at another folder is refused. */
export function addToList(home: string, slug: string, dir: string): 'added' | 'kept' {
  const list = readList(home);
  const at = real(dir);
  // Own entries only: a slug such as `constructor` must not read Object.prototype's.
  const listed = Object.hasOwn(list.studios, slug) ? list.studios[slug] : undefined;
  if (listed && real(listed.dir) === at) return 'kept';
  if (listed && existsSync(join(listed.dir, STUDIO_FILE)))
    throw new CliError(`Studio ${slug} is already listed on this machine at ${listed.dir}.`, {
      fix: 'Use that folder, or give this studio another slug.',
    });
  list.studios[slug] = { dir: at };
  mkdirSync(home, { recursive: true });
  writeFileSync(listFile(home), `${JSON.stringify(list, null, 2)}\n`);
  return 'added';
}

/** The studios this Mac joined, by id; an entry that is not well formed is left out. */
function joinedList(list: List): Record<string, Joined> {
  const all = list.joined && typeof list.joined === 'object' ? list.joined : {};
  return Object.fromEntries(
    Object.entries(all).filter(
      ([id, j]) => STUDIO_ID.test(id) && typeof j?.address === 'string' && hostName(j.address) === j.address,
    ),
  );
}

/** The studio this Mac joined with that id, or null. */
export function joinedOf(home: string, id: string): Joined | null {
  const joined = joinedList(readList(home));
  return Object.hasOwn(joined, id) ? joined[id] : null;
}

/** The id of the studio this Mac joined at `address`, or null; the newest when a studio was made again there. */
export function joinedAt(home: string, address: string): string | null {
  const ids = Object.entries(joinedList(readList(home)))
    .filter(([, j]) => j.address === address)
    .map(([id]) => id);
  return ids.at(-1) ?? null;
}

const writeList = (home: string, list: List) => {
  mkdirSync(home, { recursive: true });
  writeFileSync(listFile(home), `${JSON.stringify(list, null, 2)}\n`);
};

/**
 * Stops when this Mac joined the studio `id` at an address other than
 * `address` (M16): its token goes only where it was first collected, so a
 * site that answers another studio's id never re-points it. A studio that
 * really moved is joined again by hand, its old entry removed first.
 */
export function refuseElsewhere(home: string, id: string, address: string): void {
  const joined = joinedList(readList(home));
  const kept = Object.hasOwn(joined, id) ? joined[id] : null;
  if (kept && kept.address !== address)
    throw new CliError(`This Mac joined that studio at ${kept.address}, not ${address}.`, {
      fix: `Use design-hub join --studio ${kept.address}. If the studio really moved, check the new address with its owner, remove the studio's entry under joined in ${listFile(home)}, then run join at the new address.`,
    });
}

/**
 * Records that this Mac joined the studio `id` at `address`, once its token
 * is collected, beside the studio folders listed here, which keep working.
 * Another id at the same address (a studio made again there) is added and
 * the old entry left alone; an id joined at another address is refused.
 */
export function recordJoined(home: string, id: string, entry: Joined): void {
  refuseElsewhere(home, id, entry.address);
  const list = readList(home);
  list.joined = { ...joinedList(list), [id]: entry };
  writeList(home, list);
}

/** The pending joins, by address; an entry that is not well formed is left out. */
function pendingList(list: List): Record<string, Pending> {
  const all = list.pending && typeof list.pending === 'object' ? list.pending : {};
  return Object.fromEntries(
    Object.entries(all).filter(
      ([address, p]) =>
        hostName(address) === address && STUDIO_ID.test(p?.id) && typeof p?.expiresAt === 'string',
    ),
  );
}

/** The join started at `address` and not collected yet, or null. */
export function pendingAt(home: string, address: string): Pending | null {
  const pending = pendingList(readList(home));
  return Object.hasOwn(pending, address) ? pending[address] : null;
}

/** Notes a join started at `address`, or, with null, that it ended. The one before at that address is replaced. */
export function recordPending(home: string, address: string, entry: Pending | null): void {
  const list = readList(home);
  const rest = Object.entries(pendingList(list)).filter(([at]) => at !== address);
  const pending = Object.fromEntries(entry ? [...rest, [address, entry]] : rest);
  if (Object.keys(pending).length > 0) list.pending = pending;
  else delete list.pending;
  writeList(home, list);
}

export type Studio = { dir: string; config: StudioConfig };

/** The slug of the listed studio whose own host is `host`, or the host as given, which no studio is listed under. */
function slugAt(studios: Record<string, { dir: string }>, host: string): string {
  const at = Object.entries(studios).find(([, { dir }]) => {
    try {
      return studioHost(readStudio(dir).apex) === host;
    } catch {
      return false;
    }
  });
  return at ? at[0] : host;
}

/**
 * The studio a command acts on: the one `--studio` names, else the studio
 * folder the command runs in, which must be listed under its own slug. Its
 * folder's studio.json must name the same slug, so a moved or copied folder
 * never stands in for another studio. It may be named by its own host too
 * (`studio.<apex>`), which is all a request from the studio page holds.
 */
export function findStudio(home: string, named: string | undefined, cwd: string): Studio {
  const list = readList(home);
  const known = Object.keys(list.studios).sort();
  let slug = named?.includes('.') ? slugAt(list.studios, named) : named;
  if (!slug) {
    if (!existsSync(join(cwd, STUDIO_FILE)))
      throw new CliError('Name the studio: --studio <slug>, or run this in its folder.', { studios: known });
    slug = readStudio(cwd).slug;
    const here = Object.hasOwn(list.studios, slug) ? list.studios[slug].dir : null;
    if (here === null || real(here) !== real(cwd))
      throw new CliError(`This folder's studio, ${slug}, is not listed on this machine.`, {
        fix: 'design-hub studio link --dir . lists it.',
      });
  }
  const listed = Object.hasOwn(list.studios, slug) ? list.studios[slug] : undefined;
  if (!listed)
    throw new CliError(`No studio ${slug} on this machine.`, {
      studios: known,
      fix: 'design-hub studio link --dir <its folder> lists one.',
    });
  const config = readStudio(listed.dir);
  if (config.slug !== slug)
    throw new CliError(`The folder listed for ${slug} holds studio ${config.slug}.`, {
      dir: listed.dir,
      fix: 'design-hub studio link --dir <the right folder>.',
    });
  return { dir: listed.dir, config };
}

/**
 * The studio folder this machine lists whose studio.json has the id `id`,
 * under its own slug, or null. A linked project's keys are found this way:
 * the slug in its link is a label, the id is the studio.
 */
export function listedById(home: string, id: string): Studio | null {
  for (const [slug, { dir }] of Object.entries(readList(home).studios)) {
    let config: StudioConfig;
    try {
      config = readStudio(dir);
    } catch {
      continue;
    }
    if (config.id === id && config.slug === slug) return { dir, config };
  }
  return null;
}

/** The studio's own host, where Studio signs in and sees every client: `studio.<apex>`. */
export const studioHost = (apex: string): string => `studio.${apex}`;

/** The first labels the studio keeps for itself, never a client's host: the names no client may have, `mail` (the default sender's domain) among them. */
const KEPT_LABELS: readonly string[] = RESERVED_CLIENTS;
/** One DNS label: lower-case letters, digits and inner hyphens. */
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The host a client is served on: `<slug>.<apex>`, or a codename
 * (`--host atlas` is `atlas.<apex>`). A client's host is exactly one label
 * under the apex, and that label is never studio, www, api or mail, which
 * the studio keeps. So the apex itself, a host not under it, and one two labels
 * down (`a.studio.<apex>`) are refused.
 */
export function clientHost(slug: string, apex: string, given: string | undefined): string {
  const raw = (given ?? slug).trim().toLowerCase();
  const host = raw.includes('.') ? raw : `${raw}.${apex}`;
  const label = host.endsWith(`.${apex}`) ? host.slice(0, -apex.length - 1) : null;
  const problems: string[] = [];
  if (hostName(host) !== host) problems.push('host: a host name, such as atlas.example.com');
  else if (host === apex) problems.push('host: not the apex itself');
  else if (label === null) problems.push(`host: under ${apex}`);
  else if (!LABEL.test(label)) problems.push(`host: one label under ${apex}, such as atlas.${apex}`);
  else if (KEPT_LABELS.includes(label))
    problems.push(`host: not ${KEPT_LABELS.join(', ')}.${apex}, which the studio keeps`);
  if (problems.length) throw new CliError(`${host} cannot be a client's host.`, { problems });
  return host;
}
