/// <reference types="node" />
// The review store a studio site's tests run on, picked once per test file:
// the fake Upstash (by default) or the embedded Postgres, each reached the
// way the site reaches it, from the env, through chooseStore. A suite is
// written once against this and run on each: vercel/gate.postgres.test.ts
// picks Postgres, then loads the gate suite.
import { fakeUpstash } from './fake-upstash.ts';
import { postgresThrough } from './index.ts';
import { pgliteQuery } from './pglite.ts';
import { createTable, type Query, STATEMENTS, TABLE } from './postgres.ts';

export type TestStore = {
  name: 'upstash' | 'postgres';
  /** The env names that point a site at this store. */
  env: Record<string, string>;
  /** The names of another store of the same kind: another site, the same rows. */
  other: Record<string, string>;
  /** A store of the other kind, which beside this one names two databases. */
  rival: Record<string, string>;
  /** Before each test: an empty store, answering. */
  start(): Promise<void>;
  /** After each test. */
  stop(): void;
  /** Every store call fails until `up`. */
  down(): void;
  up(): void;
  /** From now on, every store call by its Redis name and key (`HGET hub4:…`), in order. */
  watch(): string[];
};

/** The fake Upstash behind the global fetch, as the site's adapter calls it. */
function upstash(): TestStore {
  const real = globalThis.fetch;
  let failing = false;
  let seen: string[] | null = null;
  let store = fakeUpstash();
  return {
    name: 'upstash',
    env: { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 't' },
    other: { KV_REST_API_URL: 'https://kv-other.test', KV_REST_API_TOKEN: 't' },
    rival: { DATABASE_URL: 'postgres://studio:pw@db.test/hub' },
    async start() {
      store = fakeUpstash();
      failing = false;
      seen = null;
      globalThis.fetch = ((url: string, init?: RequestInit) => {
        if (failing) return Promise.resolve(new Response('{"error":"down"}', { status: 500 }));
        const [cmd, key] = JSON.parse(String(init?.body)) as string[];
        seen?.push(`${cmd} ${key}`);
        return store(url, init);
      }) as typeof fetch;
    },
    stop() {
      globalThis.fetch = real;
    },
    down() {
      failing = true;
    },
    up() {
      failing = false;
    },
    watch() {
      seen = [];
      return seen;
    },
  };
}

/** Which op a statement is, by the adapter's own SQL. */
const OPS = Object.entries(STATEMENTS).map(([op, text]) => [text.replace('$t', TABLE), op.toUpperCase()]);

/** The embedded Postgres behind every connection string, as the site's adapter queries it. */
function postgres(): TestStore {
  let failing = false;
  let seen: string[] | null = null;
  let query: Query | undefined;
  return {
    name: 'postgres',
    env: { DATABASE_URL: 'postgres://studio:pw@db.test/hub?sslmode=require' },
    other: { DATABASE_URL: 'postgres://studio:pw@db-other.test/hub?sslmode=require' },
    rival: { KV_REST_API_URL: 'https://kv.test' },
    async start() {
      query ??= await pgliteQuery();
      const db = query;
      failing = false;
      seen = null;
      await createTable(db);
      await db(`TRUNCATE ${TABLE}`, []);
      postgresThrough(() => async (text, params) => {
        if (failing) throw new Error('the store is down');
        const op = OPS.find(([sql]) => sql === text)?.[1];
        if (op) seen?.push(`${op} ${params[0]}`);
        return db(text, params);
      });
    },
    stop() {},
    down() {
      failing = true;
    },
    up() {
      failing = false;
    },
    watch() {
      seen = [];
      return seen;
    },
  };
}

let picked: 'upstash' | 'postgres' = 'upstash';

/** For a test file that runs a suite on Postgres: call before the suite loads. */
export function onPostgres(): void {
  picked = 'postgres';
}

/** The store the suites of this test file run on. */
export const testStore = (): TestStore => (picked === 'postgres' ? postgres() : upstash());
