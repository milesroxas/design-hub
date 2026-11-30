/// <reference types="node" />
// A real Postgres in this process (PGlite, Postgres compiled to WebAssembly),
// for the tests that run the Postgres adapter's own SQL with no server to
// install: the conformance suite, the gate's and the service's. Each store
// it hands out is a table of its own, so no test sees another's rows.
import { after } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { KV, Snapshot } from '../../core/review/store.ts';
import { createTable, postgresKV, type Query } from './postgres.ts';

let db: Promise<PGlite> | undefined;
let tables = 0;

// Closed when the file's tests end, or it holds the process open for seconds after. Registered as
// the module loads, so on the file's root, never on whichever test happened to open it first.
after(async () => (await db)?.close());

/** The process's one embedded Postgres, as a Query. */
export async function pgliteQuery(): Promise<Query> {
  db ??= PGlite.create();
  const pg = await db;
  return async (text, params) => {
    const result = await pg.query<Record<string, string>>(text, params);
    return { rows: result.rows, count: result.affectedRows ?? 0 };
  };
}

/** A new, empty table in the embedded Postgres, made, and its name. */
async function freshTable(query: Query): Promise<string> {
  const table = `kv_test_${++tables}`;
  await createTable(query, table);
  return table;
}

/**
 * Every key, hash or set, as the memory store's Snapshot; a key with members
 * is a set when `sets` names it. As in the memory store, a hash written to
 * and emptied by hdel is still listed, empty, until del or delPrefix.
 */
async function snapshotOf(
  query: Query,
  table: string,
  sets: Set<string>,
  hashes: Set<string>,
): Promise<Snapshot> {
  const { rows } = await query(`SELECT key, field, value FROM ${table} ORDER BY key, field`, []);
  const out: Snapshot = { hashes: Object.fromEntries([...hashes].map((k) => [k, {}])), sets: {} };
  for (const { key, field, value } of rows) {
    if (sets.has(key)) out.sets[key] = [...(out.sets[key] ?? []), field];
    else out.hashes[key] = { ...out.hashes[key], [field]: value };
  }
  return out;
}

const WRITES = ['hset', 'hdel', 'hsetnx', 'hincrby', 'sadd', 'del', 'delPrefix'];
const OPS = Object.keys(postgresKV(async () => ({ rows: [], count: 0 }))) as (keyof KV)[];
type Op = (...args: string[]) => Promise<unknown>;

/**
 * A store made at once and ready on its first call, so a test builds it
 * where it built a memory store. `after` runs after every op, with its name
 * and arguments, before the op answers.
 */
export function deferredKV(ready: Promise<KV>, after?: (op: keyof KV, args: string[]) => Promise<void>): KV {
  const kv = {} as Record<keyof KV, Op>;
  for (const op of OPS)
    kv[op] = async (...args) => {
      const out = await ((await ready)[op] as Op)(...args);
      await after?.(op, args);
      return out;
    };
  return kv as unknown as KV;
}

/**
 * The memory store's shape on the embedded Postgres: a store on a new table
 * of its own, holding `initial`, that calls `onChange` with every key after
 * each write, as memoryKV does.
 */
export function pgliteKV(initial?: Snapshot, onChange?: (s: Snapshot) => void): KV {
  const sets = new Set(Object.keys(initial?.sets ?? {}));
  const hashes = new Set(Object.keys(initial?.hashes ?? {}));
  const made = (async () => {
    const query = await pgliteQuery();
    const table = await freshTable(query);
    const kv = postgresKV(query, table);
    for (const [key, fields] of Object.entries(initial?.hashes ?? {}))
      for (const [field, value] of Object.entries(fields)) await kv.hset(key, field, value);
    for (const [key, members] of Object.entries(initial?.sets ?? {}))
      for (const member of members) await kv.sadd(key, member);
    return { query, table, kv };
  })();
  return deferredKV(
    made.then((m) => m.kv),
    async (op, args) => {
      if (op === 'sadd') sets.add(args[0]);
      if (op === 'hset' || op === 'hsetnx' || op === 'hincrby') hashes.add(args[0]);
      if (op === 'del') hashes.delete(args[0]);
      if (op === 'delPrefix') for (const k of hashes) if (k.startsWith(args[0])) hashes.delete(k);
      if (!onChange || !WRITES.includes(op)) return;
      const { query, table } = await made;
      onChange(await snapshotOf(query, table, sets, hashes));
    },
  );
}
