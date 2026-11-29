import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type KV, keyOf, memoryKV } from '../core/review/store.ts';
import { claimDatabase, type MarkedStudio, mustBeOwnDatabase } from './mark.ts';

const studio = (slug: string, id: string | undefined, owner: string | null = null): MarkedStudio => ({
  dir: `/studios/${slug}`,
  config: {
    ...(id ? { id } : {}),
    slug,
    vercel: { team: 'one-team', project: slug },
    owner,
  },
});
const NORTH = studio('north', 'a'.repeat(32), 'owner-north');
const SOUTH = studio('south', 'b'.repeat(32), 'owner-south');
const mark = (kv: KV) => kv.hget(keyOf('studio', 'mark'), 'id');
const refused = (code: string) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, code);
  assert.match(String(e.detail?.fix), /A database serves one studio only|studio create again/);
  return true;
};

/** A store that writes nothing: every write it is asked for is recorded and refused. */
function readOnly(kv: KV): { kv: KV; writes: string[] } {
  const writes: string[] = [];
  const refuse = (op: string) => async (key: string) => {
    writes.push(`${op} ${key}`);
    throw new Error('written');
  };
  return {
    writes,
    kv: {
      ...kv,
      hset: refuse('hset'),
      hdel: refuse('hdel'),
      hsetnx: refuse('hsetnx'),
      hincrby: refuse('hincrby'),
      sadd: refuse('sadd'),
      del: refuse('del'),
    },
  };
}

test('two creates at once on one empty database: one claims it, the other is refused', async () => {
  const kv = memoryKV();
  // Both have read the database as empty and unmarked before either sets the mark.
  let waiting = 2;
  let go: () => void = () => {};
  const both = new Promise<void>((r) => {
    go = r;
  });
  const racing: KV = {
    ...kv,
    hsetnx: async (...a) => {
      if (--waiting === 0) go();
      await both;
      return kv.hsetnx(...a);
    },
  };
  const out = await Promise.allSettled([claimDatabase(racing, NORTH), claimDatabase(racing, SOUTH)]);
  const won = out.filter((o) => o.status === 'fulfilled');
  const lost = out.filter((o) => o.status === 'rejected');
  assert.equal(won.length, 1);
  assert.equal(lost.length, 1);
  assert.equal((won[0] as PromiseFulfilledResult<string>).value, 'claimed');
  refused('database_not_this_studios')((lost[0] as PromiseRejectedResult).reason);
  const winner = out[0].status === 'fulfilled' ? NORTH : SOUTH;
  assert.equal(await mark(kv), winner.config.id);
  // The same studio's create run twice at once: both carry on.
  const again = memoryKV();
  assert.deepEqual((await Promise.all([claimDatabase(again, NORTH), claimDatabase(again, NORTH)])).sort(), [
    'claimed',
    'kept',
  ]);
});

test('a database marked for another studio, or holding studio data with no mark, is refused with nothing written', async () => {
  const kv = memoryKV();
  assert.equal(await claimDatabase(kv, NORTH), 'claimed');
  assert.equal(await claimDatabase(kv, NORTH), 'kept');
  const watched = readOnly(kv);
  await assert.rejects(claimDatabase(watched.kv, SOUTH), refused('database_not_this_studios'));
  await assert.rejects(mustBeOwnDatabase(watched.kv, SOUTH), refused('database_not_this_studios'));
  await mustBeOwnDatabase(watched.kv, NORTH);
  // Unmarked, with any studio record in it: a client, a person who is not this folder's owner, a setting.
  for (const [name, field] of [
    ['clients', 'acme'],
    ['hosts', 'acme.north.example'],
    ['held', 'client:acme'],
    ['people', 'owner-north'],
    ['settings', 'access'],
  ] as const) {
    const data = memoryKV();
    await data.hset(keyOf('studio', name), field, '{}');
    const only = readOnly(data);
    await assert.rejects(claimDatabase(only.kv, SOUTH), refused('database_not_this_studios'), name);
    await assert.rejects(mustBeOwnDatabase(only.kv, SOUTH), refused('database_not_marked'), name);
    assert.deepEqual(only.writes, [], name);
    assert.equal(await mark(data), null, name);
  }
  assert.deepEqual(watched.writes, []);
  // A studio with no id is never let near a database.
  await assert.rejects(mustBeOwnDatabase(kv, studio('north', undefined)), refused('studio_without_id'));
});

test('a studio made before ids takes back its own database: its owner the only Studio person, no client ever', async () => {
  const own = memoryKV();
  await own.hset(keyOf('studio', 'people'), 'owner-north', '{}');
  await own.hset(keyOf('studio', 'epochs'), 'owner-north', '1');
  await own.hset(keyOf('studio', 'settings'), 'access', '6m');
  // Another folder, or this one before its owner was written, is not that owner.
  await assert.rejects(claimDatabase(own, SOUTH), refused('database_not_this_studios'));
  await assert.rejects(
    claimDatabase(own, studio('north', 'c'.repeat(32))),
    refused('database_not_this_studios'),
  );
  assert.equal(await claimDatabase(own, NORTH), 'claimed');
  assert.equal(await mark(own), NORTH.config.id);
  // A second Studio person, or any client at any time, and it is not taken over.
  for (const [name, field] of [
    ['people', 'owner-south'],
    ['clients', 'acme'],
    ['claims', 'client:acme'],
    ['held', 'host:acme.north.example'],
  ] as const) {
    const kv = memoryKV();
    await kv.hset(keyOf('studio', 'people'), 'owner-north', '{}');
    await kv.hset(keyOf('studio', name), field, '1');
    await assert.rejects(claimDatabase(kv, NORTH), refused('database_not_this_studios'), name);
    assert.equal(await mark(kv), null, name);
  }
});
