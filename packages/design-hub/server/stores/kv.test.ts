// The KV conformance suite: what the review service needs of any store,
// run on every adapter. A new adapter passes this before anything runs on it.
// Postgres runs on the embedded one (its own SQL, no server), and also on a
// real server through the driver when DESIGN_HUB_TEST_POSTGRES holds a
// connection string: each test on a table of its own, named for this run,
// dropped at the end, so a run never touches a studio's rows.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, test } from 'node:test';
import { type KV, memoryKV } from '../../core/review/store.ts';
import { fakeUpstash } from './fake-upstash.ts';
import { deferredKV, pgliteKV } from './pglite.ts';
import { createTable, driverQuery, postgresKV } from './postgres.ts';
import { upstashKV } from './upstash.ts';

const ADAPTERS: [string, () => KV][] = [
  ['the memory store', () => memoryKV()],
  ['Upstash (fake)', () => upstashKV({ url: 'https://kv.test', token: 't' }, fakeUpstash())],
  ['Postgres (embedded)', () => pgliteKV()],
];

const REAL = process.env.DESIGN_HUB_TEST_POSTGRES;
if (REAL) {
  const query = driverQuery(REAL);
  const run = randomBytes(4).toString('hex');
  const made: string[] = [];
  ADAPTERS.push([
    'Postgres (DESIGN_HUB_TEST_POSTGRES)',
    () => {
      const table = `design_hub_kv_test_${run}_${made.length + 1}`;
      made.push(table);
      return deferredKV(createTable(query, table).then(() => postgresKV(query, table)));
    },
  ]);
  after(async () => {
    for (const table of made) await query(`DROP TABLE IF EXISTS ${table}`, []);
    await query.end();
  });
}

