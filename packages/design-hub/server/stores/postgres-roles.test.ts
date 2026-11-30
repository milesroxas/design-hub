// The store's table on a database with Supabase's default grants, where every
// table made in `public` is granted to `anon` and served over its Data API to
// anyone with the project's anon key. The table is closed to every role but
// its owner, the role the adapter connects as. A separate embedded Postgres,
// since this test switches roles on its one connection.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createTable, postgresKV, type Query, TABLE } from './postgres.ts';

const db = await PGlite.create();
after(() => db.close());

/** A Query as one role: the store's owner, or Supabase's `anon`. */
const as =
  (role: string): Query =>
  async (text, params) => {
    await db.exec(`SET ROLE ${role}`);
    const result = await db.query<Record<string, string>>(text, params);
    return { rows: result.rows, count: result.affectedRows ?? 0 };
  };

test('with Supabase’s default grants, anon reads nothing of the store and writes nothing; its owner does both', async () => {
  await db.exec(`
    CREATE ROLE studio_owner; CREATE ROLE anon;
    GRANT USAGE, CREATE ON SCHEMA public TO studio_owner; GRANT USAGE ON SCHEMA public TO anon;
    ALTER DEFAULT PRIVILEGES FOR ROLE studio_owner IN SCHEMA public GRANT ALL ON TABLES TO anon;`);
  const owner = as('studio_owner');
  const anon = as('anon');
  await createTable(owner);
  const kv = postgresKV(owner);
  await kv.hset('hub4:studio:people', 'owner1', '{"kind":"studio"}');
  await kv.hset('hub4:c:acme:p:rebrand:comments:home', 'c1', '{"body":"a client comment"}');
  assert.equal((await anon(`SELECT key FROM ${TABLE}`, [])).rows.length, 0);
  await assert.rejects(
    anon(`INSERT INTO ${TABLE} (key, field, value) VALUES ('hub4:studio:links', 'forged', '{}')`, []),
    /row-level security/,
  );
  // The owner still reads and writes, claims included.
  assert.equal(await kv.hget('hub4:studio:people', 'owner1'), '{"kind":"studio"}');
  assert.equal(await kv.hsetnx('hub4:studio:mark', 'id', 'x'), true);
  assert.equal(await kv.hincrby('hub4:claims', 'n', 1), 1);
  assert.equal(await kv.hget('hub4:studio:links', 'forged'), null);
  // Made again on a table that is already there, as studio deploy does: still closed, rows kept.
  await createTable(owner);
  assert.equal((await anon(`SELECT key FROM ${TABLE}`, [])).rows.length, 0);
  assert.equal(await kv.hget('hub4:studio:people', 'owner1'), '{"kind":"studio"}');
});
