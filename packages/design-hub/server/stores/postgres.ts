/// <reference types="node" />
// The review store on Postgres: any Postgres by its connection string (Neon,
// Supabase, a server of your own), in one table `(key, field, value)`, the
// `KV` port's Redis shape kept as it is (core/review/store.ts). A hash is
// its key's rows; a set is its key's rows with each member a field and an
// empty value. No key is ever both (the service never mixes them).
//
// Every op is one statement, so each that is atomic on Upstash is atomic
// here with no transaction and no lock held between statements: `hdel` is a
// DELETE that answers its row count, `hsetnx` an INSERT … ON CONFLICT DO
// NOTHING that answers whether it inserted, `hincrby` an INSERT … ON
// CONFLICT DO UPDATE that adds to the stored value and answers the sum. A
// statement holds no session state and no named prepared statement, so it
// runs through a transaction-mode pooler (Neon's and Supabase's pooled URLs).
//
// The adapter runs its SQL through a Query, so the conformance suite runs
// the same statements on an embedded Postgres (server/stores/pglite.ts) and,
// with DESIGN_HUB_TEST_POSTGRES, on a real server through the driver.
import postgres from 'postgres';
import type { KV } from '../../core/review/store.ts';

/** One statement with its parameters: the rows it returned and how many it changed. */
export type Query = (
  text: string,
  params: string[],
) => Promise<{ rows: Record<string, string>[]; count: number }>;

/** The table a studio's store is, unless a test names its own. */
export const TABLE = 'design_hub_kv';
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

function tableName(table: string): string {
  if (!IDENT.test(table)) throw new Error(`Not a table name: ${JSON.stringify(table)}.`);
  return table;
}

/** The statements, by op: the adapter's whole SQL, in one place. `$t` is the table. */
export const STATEMENTS = {
  hget: 'SELECT value FROM $t WHERE key = $1 AND field = $2',
  hset: 'INSERT INTO $t (key, field, value) VALUES ($1, $2, $3) ON CONFLICT (key, field) DO UPDATE SET value = EXCLUDED.value',
  hdel: 'DELETE FROM $t WHERE key = $1 AND field = $2',
  hsetnx:
    'INSERT INTO $t (key, field, value) VALUES ($1, $2, $3) ON CONFLICT (key, field) DO NOTHING RETURNING 1 AS won',
  hgetall: 'SELECT field, value FROM $t WHERE key = $1',
  // The row is locked by the conflict and the add made on its value as it is then, so two at once both add.
  hincrby:
    'INSERT INTO $t AS t (key, field, value) VALUES ($1, $2, ($3::bigint)::text) ON CONFLICT (key, field) DO UPDATE SET value = (t.value::bigint + $3::bigint)::text RETURNING value',
  sadd: "INSERT INTO $t (key, field, value) VALUES ($1, $2, '') ON CONFLICT (key, field) DO NOTHING",
  smembers: 'SELECT field FROM $t WHERE key = $1',
  del: 'DELETE FROM $t WHERE key = $1',
  delPrefix: "DELETE FROM $t WHERE key LIKE $1 ESCAPE '\\'",
} as const;

/** The prefix as a LIKE pattern that matches only keys starting with its own text: `\`, `%` and `_` stand for themselves. */
export const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Makes the table when it is not there, and closes it to every role but its
 * owner: row level security on, with no policy. The owner, the role the
 * adapter connects as, is not subject to it; any other role reads and writes
 * nothing, whatever it was granted. That matters on Supabase, whose default
 * grants give every new table in `public` to `anon` and serve it over the
 * project's Data API to anyone with its anon key. Both steps hold for a table
 * already there, so `studio deploy` closes one made before. Run by `studio
 * create` and `studio deploy`, the setup path, never by a visitor's request:
 * the gate and the functions only read and write rows.
 */