for (const [name, make] of ADAPTERS) {
  test(`${name}: a hash field reads back what was written, and nothing is there before`, async () => {
    const kv = make();
    assert.equal(await kv.hget('k', 'f'), null);
    assert.deepEqual(await kv.hgetall('k'), {});
    await kv.hset('k', 'f', 'one');
    await kv.hset('k', 'f', 'two');
    // Any text round-trips: colons, quotes, newlines, JSON and non-Latin script.
    const odd = 'a:b "c"\n{"d":1} 日本 ✓';
    await kv.hset('k', 'g:h', odd);
    assert.equal(await kv.hget('k', 'f'), 'two');
    assert.equal(await kv.hget('k', 'g:h'), odd);
    assert.deepEqual(await kv.hgetall('k'), { f: 'two', 'g:h': odd });
  });

  test(`${name}: keys never mix, a prefix of a key included`, async () => {
    const kv = make();
    await kv.hset('c:a:people', 'x', '1');
    await kv.hset('c:a:people:more', 'x', '2');
    // A set on a key of its own: a real store refuses a set op on a hash's key.
    await kv.sadd('c:a:members', 'm');
    assert.equal(await kv.hget('c:b:people', 'x'), null);
    assert.equal(await kv.hget('c:a:people:more', 'x'), '2');
    assert.deepEqual(await kv.hgetall('c:a'), {});
    assert.deepEqual(await kv.smembers('c:b:members'), []);
    assert.deepEqual(await kv.smembers('c:a:members:more'), []);
  });

  test(`${name}: hdel answers how many it removed, so one of two at once claims a field`, async () => {
    const kv = make();
    assert.equal(await kv.hdel('k', 'f'), 0);
    await kv.hset('k', 'f', 'v');
    await kv.hset('k', 'g', 'w');
    assert.deepEqual((await Promise.all([kv.hdel('k', 'f'), kv.hdel('k', 'f')])).sort(), [0, 1]);
    assert.equal(await kv.hget('k', 'f'), null);
    assert.deepEqual(await kv.hgetall('k'), { g: 'w' });
  });

  test(`${name}: hsetnx sets a field only when it is not there, so one of two at once claims it`, async () => {
    const kv = make();
    assert.deepEqual((await Promise.all([kv.hsetnx('k', 'f', 'a'), kv.hsetnx('k', 'f', 'b')])).sort(), [
      false,
      true,
    ]);
    const won = await kv.hget('k', 'f');
    assert.ok(won === 'a' || won === 'b');
    assert.equal(await kv.hsetnx('k', 'f', 'c'), false);
    assert.equal(await kv.hget('k', 'f'), won);
    assert.equal(await kv.hsetnx('k', 'g', 'd'), true);
    assert.deepEqual(await kv.hgetall('k'), { f: won, g: 'd' });
  });

  test(`${name}: hincrby starts from 0, returns the sum, and two at once both add`, async () => {
    const kv = make();
    assert.equal(await kv.hincrby('k', 'n', 1), 1);
    assert.equal(await kv.hincrby('k', 'n', 5), 6);
    assert.deepEqual((await Promise.all([kv.hincrby('k', 'n', 1), kv.hincrby('k', 'n', 1)])).sort(), [7, 8]);
    assert.equal(await kv.hget('k', 'n'), '8');
    assert.equal(await kv.hincrby('k', 'other', 2), 2);
  });

  test(`${name}: of many hsetnx at once on one field, exactly one sets it`, async () => {
    const kv = make();
    const won = await Promise.all(Array.from({ length: 12 }, (_, i) => kv.hsetnx('k', 'race', `v${i}`)));
    assert.equal(won.filter(Boolean).length, 1);
    assert.equal(await kv.hget('k', 'race'), `v${won.indexOf(true)}`);
  });

  test(`${name}: many hincrby at once on a field not there yet lose no add`, async () => {
    const kv = make();
    const sums = await Promise.all(Array.from({ length: 20 }, () => kv.hincrby('k', 'race', 1)));
    assert.deepEqual(
      sums.sort((a, b) => a - b),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    assert.equal(await kv.hget('k', 'race'), '20');
    assert.equal(await kv.hincrby('k', 'race', -25), -5);
  });

  test(`${name}: of many hdel at once on one field, exactly one removes it`, async () => {
    const kv = make();
    await kv.hset('k', 'link', 'v');
    const removed = await Promise.all(Array.from({ length: 12 }, () => kv.hdel('k', 'link')));
    assert.equal(
      removed.reduce((a, b) => a + b, 0),
      1,
    );
    assert.equal(await kv.hget('k', 'link'), null);
  });

  test(`${name}: a set holds each member once`, async () => {
    const kv = make();
    assert.deepEqual(await kv.smembers('s'), []);
    await kv.sadd('s', 'a');
    await kv.sadd('s', 'b');
    await kv.sadd('s', 'a');
    assert.deepEqual((await kv.smembers('s')).sort(), ['a', 'b']);
  });

  test(`${name}: del removes a whole hash or set and nothing beside it, and a missing key is no error`, async () => {
    const kv = make();
    await kv.hset('h', 'f', 'v');
    await kv.hset('h:more', 'f', 'w');
    await kv.sadd('s', 'a');
    await kv.del('h');
    await kv.del('s');
    await kv.del('never');
    assert.deepEqual(await kv.hgetall('h'), {});
    assert.deepEqual(await kv.smembers('s'), []);
    assert.deepEqual(await kv.hgetall('h:more'), { f: 'w' });
    await kv.hset('h', 'g', 'again');
    assert.deepEqual(await kv.hgetall('h'), { g: 'again' });
  });

  test(`${name}: delPrefix removes every hash and set under a prefix, and nothing beside it`, async () => {
    const kv = make();
    // Enough keys that a store walking them in pages takes many pages.
    for (let i = 0; i < 25; i++) await kv.hset(`c:a:p:x:comments:n${i}`, 'f', 'v');
    await kv.hset('c:a:people', 'f', 'v');
    await kv.sadd('c:a:p:x:prototypes', 'm');
    // Beside it: a sibling whose name starts the same, the prefix's own text without its colon, and others.
    await kv.hset('c:a-two:people', 'f', 'sibling');
    await kv.hset('c:ab:people', 'f', 'longer');
    await kv.hset('c:a', 'f', 'no colon');
    await kv.sadd('c:b:p:x:prototypes', 'other');
    await kv.hset('clients', 'a', 'directory');
    await kv.delPrefix('c:a:');
    await kv.delPrefix('nothing:');
    assert.deepEqual(await kv.hgetall('c:a:people'), {});
    assert.deepEqual(await kv.hgetall('c:a:p:x:comments:n0'), {});
    assert.deepEqual(await kv.hgetall('c:a:p:x:comments:n24'), {});
    assert.deepEqual(await kv.smembers('c:a:p:x:prototypes'), []);
    assert.deepEqual(await kv.hgetall('c:a-two:people'), { f: 'sibling' });
    assert.deepEqual(await kv.hgetall('c:ab:people'), { f: 'longer' });
    assert.deepEqual(await kv.hgetall('c:a'), { f: 'no colon' });
    assert.deepEqual(await kv.smembers('c:b:p:x:prototypes'), ['other']);
    assert.deepEqual(await kv.hgetall('clients'), { a: 'directory' });
    // A key under the prefix written again afterwards is a new key, and stays.
    await kv.hset('c:a:people', 'g', 'again');
    assert.deepEqual(await kv.hgetall('c:a:people'), { g: 'again' });
  });

  test(`${name}: delPrefix takes its prefix as plain text, never as a pattern`, async () => {
    const kv = make();
    for (const key of ['g*:one', 'g?:two', 'g[x]:three', 'gx:four', 'g\\:five', 'g%:six', 'g_:seven'])
      await kv.hset(key, 'f', key);
    await kv.delPrefix('g*:');
    await kv.delPrefix('g[x]:');
    await kv.delPrefix('g\\:');
    await kv.delPrefix('g%:');
    const left = [];
    for (const key of ['g*:one', 'g?:two', 'g[x]:three', 'gx:four', 'g\\:five', 'g%:six', 'g_:seven'])
      if (await kv.hget(key, 'f')) left.push(key);
    assert.deepEqual(left, ['g?:two', 'gx:four', 'g_:seven']);
  });
}
