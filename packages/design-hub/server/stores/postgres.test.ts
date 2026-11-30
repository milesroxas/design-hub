import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pgliteQuery } from './pglite.ts';
import {
  createTable,
  driverQuery,
  isPostgresUrl,
  likePrefix,
  postgresKV,
  postgresSite,
  type Query,
  STATEMENTS,
  tlsFor,
} from './postgres.ts';

test('the site a token is signed to names the host, port and database, never the user or password', () => {
  assert.equal(postgresSite('postgres://u:pw@Db.Test/hub?sslmode=require'), 'postgres://db.test:5432/hub');
  assert.equal(postgresSite('postgresql://u:pw@db.test:6543/hub'), 'postgres://db.test:6543/hub');
  // No database in the path: Postgres uses the user's name.
  assert.equal(postgresSite('postgres://alice:pw@db.test'), 'postgres://db.test:5432/alice');
  assert.equal(postgresSite('https://db.test/hub'), '');
  for (const url of ['postgres://db.test/x', 'postgresql://u@db.test/x']) assert.ok(isPostgresUrl(url));
  for (const url of [undefined, '', 'not a url', 'redis://db.test', 'postgres:///x'])
    assert.equal(isPostgresUrl(url), false, String(url));
});

test('TLS is on for every host but this machine, verified when the string asks for it', () => {
  assert.equal(tlsFor('postgres://u:p@ep-x.neon.test/db?sslmode=require'), 'require');
  assert.equal(tlsFor('postgres://u:p@db.test/db'), 'require');
  // A remote host never goes plain, whatever the string says.
  assert.equal(tlsFor('postgres://u:p@db.test/db?sslmode=disable'), 'require');
  assert.equal(tlsFor('postgres://u:p@db.test/db?sslmode=verify-full'), 'verify-full');
  assert.equal(tlsFor('postgres://u:p@db.test/db?sslmode=verify-ca'), 'verify-full');
  assert.equal(tlsFor('postgres://u@localhost/db'), false);
  assert.equal(tlsFor('postgres://u@127.0.0.1:5432/db'), false);
  assert.equal(tlsFor('postgres://u@[::1]/db'), false);
  assert.equal(tlsFor('postgres://u@localhost/db?sslmode=require'), 'require');
});

test('a prefix is plain text in LIKE: only its own backslash, percent and underscore are escaped', () => {
  assert.equal(likePrefix('hub4:c:acme:'), 'hub4:c:acme:%');
  assert.equal(likePrefix('a%b_c\\d'), 'a\\%b\\_c\\\\d%');
});

test('every op is one statement with no session state, and the table name is checked before any', async () => {
  const sent: string[] = [];
  const query: Query = async (text) => {
    sent.push(text);
    return { rows: [{ value: '1', won: '1' }], count: 1 };
  };
  const kv = postgresKV(query, 'kv_x');
  await kv.hincrby('k', 'f', 1);
  await kv.delPrefix('p');
  assert.deepEqual(sent, [
    STATEMENTS.hincrby.replace('$t', 'kv_x'),
    STATEMENTS.delPrefix.replace('$t', 'kv_x'),
  ]);
  for (const text of Object.values(STATEMENTS))
    assert.doesNotMatch(text, /^(BEGIN|SET|PREPARE|LOCK|COMMIT)\b|;/);
  for (const bad of ['kv; DROP TABLE x', 'KV', '1kv', 'a'.repeat(64)]) {
    assert.throws(() => postgresKV(query, bad), /Not a table name/);
    await assert.rejects(createTable(query, bad), /Not a table name/);
  }
  assert.throws(() => driverQuery('https://db.test/x'), /Not a Postgres connection string/);
});

test('the table is made once: making it again changes nothing', async () => {
  const query = await pgliteQuery();
  await createTable(query, 'kv_made_twice');
  const kv = postgresKV(query, 'kv_made_twice');
  await kv.hset('k', 'f', 'v');
  await createTable(query, 'kv_made_twice');
  assert.equal(await kv.hget('k', 'f'), 'v');
  // An integer that is not one is refused, as Redis refuses it.
  await kv.hset('k', 'n', 'abc');
  await assert.rejects(kv.hincrby('k', 'n', 1));
});
