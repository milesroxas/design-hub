/// <reference types="node" />
// Which review store a studio uses, from its env: the one function the gate,
// both functions and the commands open a store by. Upstash for Redis by its
// REST URL and token (KV_REST_API_*, or the UPSTASH_REDIS_REST_* names), or
// Postgres by its connection string (DATABASE_URL, as Neon's Vercel
// integration names its pooled one, else POSTGRES_URL, as Supabase's and
// Neon's both do).
//
// A studio has one database (S1, S8), and nothing may guess which: when the
// env names both an Upstash store and a Postgres one, or DATABASE_URL and
// POSTGRES_URL name two databases, no store is opened at all. The site then
// says it is not set up and every command stops, naming the names to remove.
import type { KV } from '../../core/review/store.ts';
import { createTable, driverQuery, isPostgresUrl, postgresKV, postgresSite, type Query } from './postgres.ts';
import { storeConfig, upstashKV } from './upstash.ts';

export type StoreKind = 'upstash' | 'postgres';

/** The env names each kind of store is read from. */
const STORE_ENV: Record<StoreKind, readonly string[]> = {
  upstash: ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'],
  postgres: ['DATABASE_URL', 'POSTGRES_URL'],
};

/**
 * The store an env names: its kind, the site its tokens are signed to, how
 * to open it, and how to make what it needs before its first write (the
 * Postgres table), which only `studio create` runs.
 */
export type StoreChoice = { kind: StoreKind; site: string; open(): KV; prepare(): Promise<void> };

type Env = Record<string, string | undefined>;

/**
 * How a connection string becomes a Query: the driver, one pool per string
 * per instance, kept for the life of the instance so every request reuses
 * its connections. Tests put an embedded Postgres here (postgresThrough).
 */
type Pool = Query & { end?(): Promise<void> };
let connect: (url: string) => Pool = driverQuery;
const pools = new Map<string, Pool>();
const pool = (url: string): Query => pools.get(url) ?? pools.set(url, connect(url)).get(url)!;

/** For tests: every connection string opens `to` from here on, until another call. */
export function postgresThrough(to: (url: string) => Pool): void {
  connect = to;
  pools.clear();
}

/**
 * Closes every pool this process opened, for a command once it is done: an
 * idle connection would otherwise keep the process alive until it times out.
 */
export async function closeStores(): Promise<void> {
  const open = [...pools.values()];
  pools.clear();
  await Promise.all(open.map((p) => p.end?.()));
}

/** The Postgres connection string an env names, the names it was read from, or why it is refused. */
function postgresUrl(env: Env): { url: string } | { error: string } | null {
  const [a, b] = STORE_ENV.postgres.map((name) => (isPostgresUrl(env[name]) ? env[name] : undefined));
  if (a && b && postgresSite(a) !== postgresSite(b))
    return { error: 'DATABASE_URL and POSTGRES_URL name two different databases.' };
  const url = a ?? b;
  return url ? { url } : null;
}

/**
 * The review store the env names, null when it names none, or why none can
 * be opened: a store of each kind, or two Postgres databases. Nothing is
 * connected until `open` is called.
 */
export function chooseStore(env: Env): StoreChoice | { error: string } | null {
  const upstash = storeConfig(env);
  const pg = postgresUrl(env);
  if (pg && 'error' in pg) return pg;
  // An Upstash URL alone, with no token, still names a store: never a reason to take the Postgres one.
  if ((upstash || env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL) && pg)
    return {
      error:
        'Both an Upstash store (KV_REST_API_URL) and a Postgres one (DATABASE_URL or POSTGRES_URL) are set, and a studio has one database.',
    };
  if (upstash)
    return { kind: 'upstash', site: upstash.url, open: () => upstashKV(upstash), prepare: async () => {} };
  if (pg)
    return {
      kind: 'postgres',
      site: postgresSite(pg.url),
      open: () => postgresKV(pool(pg.url)),
      prepare: () => createTable(pool(pg.url)),
    };
  return null;
}

/** The site the env's store gives the gate to sign tokens to; empty when it names none, or two. */
export function storeSite(env: Env): string {
  const chosen = chooseStore(env);
  return chosen && 'site' in chosen ? chosen.site : '';
}