export async function createTable(query: Query, table = TABLE): Promise<void> {
  const t = tableName(table);
  await query(
    `CREATE TABLE IF NOT EXISTS ${t} (key text NOT NULL, field text NOT NULL, value text NOT NULL, PRIMARY KEY (key, field))`,
    [],
  );
  await query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`, []);
}

export function postgresKV(query: Query, table = TABLE): KV {
  const t = tableName(table);
  const run = (op: keyof typeof STATEMENTS, params: string[]) =>
    query(STATEMENTS[op].replace('$t', t), params);
  return {
    hget: async (key, field) => (await run('hget', [key, field])).rows[0]?.value ?? null,
    hset: async (key, field, value) => {
      await run('hset', [key, field, value]);
    },
    hdel: async (key, field) => (await run('hdel', [key, field])).count,
    hsetnx: async (key, field, value) => (await run('hsetnx', [key, field, value])).rows.length === 1,
    hgetall: async (key) =>
      Object.fromEntries((await run('hgetall', [key])).rows.map((r) => [r.field, r.value])),
    hincrby: async (key, field, by) => Number((await run('hincrby', [key, field, String(by)])).rows[0].value),
    sadd: async (key, member) => {
      await run('sadd', [key, member]);
    },
    smembers: async (key) => (await run('smembers', [key])).rows.map((r) => r.field),
    del: async (key) => {
      await run('del', [key]);
    },
    delPrefix: async (prefix) => {
      await run('delPrefix', [likePrefix(prefix)]);
    },
  };
}

/** A connection string's parts: postgres:// or postgresql://, else null. */
function parse(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return /^postgres(ql)?:$/.test(parsed.protocol) && parsed.hostname ? parsed : null;
  } catch {
    return null;
  }
}

export const isPostgresUrl = (url: string | undefined): url is string => !!url && parse(url) !== null;

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Which database a connection string names, with no credential in it:
 * `postgres://<host>:<port>/<database>`. The gate signs it into every token
 * (server/session.ts), as it does Upstash's URL, so two studios with one
 * GATE_SECRET never take each other's cookies.
 */
export function postgresSite(url: string): string {
  const u = parse(url);
  if (!u) return '';
  const database = decodeURIComponent(u.pathname.slice(1)) || decodeURIComponent(u.username);
  return `postgres://${u.hostname.toLowerCase()}:${u.port || '5432'}/${database}`;
}

/**
 * TLS for a connection: always for a host other than this machine, whatever
 * the string says, verified against the system's authorities when its
 * `sslmode` is verify-full or verify-ca, and otherwise encrypted unverified,
 * as libpq does for `sslmode=require` (what Neon's and Supabase's strings
 * say). This machine's own server is plain unless the string asks for TLS.
 */
export function tlsFor(url: string): false | 'require' | 'verify-full' {
  const u = parse(url);
  const mode = u?.searchParams.get('sslmode') ?? '';
  if (mode === 'verify-full' || mode === 'verify-ca') return 'verify-full';
  if (u && LOCAL.has(u.hostname)) return mode === 'require' ? 'require' : false;
  return 'require';
}

/** At most this many connections per instance, reused across requests. */
const POOL = 3;

/**
 * A Query on the driver (postgres.js) for one connection string. The string's
 * query parameters are dropped (the driver would send `channel_binding` and
 * the like to the server as settings) and TLS set by tlsFor. Unnamed
 * statements only (`prepare: false`), so a transaction-mode pooler can run
 * each on any server connection; no type lookup on connect; no notices
 * printed, since a command's stdout is its one JSON object.
 */
export function driverQuery(url: string): Query & { end(): Promise<void> } {
  const u = parse(url);
  if (!u) throw new Error('Not a Postgres connection string.');
  const sql = postgres(
    `${u.protocol}//${u.username}${u.password ? `:${u.password}` : ''}@${u.host}${u.pathname}`,
    {
      ssl: tlsFor(url),
      max: POOL,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
      fetch_types: false,
      onnotice: () => {},
    },
  );
  const query: Query = async (text, params) => {
    const result = await sql.unsafe(text, params);
    return { rows: [...result] as Record<string, string>[], count: result.count ?? 0 };
  };
  return Object.assign(query, { end: () => sql.end() });
}
