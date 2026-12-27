import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { memoryFiles } from '../files.ts';
import {
  type Anchor,
  accessEnd,
  authorOf,
  CODE,
  type Comment,
  INTERNAL_SPACE,
  KEY_HOLDER,
  LIMITS,
  LOCAL_CLIENT,
  type Person,
  readProject,
  repoOf,
  type Scope,
  STUDIO_SITE,
  threadLabel,
} from './model.ts';
import { createReview, REUSE_SECONDS, type Review, ReviewError } from './service.ts';
import { type KV, keyOf, type Snapshot } from './store.ts';
import { suiteKV } from './suite-kv.ts';

/** startShare as a Mac sends it: with the build live now, which builds.ready answered. */
const startAt = async (
  r: { startShare: Review['startShare']; readyShare: Review['readyShare'] },
  scope: Scope,
  who: Person,
  files: unknown,
) => r.startShare(scope, who, files, (await r.readyShare(scope, who).catch(() => null))?.build ?? null);

const anchor: Anchor = {
  prototype: 'sample-list',
  feature: 'sample',
  url: '/sample-list/#/items',
  dials: { Review: { fixtures: 'empty' } },
  target: 'main > ul > li:nth-child(2)',
  offset: { x: 0.5, y: 0.25 },
  viewport: { width: 1440, height: 900 },
};

/** Where these tests run: client Acme's rebrand. Client B's is another client's scope altogether. */
const A: Scope = { client: 'acme', project: 'rebrand' };

let clock = 0;
let review: Review;
let studio: Person;
let client: Person;
let clientToken: string;
const DAY = 86_400_000;

const rejects = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (e: unknown) => e instanceof ReviewError && e.code === code);

/**
 * A store in which these clients are live, so ops run in them: an op in a
 * client with no live record answers as an unknown id (`allow` in service.ts).
 */
const live = (...slugs: string[]): Snapshot => ({
  hashes: {
    [keyOf('studio', 'clients')]: Object.fromEntries(
      slugs.map((slug) => [
        slug,
        JSON.stringify({
          slug,
          host: `${slug}.studio.test`,
          name: slug,
          access: null,
          createdAt: '2030-01-01T00:00:00.000Z',
          archivedAt: null,
          provenAt: null,
        }),
      ]),
    ),
  },
  sets: {},
});
/** Clients A and B, live. */
const LIVE = live('acme', 'bravo');

beforeEach(async () => {
  clock = Date.parse('2030-01-01T00:00:00Z');
  review = createReview(suiteKV(LIVE), {
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
  });
  const root = {
    id: 'cli',
    name: 'CLI',
    team: 'Studio',
    kind: 'studio',
    client: null,
    clients: 'all',
    github: null,
    email: null,
    accessEndsAt: null,
    createdAt: '',
    revokedAt: null,
    epoch: 0,
  } as Person;
  studio = (await review.addPerson(A, root, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
  const r = await review.addPerson(A, studio, { name: 'Rae', team: 'Acme' });
  client = r.person;
  clientToken = r.token;
  // The prototype these tests comment on is client-facing, so a Client reaches its comments.
  await review.setAudience(A, studio, anchor.prototype, 'client');
});

test('without a team, a Studio person gets the studio’s, from whoever adds them, and a Client their client’s name', async () => {
  const mo = (await review.addPerson(A, studio, { name: 'Mo', kind: 'studio' })).person;
  assert.equal(mo.team, studio.team);
  const kim = (await review.addPerson(A, studio, { name: 'Kim' })).person;
  assert.equal(kim.team, 'acme');
  assert.equal((await review.addPerson(B, studio, { name: 'Lu' })).person.team, 'bravo');
  // A team given still wins, and an empty one is still refused.
  assert.equal(
    (await review.addPerson(A, studio, { name: 'Jo', team: 'Freelance' })).person.team,
    'Freelance',
  );
  await rejects(review.addPerson(A, studio, { name: 'Al', team: ' ' }), 'invalid');
  // The studio's first person has no one to take a team from.
  await rejects(review.addStudioPerson(studio, { name: 'Owner' }), 'invalid');
});

test('a link works once, and looking at it uses nothing up', async () => {
  assert.equal((await review.peekLink(A, clientToken))?.id, client.id);
  assert.equal((await review.peekLink(A, clientToken))?.id, client.id);
  assert.equal((await review.useLink(A, clientToken))?.id, client.id);
  assert.equal(await review.useLink(A, clientToken), null);
  assert.equal(await review.peekLink(A, clientToken), null);
  assert.equal(await review.useLink(A, 'not a token'), null);
});

test('two requests with one link at once sign in one device', async () => {
  const both = await Promise.all([review.useLink(A, clientToken), review.useLink(A, clientToken)]);
  // Either request may win the claim; exactly one does.
  assert.deepEqual(both.map((p) => p?.id ?? null).sort(), [client.id, null].sort());
});

test('a new link is for another device: sessions and other links stay', async () => {
  const { token: second } = await review.newLink(A, studio, client.id);
  const { token: third } = await review.newLink(A, studio, client.id);
  assert.notEqual(second, clientToken);
  assert.equal((await review.useLink(A, second))?.id, client.id);
  assert.ok(await review.sessionPerson(A, client.id, 0));
  assert.equal((await review.useLink(A, clientToken))?.epoch, 0);
  assert.equal((await review.useLink(A, third))?.epoch, 0);
});

test('sign out everywhere ends every session and unused link, and gives one new link', async () => {
  const { token: spare } = await review.newLink(A, studio, client.id);
  const { person, token } = await review.signOutEverywhere(A, studio, client.id);
  assert.equal(person.epoch, 1);
  assert.equal(await review.sessionPerson(A, client.id, 0), null);
  assert.equal(await review.useLink(A, clientToken), null);
  assert.equal(await review.useLink(A, spare), null);
  assert.equal((await review.useLink(A, token))?.epoch, 1);
  assert.ok(await review.sessionPerson(A, client.id, 1));
});

test('a revoke ends every session and link, and a revoked person gets no new link', async () => {
  await review.revoke(A, studio, client.id);
  assert.equal(await review.sessionPerson(A, client.id, 1), null);
  assert.equal(await review.peekLink(A, clientToken), null);
  await rejects(review.newLink(A, studio, client.id), 'invalid');
  await rejects(review.signOutEverywhere(A, studio, client.id), 'invalid');
  await rejects(review.setAccess(A, studio, client.id, 'open'), 'invalid');
  await rejects(review.newLink(A, studio, 'nobody'), 'not_found');
});

test('a store failure before the claim leaves the link usable', async () => {
  const kv = suiteKV(LIVE);
  let failPeople = false;
  const flaky: KV = {
    ...kv,
    hget: async (key, field) => {
      if (failPeople && key === keyOf(A, 'people')) throw new Error('store down');
      return kv.hget(key, field);
    },
  };
  const r = createReview(flaky);
  const root = { ...studio, id: 'cli' };
  const { token } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  failPeople = true;
  await assert.rejects(r.useLink(A, token), /store down/);
  failPeople = false;
  assert.equal((await r.useLink(A, token))?.name, 'Rae');
});

test('the store never holds a link token in clear', async () => {
  let seen: Snapshot = { hashes: {}, sets: {} };
  const r = createReview(
    suiteKV(LIVE, (snapshot) => {
      seen = snapshot;
    }),
  );
  const root = { ...studio, id: 'cli' };
  const added = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  const tokens = [
    added.token,
    (await r.newLink(A, root, added.person.id)).token,
    (await r.signOutEverywhere(A, root, added.person.id)).token,
  ];
  const stored = JSON.stringify(seen);
  assert.ok(Object.keys(seen.hashes[keyOf(A, 'links')] ?? {}).length > 0);
  for (const token of tokens) assert.equal(stored.includes(token), false);
});

test('a revoke writes revocation and epoch, never the profile, before it drops their links', async () => {
  const writes: string[] = [];
  const kv = suiteKV(LIVE);
  const watched: KV = {
    ...kv,
    hset: async (key, field, value) => {
      writes.push(`set ${key}`);
      return kv.hset(key, field, value);
    },
    hincrby: async (key, field, by) => {
      writes.push(`incr ${key}`);
      return kv.hincrby(key, field, by);
    },
    hdel: async (key, field) => {
      writes.push(`del ${key}`);
      return kv.hdel(key, field);
    },
  };
  const r = createReview(watched);
  const root = { ...studio, id: 'cli' };
  const { person } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  writes.length = 0;
  await r.revoke(A, root, person.id);
  // Who revoked them goes beside the revocation, once (HSETNX), never in the profile.
  assert.deepEqual(JSON.parse(String(await kv.hget(keyOf(A, 'revoked'), `${person.id}:by`))), {
    id: 'cli',
    name: root.name,
    team: root.team,
  });
  assert.deepEqual(writes, [
    `set ${keyOf(A, 'revoked')}`,
    `incr ${keyOf(A, 'epochs')}`,
    `del ${keyOf(A, 'links')}`,
  ]);
});

/**
 * A store that holds the next profile write (setAccess's) after its read,
 * until the test releases it: a real interleaving, not two calls in a row.
 */
function pausingKV() {
  const kv = suiteKV(LIVE);
  let arm = false;
  let reached = () => {};
  let release = () => {};
  const paused = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store: KV = {
    ...kv,
    hset: async (key, field, value) => {
      if (arm && key === keyOf(A, 'people')) {
        arm = false;
        reached();
        await gate;
      }
      return kv.hset(key, field, value);
    },
  };
  return { kv, store, armNextProfileWrite: () => (arm = true), paused, release };
}

async function racedSetAccess(between: (r: Review, root: Person, id: string) => Promise<unknown>) {
  const { kv, store, armNextProfileWrite, paused, release } = pausingKV();
  const r = createReview(store);
  const root = { ...studio, id: 'cli' };
  const { person, token } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  const { token: spare } = await r.newLink(A, root, person.id);
  armNextProfileWrite();
  // setAccess reads the person (active, epoch 0), then waits at its write.
  const stale = r.setAccess(A, root, person.id, 'open');
  await paused;
  await between(r, root, person.id);
  release();
  const answer = await stale;
  return { r, kv, person, token, spare, answer };
}

test('a stale setAccess written after a revoke never revives the person', async () => {
  const { r, kv, person, token, spare, answer } = await racedSetAccess((r, root, id) =>
    r.revoke(A, root, id),
  );
  const now = await r.person(A, person.id);
  assert.ok(now?.revokedAt);
  assert.equal(now?.accessEndsAt, null);
  assert.ok(answer.revokedAt);
  assert.equal(await r.sessionPerson(A, person.id, 0), null);
  assert.equal(await r.sessionPerson(A, person.id, now?.epoch ?? 0), null);
  assert.equal(await r.peekLink(A, token), null);
  assert.equal(await r.peekLink(A, spare), null);
  assert.deepEqual(Object.keys(await kv.hgetall(keyOf(A, 'links'))), []);
  assert.ok((await r.listPeople(A, studio)).find((p) => p.id === person.id)?.revokedAt);
});

test('a stale setAccess written after a sign out everywhere keeps the new epoch', async () => {
  let fresh = '';
  const { r, person, spare } = await racedSetAccess(async (r, root, id) => {
    fresh = (await r.signOutEverywhere(A, root, id)).token;
  });
  const now = await r.person(A, person.id);
  assert.equal(now?.epoch, 1);
  assert.equal(now?.accessEndsAt, null);
  assert.equal(await r.sessionPerson(A, person.id, 0), null);
  assert.ok(await r.sessionPerson(A, person.id, 1));
  assert.equal(await r.peekLink(A, spare), null);
  assert.equal((await r.useLink(A, fresh))?.epoch, 1);
});

/** A pause point: the first call to `method` on `key` waits there until released. */
type Pause = { reached: Promise<void>; release: () => void };
function pausing(kv: KV, points: Record<string, { method: 'hdel' | 'hgetall'; key: string }>) {
  const pauses: Record<string, Pause & { armed: boolean; hit: () => void; gate: Promise<void> }> = {};
  for (const name of Object.keys(points)) {
    let hit = () => {};
    let release = () => {};
    const reached = new Promise<void>((r) => {
      hit = r;
    });
    const gate = new Promise<void>((r) => {
      release = r;
    });
    pauses[name] = { reached, release, hit, gate, armed: false };
  }
  const wait = async (method: string, key: string) => {
    for (const [name, at] of Object.entries(points)) {
      const p = pauses[name];
      if (p.armed && at.method === method && at.key === key) {
        p.armed = false;
        p.hit();
        await p.gate;
      }
    }
  };
  const store: KV = {
    ...kv,
    hdel: async (key, field) => {
      await wait('hdel', key);
      return kv.hdel(key, field);
    },
    hgetall: async (key) => {
      await wait('hgetall', key);
      return kv.hgetall(key);
    },
  };
  return { store, arm: (name: string) => (pauses[name].armed = true), pauses };
}

for (const [what, run] of [
  ['a revoke', (r: Review, root: Person, id: string) => r.revoke(A, root, id)],
  ['a sign out everywhere', (r: Review, root: Person, id: string) => r.signOutEverywhere(A, root, id)],
] as const)
  test(`a link used while ${what} lands signs nobody in`, async () => {
    const { store, arm, pauses } = pausing(suiteKV(LIVE), {
      claim: { method: 'hdel', key: keyOf(A, 'links') },
      drop: { method: 'hgetall', key: keyOf(A, 'links') },
    });
    const r = createReview(store);
    const root = { ...studio, id: 'cli' };
    const { person, token } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
    // useLink checks the person (active, epoch 0), then waits at its claim.
    arm('claim');
    const using = r.useLink(A, token);
    await pauses.claim.reached;
    // The other call writes its revocation or epoch, then waits before it drops links.
    arm('drop');
    const other = run(r, root, person.id);
    await pauses.drop.reached;
    // The claim wins the race to the link, but the person it checked is no longer current.
    pauses.claim.release();
    assert.equal(await using, null);
    pauses.drop.release();
    await other;
  });

test('any revocation record means revoked, and an access end that does not parse means no access', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const root = { ...studio, id: 'cli' };
  const a = (await r.addPerson(A, root, { name: 'Rae', team: 'Acme' })).person;
  await kv.hset(keyOf(A, 'revoked'), a.id, '');
  assert.ok((await r.person(A, a.id))?.revokedAt);
  assert.equal(await r.sessionPerson(A, a.id, 0), null);
  const b = await r.addPerson(A, root, { name: 'Oz', team: 'Acme' });
  const profile = JSON.parse((await kv.hget(keyOf(A, 'people'), b.person.id)) ?? '{}');
  await kv.hset(keyOf(A, 'people'), b.person.id, JSON.stringify({ ...profile, accessEndsAt: 'someday' }));
  assert.equal(await r.sessionPerson(A, b.person.id, 0), null);
  assert.equal(await r.peekLink(A, b.token), null);
  assert.equal(await r.useLink(A, b.token), null);
});

test('a profile that is not a well-formed person is no person, and listPeople skips it', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const root = { ...studio, id: 'cli' };
  const { person } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  await kv.hset(keyOf(A, 'people'), 'junk', 'not json');
  await kv.hset(keyOf(A, 'people'), 'array', '[]');
  await kv.hset(
    keyOf(A, 'people'),
    'nokind',
    JSON.stringify({ id: 'nokind', name: 'X', team: 'Y', createdAt: '' }),
  );
  await kv.hset(
    keyOf(A, 'people'),
    'oddend',
    JSON.stringify({
      ...JSON.parse((await kv.hget(keyOf(A, 'people'), person.id)) ?? '{}'),
      id: 'oddend',
      accessEndsAt: 5,
    }),
  );
  for (const id of ['junk', 'array', 'nokind', 'oddend']) {
    assert.equal(await r.person(A, id), null);
    assert.equal(await r.sessionPerson(A, id, 0), null);
  }
  assert.deepEqual(
    (await r.listPeople(A, root)).map((p) => p.id),
    [person.id],
  );
});

test('two sign outs everywhere at once both end the earlier sessions', async () => {
  const root = { ...studio, id: 'cli' };
  const [a, b] = await Promise.all([
    review.signOutEverywhere(A, root, client.id),
    review.signOutEverywhere(A, root, client.id),
  ]);
  assert.deepEqual([a.person.epoch, b.person.epoch].sort(), [1, 2]);
  assert.equal((await review.person(A, client.id))?.epoch, 2);
  assert.equal(await review.sessionPerson(A, client.id, 0), null);
});

test('a profile write never carries revocation or epoch', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const root = { ...studio, id: 'cli' };
  const { person } = await r.addPerson(A, root, { name: 'Rae', team: 'Acme' });
  await r.signOutEverywhere(A, root, person.id);
  await r.setAccess(A, root, person.id, '6m');
  const profile = JSON.parse((await kv.hget(keyOf(A, 'people'), person.id)) ?? '{}');
  assert.equal('epoch' in profile, false);
  assert.equal('revokedAt' in profile, false);
  // A profile that does carry them (an older write, a hand edit) is overruled by the records that own them.
  await kv.hset(keyOf(A, 'people'), person.id, JSON.stringify({ ...profile, epoch: 0, revokedAt: null }));
  await r.revoke(A, root, person.id);
  await kv.hset(keyOf(A, 'people'), person.id, JSON.stringify({ ...profile, epoch: 0, revokedAt: null }));
  const now = await r.person(A, person.id);
  assert.ok(now?.revokedAt);
  assert.equal(now?.epoch, 2);
});

test('access lengths land on the same day, or the last day of a shorter month', () => {
  assert.equal(accessEnd('3m', new Date('2030-11-30T09:00:00Z')), '2031-02-28T09:00:00.000Z');
  assert.equal(accessEnd('6m', new Date('2030-08-31T09:00:00Z')), '2031-02-28T09:00:00.000Z');
  assert.equal(accessEnd('3m', new Date('2031-11-30T09:00:00Z')), '2032-02-29T09:00:00.000Z');
  assert.equal(accessEnd('6m', new Date('2030-01-15T09:00:00Z')), '2030-07-15T09:00:00.000Z');
  assert.equal(accessEnd('open', new Date()), null);
});

test('an unused link lasts 14 days', async () => {
  clock += 13 * DAY;
  assert.ok(await review.peekLink(A, clientToken));
  clock += 2 * DAY;
  assert.equal(await review.peekLink(A, clientToken), null);
  assert.equal(await review.useLink(A, clientToken), null);
});

test('a Client gets the project default, Studio is open-ended, and a length given wins', async () => {
  assert.match(client.accessEndsAt ?? '', /^2030-04-01/);
  assert.equal(studio.accessEndsAt, null);
  assert.equal(await review.defaultAccess(A, studio), '3m');
  assert.equal(await review.setDefaultAccess(A, studio, '6m'), '6m');
  const later = (await review.addPerson(A, studio, { name: 'Oz', team: 'Acme' })).person;
  assert.match(later.accessEndsAt ?? '', /^2030-07-01/);
  const open = (await review.addPerson(A, studio, { name: 'Lu', team: 'Acme', access: 'open' })).person;
  assert.equal(open.accessEndsAt, null);
  const short = (
    await review.addPerson(A, studio, { name: 'Jo', team: 'Studio', kind: 'studio', access: '3m' })
  ).person;
  assert.match(short.accessEndsAt ?? '', /^2030-04-01/);
});

test('access ends sessions and links when it runs out, and Studio can change it', async () => {
  assert.ok(await review.sessionPerson(A, client.id, 0));
  clock += 91 * DAY;
  assert.equal(await review.sessionPerson(A, client.id, 0), null);
  await rejects(review.newLink(A, studio, client.id), 'invalid');
  const changed = await review.setAccess(A, studio, client.id, '6m');
  assert.ok((changed.accessEndsAt ?? '') > new Date(clock).toISOString());
  assert.ok(await review.sessionPerson(A, client.id, 0));
  assert.equal((await review.setAccess(A, studio, client.id, 'open')).accessEndsAt, null);
});

test('access lengths are checked and every problem is named', async () => {
  await assert.rejects(
    review.addPerson(A, studio, { name: '', team: 'Acme', access: '1y' }),
    (e: unknown) =>
      e instanceof ReviewError && e.problems.join() === 'name: required,access: one of 3m, 6m, open',
  );
  await rejects(review.setAccess(A, studio, client.id, 'forever'), 'invalid');
  await rejects(review.setDefaultAccess(A, studio, null), 'invalid');
});

test('only Studio manages people, links, access and the default, and nobody revokes themselves', async () => {
  await rejects(review.addPerson(A, client, { name: 'X', team: 'Acme' }), 'forbidden');
  await rejects(review.listPeople(A, client), 'forbidden');
  await rejects(review.listPeople(A, null), 'unauthorized');
  await rejects(review.newLink(A, client, client.id), 'forbidden');
  await rejects(review.signOutEverywhere(A, client, client.id), 'forbidden');
  await rejects(review.revoke(A, client, studio.id), 'forbidden');
  await rejects(review.setAccess(A, client, client.id, 'open'), 'forbidden');
  await rejects(review.defaultAccess(A, client), 'forbidden');
  await rejects(review.setDefaultAccess(A, client, 'open'), 'forbidden');
  await rejects(review.revoke(A, studio, studio.id), 'invalid');
  assert.deepEqual(
    (await review.listPeople(A, studio)).map((p) => p.name),
    ['Rae', 'Ed'],
  );
});

test('a comment, its replies, resolving and deleting the thread', async () => {
  const root = await review.add(A, client, { body: '  Row height jumps on empty  ', anchor });
  assert.equal(root.body, 'Row height jumps on empty');
  await review.reply(A, studio, { prototype: 'sample-list', thread: root.id, body: 'Fixed in v2' });
  assert.equal((await review.listComments(A, client, 'sample-list')).length, 2);
  const done = await review.resolve(A, client, { prototype: 'sample-list', id: root.id, resolved: true });
  assert.equal(done.resolvedBy?.id, client.id);
  assert.deepEqual((await review.remove(A, client, { prototype: 'sample-list', id: root.id })).length, 2);
  assert.deepEqual(await review.listComments(A, studio, 'sample-list'), []);
});

test('a new person is a Client unless named Studio, and any other kind is invalid', async () => {
  assert.equal(client.kind, 'client');
  assert.equal(client.email, null);
  assert.equal(studio.kind, 'studio');
  await rejects(review.addPerson(A, studio, { name: 'X', team: 'Acme', kind: 'editor' }), 'invalid');
});

test('a Client resolves and reopens anyone’s client-facing thread, but deletes only their own', async () => {
  const c = await review.add(A, studio, { body: 'Spacing off', anchor, audience: 'client' });
  const other = (await review.addPerson(A, studio, { name: 'Oz', team: 'Acme' })).person;
  const done = await review.resolve(A, other, { prototype: 'sample-list', id: c.id, resolved: true });
  assert.equal(done.resolvedBy?.id, other.id);
  const open = await review.resolve(A, client, { prototype: 'sample-list', id: c.id, resolved: false });
  assert.equal(open.status, 'open');
  await rejects(review.remove(A, client, { prototype: 'sample-list', id: c.id }), 'forbidden');
  const reply = await review.reply(A, other, { prototype: 'sample-list', thread: c.id, body: 'Agreed' });
  await rejects(review.remove(A, client, { prototype: 'sample-list', id: reply.id }), 'forbidden');
});

test('Studio resolves and deletes anyone’s thread', async () => {
  const c = await review.add(A, client, { body: 'Wrong icon', anchor });
  const done = await review.resolve(A, studio, { prototype: 'sample-list', id: c.id, resolved: true });
  assert.equal(done.resolvedBy?.id, studio.id);
  assert.deepEqual(await review.remove(A, studio, { prototype: 'sample-list', id: c.id }), [c.id]);
});

test('records under an older key prefix are never read: the unscoped hub3 store starts clean', async () => {
  const { client: _c, ...profile } = { ...client, id: 'old', name: 'Old' };
  const token = 'a'.repeat(43);
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString(
    'hex',
  );
  const link = JSON.stringify({ person: 'old', expiresAt: '2999-01-01T00:00:00Z' });
  const comment = JSON.stringify({ id: 'x', thread: 'x', audience: 'client', anchor });
  const kv = suiteKV({
    hashes: {
      ...LIVE.hashes,
      'hub3:people': { old: JSON.stringify(profile) },
      'hub3:links': { [hash]: link },
      'hub3:audiences': { 'sample-list': 'client', 'old-plan': 'client' },
      'hub3:comments:sample-list': { x: comment },
      'hub2:people': { old: JSON.stringify(profile) },
      'hub2:invites': { [hash]: link },
    },
    sets: { 'hub3:prototypes': ['sample-list'], 'hub2:prototypes': ['sample-list'] },
  });
  const fresh = createReview(kv);
  for (const key of [keyOf('studio', 'people'), keyOf(A, 'people'), keyOf(A, 'comments', 'x')])
    assert.ok(key.startsWith('hub4:'), key);
  assert.equal(await fresh.person(A, 'old'), null);
  assert.equal(await fresh.sessionPerson(A, 'old', 0), null);
  assert.equal(await fresh.peekLink(A, token), null);
  assert.equal(await fresh.useLink(A, token), null);
  assert.deepEqual(await fresh.allComments(A, studio), []);
  assert.equal(await fresh.locate(A, studio, 'x'), null);
  assert.equal(await fresh.audienceOf(A, 'old-plan'), 'internal');
  assert.deepEqual((await fresh.visiblePrototypes(A, studio)).clientFacing, []);
});

test('people edit only their own words; Studio triages anything', async () => {
  const c = await review.add(A, client, { body: 'Typo in header', anchor });
  await rejects(review.edit(A, studio, { prototype: 'sample-list', id: c.id, body: 'x' }), 'forbidden');
  await rejects(
    review.retriage(A, client, { prototype: 'sample-list', id: c.id, triage: { kind: 'copy' } }),
    'forbidden',
  );
  const t = await review.retriage(A, studio, {
    prototype: 'sample-list',
    id: c.id,
    triage: { kind: 'copy', state: 'Empty' },
    states: ['Real list', 'Empty'],
  });
  assert.deepEqual(t.triage, {
    kind: 'copy',
    state: 'Empty',
    by: 'person',
    confidence: null,
    person: { id: studio.id, name: studio.name, team: studio.team },
  });
  await rejects(
    review.retriage(A, studio, {
      prototype: 'sample-list',
      id: c.id,
      triage: { state: 'Nope' },
      states: ['Empty'],
    }),
    'invalid',
  );
});

test('a revoked person and a visitor who is not signed in can do nothing', async () => {
  const gone = await review.revoke(A, studio, client.id);
  await rejects(review.add(A, gone, { body: 'x', anchor }), 'forbidden');
  await rejects(review.add(A, null, { body: 'x', anchor }), 'unauthorized');
});

test('bad input names every problem', async () => {
  await assert.rejects(
    review.add(A, client, { body: '', anchor: { ...anchor, url: 'x', offset: { x: 2, y: 0 } } }),
    (e: unknown) => {
      assert.ok(e instanceof ReviewError);
      assert.deepEqual(
        e.problems.map((p) => p.split(':')[0]),
        ['body', 'anchor.url', 'anchor.offset'],
      );
      return true;
    },
  );
});

test('an anchor URL that a browser would read as another site is refused', async () => {
  for (const url of [
    '//other.example/x',
    '/\\other.example/x',
    '/\t/other.example/x',
    'https://other.example/',
  ]) {
    await assert.rejects(review.add(A, client, { body: 'x', anchor: { ...anchor, url } }), (e: unknown) => {
      assert.ok(e instanceof ReviewError);
      assert.deepEqual(
        e.problems.map((p) => p.split(':')[0]),
        ['anchor.url'],
        JSON.stringify(url),
      );
      return true;
    });
  }
  const ok = await review.add(A, client, { body: 'x', anchor: { ...anchor, url: '/p/?a=//b#/c' } });
  assert.equal(ok.anchor?.url, '/p/?a=//b#/c');
});

test('a comment keeps the state its prototype kept for itself, and old comments read without it', async () => {
  const kept = await review.add(A, client, {
    body: 'x',
    anchor: { ...anchor, state: { step: 2, card: 'billing' } },
  });
  assert.deepEqual(kept.anchor?.state, { step: 2, card: 'billing' });
  const { state: _, ...old } = anchor;
  const plain = await review.add(A, client, { body: 'x', anchor: old });
  assert.deepEqual(plain.anchor?.state, {});
  const huge = { blob: 'x'.repeat(LIMITS.stateChars) };
  await assert.rejects(
    review.add(A, client, { body: 'x', anchor: { ...anchor, state: huge } }),
    (e: unknown) => {
      assert.ok(e instanceof ReviewError);
      assert.deepEqual(
        e.problems.map((p) => p.split(':')[0]),
        ['anchor.state'],
      );
      return true;
    },
  );
});

test('a comment keeps its element’s words, old comments read without them, and too many are refused', async () => {
  const worded = await review.add(A, client, { body: 'x', anchor: { ...anchor, text: 'BPS compliance' } });
  assert.equal(worded.anchor?.text, 'BPS compliance');
  const plain = await review.add(A, client, { body: 'x', anchor });
  assert.equal(plain.anchor && 'text' in plain.anchor, false);
  await assert.rejects(
    review.add(A, client, { body: 'x', anchor: { ...anchor, text: 'x'.repeat(LIMITS.targetText + 1) } }),
    (e: unknown) => {
      assert.ok(e instanceof ReviewError);
      assert.deepEqual(
        e.problems.map((p) => p.split(':')[0]),
        ['anchor.text'],
      );
      return true;
    },
  );
});

test('triage runs on add, and a failing triager never loses the comment', async () => {
  const seen: string[][] = [];
  const triaged = createReview(suiteKV(LIVE), {
    triage: async ({ states }) => {
      seen.push(states);
      return { kind: 'bug', state: states[0] ?? null, by: 'jev', confidence: 0.9 };
    },
  });
  await triaged.setAudience(A, studio, anchor.prototype, 'client');
  const c = await triaged.add(A, client, {
    body: 'Broken',
    anchor,
    states: ['Empty', 'Empty', ' Real list '],
  });
  assert.deepEqual(seen, [['Empty', 'Real list']]);
  assert.equal(c.triage?.kind, 'bug');
  const failing = createReview(suiteKV(LIVE), { triage: async () => Promise.reject(new Error('down')) });
  await failing.setAudience(A, studio, anchor.prototype, 'client');
  assert.equal((await failing.add(A, client, { body: 'Still saved', anchor })).triage, null);
});

test('locate finds a comment by id alone', async () => {
  const c = await review.add(A, client, { body: 'Here', anchor });
  assert.equal((await review.locate(A, studio, c.id))?.prototype, 'sample-list');
  assert.equal((await review.locate(A, client, c.id))?.prototype, 'sample-list');
  assert.equal(await review.locate(A, studio, 'nope'), null);
  await rejects(review.locate(A, null, c.id), 'unauthorized');
});

// Slice 4: internal comments. One internal thread with a Studio reply, one
// client-facing thread with replies from both kinds.
async function twoThreads() {
  const at = { prototype: 'sample-list' };
  const internal = await review.add(A, studio, { body: 'Spacing token is wrong', anchor });
  const internalReply = await review.reply(A, studio, {
    ...at,
    thread: internal.id,
    body: 'Fix before Friday',
  });
  const shared = await review.add(A, client, { body: 'Header feels heavy', anchor });
  const studioReply = await review.reply(A, studio, {
    ...at,
    thread: shared.id,
    body: 'Trying a lighter one',
  });
  const clientReply = await review.reply(A, client, { ...at, thread: shared.id, body: 'Thanks' });
  return { internal, internalReply, shared, studioReply, clientReply };
}

test('audience: Studio’s thread is internal, a Client’s client-facing, and replies follow the thread', async () => {
  const t = await twoThreads();
  assert.deepEqual(
    [t.internal, t.internalReply, t.shared, t.studioReply, t.clientReply].map((c) => c.audience),
    ['internal', 'internal', 'client', 'client', 'client'],
  );
  const asked = await review.add(A, studio, { body: 'For the client', anchor, audience: 'client' });
  assert.equal(asked.audience, 'client');
  assert.equal(
    (await review.add(A, studio, { body: 'Ours', anchor, audience: 'internal' })).audience,
    'internal',
  );
  await rejects(review.add(A, studio, { body: 'x', anchor, audience: 'everyone' }), 'invalid');
});

test('a Client cannot make an internal thread by asking for one', async () => {
  const c = await review.add(A, client, { body: 'Mine', anchor, audience: 'internal' });
  assert.equal(c.audience, 'client');
  assert.ok((await review.listComments(A, client, 'sample-list')).some((x) => x.id === c.id));
});

test('a Client’s list holds no internal thread or reply; Studio’s holds all', async () => {
  const t = await twoThreads();
  const ids = (cs: { id: string }[]) => cs.map((c) => c.id);
  assert.deepEqual(ids(await review.listComments(A, client, 'sample-list')), [
    t.shared.id,
    t.studioReply.id,
    t.clientReply.id,
  ]);
  assert.equal((await review.listComments(A, studio, 'sample-list')).length, 5);
  assert.deepEqual(ids(await review.allComments(A, client)), [
    t.shared.id,
    t.studioReply.id,
    t.clientReply.id,
  ]);
  assert.equal((await review.allComments(A, studio)).length, 5);
});

test('Client view gives Studio exactly a Client’s list, and never widens a Client’s', async () => {
  await twoThreads();
  const asClient = await review.listComments(A, client, 'sample-list');
  assert.deepEqual(await review.listComments(A, studio, 'sample-list', 'client'), asClient);
  assert.deepEqual(await review.listComments(A, client, 'sample-list', 'studio'), asClient);
  assert.equal((await review.listComments(A, studio, 'sample-list', 'studio')).length, 5);
  await rejects(review.listComments(A, studio, 'sample-list', 'editor'), 'invalid');
});

test('a Client acting on an internal id is told it does not exist, by every op', async () => {
  const t = await twoThreads();
  const at = { prototype: 'sample-list' };
  for (const id of [t.internal.id, t.internalReply.id]) {
    await rejects(review.reply(A, client, { ...at, thread: id, body: 'x' }), 'not_found');
    await rejects(review.edit(A, client, { ...at, id, body: 'x' }), 'not_found');
    await rejects(review.remove(A, client, { ...at, id }), 'not_found');
    await rejects(review.resolve(A, client, { ...at, id, resolved: true }), 'not_found');
    await rejects(review.resolve(A, client, { ...at, id, resolved: false }), 'not_found');
    // Triage is Studio's whatever the id, so a Client is refused before any lookup.
    await rejects(review.retriage(A, client, { ...at, id, triage: { kind: 'bug' } }), 'forbidden');
    assert.equal(await review.locate(A, client, id), null);
    assert.ok(await review.locate(A, studio, id));
  }
  // The same answer as an id that is not there at all.
  await rejects(review.edit(A, client, { ...at, id: 'nope', body: 'x' }), 'not_found');
  // Nothing changed.
  const after = await review.listComments(A, studio, 'sample-list');
  assert.equal(after.length, 5);
  assert.equal(after.find((c) => c.id === t.internal.id)?.status, 'open');
  assert.equal(after.find((c) => c.id === t.internalReply.id)?.body, 'Fix before Friday');
});

test('a signed-out caller is refused before any comment is looked up', async () => {
  const t = await twoThreads();
  const at = { prototype: 'sample-list' };
  for (const id of [t.internal.id, 'nope']) {
    await rejects(review.edit(A, null, { ...at, id, body: 'x' }), 'unauthorized');
    await rejects(review.remove(A, null, { ...at, id }), 'unauthorized');
    await rejects(review.resolve(A, null, { ...at, id, resolved: true }), 'unauthorized');
    await rejects(review.reply(A, null, { ...at, thread: id, body: 'x' }), 'unauthorized');
  }
  await rejects(review.listComments(A, null, 'sample-list'), 'unauthorized');
  await rejects(review.allComments(A, null), 'unauthorized');
});

test('a Client still works on client-facing threads, Studio’s replies included', async () => {
  const t = await twoThreads();
  const at = { prototype: 'sample-list' };
  assert.equal(
    (await review.resolve(A, client, { ...at, id: t.shared.id, resolved: true })).status,
    'resolved',
  );
  assert.equal(
    (await review.edit(A, client, { ...at, id: t.clientReply.id, body: 'Thank you' })).body,
    'Thank you',
  );
  await rejects(review.edit(A, client, { ...at, id: t.studioReply.id, body: 'x' }), 'forbidden');
  await rejects(review.remove(A, client, { ...at, id: t.studioReply.id }), 'forbidden');
  assert.deepEqual(await review.remove(A, client, { ...at, id: t.clientReply.id }), [t.clientReply.id]);
});

test('numbers are fixed: internal and client-facing threads count apart, and none moves or is reused', async () => {
  const t = await twoThreads();
  const third = await review.add(A, client, { body: 'Third', anchor });
  const ours = await review.add(A, studio, { body: 'Ours too', anchor });
  assert.deepEqual(
    [t.internal, t.shared, third, ours].map((c) => [c.audience, c.number]),
    [
      ['internal', 1],
      ['client', 1],
      ['client', 2],
      ['internal', 2],
    ],
  );
  assert.deepEqual([t.internal, t.shared, third, ours].map(threadLabel), ['I1', '1', '2', 'I2']);
  // Replies carry their thread's number.
  assert.deepEqual([t.internalReply.number, t.studioReply.number], [1, 1]);
  // A Client sees 1 and 2: no gap where an internal thread sits.
  const roots = (cs: Comment[]) => cs.filter((c) => c.id === c.thread).map(threadLabel);
  assert.deepEqual(roots(await review.listComments(A, client, 'sample-list')), ['1', '2']);
  await review.remove(A, studio, { prototype: 'sample-list', id: t.shared.id });
  assert.deepEqual(roots(await review.listComments(A, studio, 'sample-list')), ['I1', '2', 'I2']);
  assert.deepEqual(roots(await review.listComments(A, client, 'sample-list')), ['2']);
  assert.equal((await review.add(A, client, { body: 'Fourth', anchor })).number, 3);
});

test('numbers count per prototype', async () => {
  await review.setAudience(A, studio, 'other', 'client');
  const a = await review.add(A, client, { body: 'A1', anchor });
  const b = await review.add(A, client, { body: 'B1', anchor: { ...anchor, prototype: 'other' } });
  const a2 = await review.add(A, studio, { body: 'A2', anchor, audience: 'client' });
  assert.deepEqual([a.number, b.number, a2.number], [1, 1, 2]);
});

test('the internal count starts past internal threads numbered while the two shared one count', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const root = { ...studio, id: 'cli' };
  // Under one shared count: internal 1, client-facing 2, internal 3.
  const shared = [
    { id: 'a', audience: 'internal', number: 1 },
    { id: 'b', audience: 'client', number: 2 },
    { id: 'c', audience: 'internal', number: 3 },
  ];
  await kv.sadd(keyOf(A, 'prototypes'), 'sample-list');
  await kv.hset(keyOf(A, 'counters'), 'sample-list', '3');
  for (const c of shared)
    await kv.hset(
      keyOf(A, 'comments', 'sample-list'),
      c.id,
      JSON.stringify({
        ...c,
        thread: c.id,
        author: { id: 'cli', name: 'Ed', team: 'Studio' },
        body: 'Before',
        createdAt: '2030-01-01T00:00:00Z',
        editedAt: null,
        anchor,
        status: 'open',
        resolvedBy: null,
        triage: null,
      }),
    );
  const next = await r.add(A, root, { body: 'After', anchor });
  assert.deepEqual([next.audience, next.number], ['internal', 4]);
  assert.equal((await r.add(A, root, { body: 'Again', anchor })).number, 5);
  assert.equal((await r.add(A, root, { body: 'For them', anchor, audience: 'client' })).number, 4);
});

test('a stored comment without an audience is internal, and one without a number has none', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const root = { ...studio, id: 'cli' };
  const rae = (await r.addPerson(A, root, { name: 'Rae', team: 'Acme' })).person;
  const legacy = {
    id: 'old',
    thread: 'old',
    author: { id: rae.id, name: 'Rae', team: 'Acme' },
    body: 'From before audiences',
    createdAt: '2030-01-01T00:00:00Z',
    editedAt: null,
    anchor,
    status: 'open',
    resolvedBy: null,
    triage: null,
  };
  await kv.sadd(keyOf(A, 'prototypes'), 'sample-list');
  await kv.hset(keyOf(A, 'comments', 'sample-list'), 'old', JSON.stringify(legacy));
  await kv.hset(
    keyOf(A, 'comments', 'sample-list'),
    'odd',
    JSON.stringify({ ...legacy, id: 'odd', thread: 'odd', audience: 'everyone' }),
  );
  const seen = await r.listComments(A, root, 'sample-list');
  assert.deepEqual(
    seen.map((c) => [c.id, c.audience, c.number]),
    [
      ['odd', 'internal', 0],
      ['old', 'internal', 0],
    ],
  );
  assert.deepEqual(await r.listComments(A, rae, 'sample-list'), []);
  assert.equal(await r.locate(A, rae, 'old'), null);
  await rejects(r.edit(A, rae, { prototype: 'sample-list', id: 'old', body: 'x' }), 'not_found');
});

test('a prototype is internal until Studio marks it client-facing, and internal again when unmarked', async () => {
  assert.equal(await review.audienceOf(A, 'secret-plan'), 'internal');
  assert.equal(await review.setAudience(A, studio, 'secret-plan', 'client'), 'client');
  assert.equal(await review.audienceOf(A, 'secret-plan'), 'client');
  assert.equal(await review.audienceOf(A, 'sample-page'), 'internal');
  assert.equal(await review.setAudience(A, studio, 'secret-plan', 'internal'), 'internal');
  assert.equal(await review.audienceOf(A, 'secret-plan'), 'internal');
  // Marking internal twice, or one never marked, is no error.
  assert.equal(await review.setAudience(A, studio, 'sample-page', 'internal'), 'internal');
});

test('only client-facing is stored: internal deletes the field, and absent or garbage reads as internal', async () => {
  const kv = suiteKV(LIVE);
  const own = createReview(kv);
  await own.setAudience(A, studio, 'secret-plan', 'client');
  assert.deepEqual(await kv.hgetall(keyOf(A, 'audiences')), { 'secret-plan': 'client' });
  await own.setAudience(A, studio, 'secret-plan', 'internal');
  assert.deepEqual(await kv.hgetall(keyOf(A, 'audiences')), {});
  for (const garbage of ['Client', 'internal', '', '"client"', 'true', ' client']) {
    await kv.hset(keyOf(A, 'audiences'), 'secret-plan', garbage);
    assert.equal(await own.audienceOf(A, 'secret-plan'), 'internal', garbage);
  }
  await kv.hset(keyOf(A, 'audiences'), 'sample-page', 'yes');
  await kv.hset(keyOf(A, 'audiences'), 'guide', 'client');
  await kv.hset(keyOf(A, 'audiences'), 'Not_A_Slug', 'client');
  await kv.hset(keyOf(A, 'audiences'), 'sample-social', 'client');
  assert.deepEqual(await own.visiblePrototypes(A, studio), {
    view: 'studio',
    clientFacing: ['sample-social'],
  });
  // A name that can never be a prototype is internal without a store read.
  assert.equal(await own.audienceOf(A, 'guide'), 'internal');
  assert.equal(await own.audienceOf(A, 'all.js'), 'internal');
});

test('only Studio sets an audience: a Client is forbidden, a signed-out caller unauthorized, whatever the input', async () => {
  await rejects(review.setAudience(A, client, 'secret-plan', 'client'), 'forbidden');
  await rejects(review.setAudience(A, client, 'nope!', 'garbage'), 'forbidden');
  await rejects(review.setAudience(A, null, 'secret-plan', 'client'), 'unauthorized');
  const revoked = await review.revoke(A, studio, client.id);
  await rejects(
    review.setAudience(
      A,
      { ...revoked, kind: 'studio', client: null, clients: 'all' },
      'secret-plan',
      'client',
    ),
    'forbidden',
  );
  assert.equal(await review.audienceOf(A, 'secret-plan'), 'internal');
});

test('a prototype’s audience is checked: the slug and the value, every problem named', async () => {
  await assert.rejects(
    review.setAudience(A, studio, 'Bad Slug', 'everyone'),
    (e: unknown) =>
      e instanceof ReviewError &&
      e.code === 'invalid' &&
      e.problems.join('|') === 'prototype: a prototype slug|audience: one of internal, client',
  );
  for (const reserved of ['guide', 'api', 'assets'])
    await rejects(review.setAudience(A, studio, reserved, 'client'), 'invalid');
  await rejects(review.setAudience(A, studio, 'sample-list', null), 'invalid');
  await rejects(review.setAudience(A, studio, 'sample-list', undefined), 'invalid');
});

test('the index read: Studio’s view, Client view, and a Client’s, each with the client-facing slugs', async () => {
  await review.setAudience(A, studio, 'sample-page', 'client');
  await review.setAudience(A, studio, 'sample-list', 'client');
  const facing = ['sample-list', 'sample-page'];
  assert.deepEqual(await review.visiblePrototypes(A, studio), { view: 'studio', clientFacing: facing });
  assert.deepEqual(await review.visiblePrototypes(A, studio, 'studio'), {
    view: 'studio',
    clientFacing: facing,
  });
  assert.deepEqual(await review.visiblePrototypes(A, studio, 'client'), {
    view: 'client',
    clientFacing: facing,
  });
  // A Client asking for Studio's view still gets a Client's.
  assert.deepEqual(await review.visiblePrototypes(A, client), { view: 'client', clientFacing: facing });
  assert.deepEqual(await review.visiblePrototypes(A, client, 'studio'), {
    view: 'client',
    clientFacing: facing,
  });
  await rejects(review.visiblePrototypes(A, studio, 'everyone'), 'invalid');
  await rejects(review.visiblePrototypes(A, null), 'unauthorized');
  await rejects(review.visiblePrototypes(A, null, 'client'), 'unauthorized');
});

/** A client-facing thread with a Client's reply on it, then the prototype switched back to internal. */
async function onInternalPrototype() {
  const root = await review.add(A, studio, { body: 'For the client', anchor, audience: 'client' });
  const reply = await review.reply(A, client, { prototype: anchor.prototype, thread: root.id, body: 'Seen' });
  await review.setAudience(A, studio, anchor.prototype, 'internal');
  return { root, reply };
}

test('a Client’s list of an internal prototype is empty, as if it had no comments, and so is Studio’s Client view', async () => {
  await onInternalPrototype();
  assert.deepEqual(await review.listComments(A, client, anchor.prototype), []);
  assert.deepEqual(await review.listComments(A, client, anchor.prototype, 'studio'), []);
  assert.deepEqual(await review.listComments(A, studio, anchor.prototype, 'client'), []);
  // The same answer as a prototype nobody made.
  assert.deepEqual(await review.listComments(A, client, 'no-such-thing'), []);
  assert.equal((await review.listComments(A, studio, anchor.prototype)).length, 2);
  assert.deepEqual(await review.allComments(A, client), []);
  assert.equal((await review.allComments(A, studio)).length, 2);
  // Client-facing again: the thread is back for them, with its reply.
  await review.setAudience(A, studio, anchor.prototype, 'client');
  assert.equal((await review.listComments(A, client, anchor.prototype)).length, 2);
});

test('a Client acting on a client-facing thread of an internal prototype is told it does not exist, by every op', async () => {
  const { root, reply } = await onInternalPrototype();
  const at = { prototype: anchor.prototype };
  for (const id of [root.id, reply.id]) {
    await rejects(review.reply(A, client, { ...at, thread: id, body: 'x' }), 'not_found');
    await rejects(review.edit(A, client, { ...at, id, body: 'x' }), 'not_found');
    await rejects(review.remove(A, client, { ...at, id }), 'not_found');
    await rejects(review.resolve(A, client, { ...at, id, resolved: true }), 'not_found');
    await rejects(review.resolve(A, client, { ...at, id, resolved: false }), 'not_found');
    await rejects(review.retriage(A, client, { ...at, id, triage: { kind: 'bug' } }), 'forbidden');
    assert.equal(await review.locate(A, client, id), null);
    assert.ok(await review.locate(A, studio, id));
  }
  // The same answers as an id, and a prototype, that are not there at all.
  await rejects(review.edit(A, client, { ...at, id: 'nope', body: 'x' }), 'not_found');
  await rejects(review.edit(A, client, { prototype: 'no-such-thing', id: 'nope', body: 'x' }), 'not_found');
  // A new thread there is refused the same way, and nothing is written or counted.
  await rejects(review.add(A, client, { body: 'Hello?', anchor }), 'not_found');
  await rejects(
    review.add(A, client, { body: 'Hello?', anchor: { ...anchor, prototype: 'no-such-thing' } }),
    'not_found',
  );
  const after = await review.listComments(A, studio, anchor.prototype);
  assert.deepEqual(
    after.map((c) => [c.body, c.status]),
    [
      ['For the client', 'open'],
      ['Seen', 'open'],
    ],
  );
  // Studio, writing as Studio from Client view, still works there.
  assert.ok(await review.add(A, studio, { body: 'Internal note', anchor }));
  assert.ok(await review.reply(A, studio, { ...at, thread: root.id, body: 'Studio reply' }));
});

// Slice 6: what Studio marks on a prototype's dials and variants.
test('controls: Studio marks a dial either way and a variant on or off, one field each', async () => {
  const kv = suiteKV(LIVE);
  const own = createReview(kv);
  const mark = (kind: string, id: string, audience: string) =>
    own.setControl(A, studio, { prototype: 'sample-list', kind, id, audience });
  assert.deepEqual(await own.controlsOf(A, studio, 'sample-list'), {
    view: 'studio',
    dials: {},
    variants: [],
  });
  assert.deepEqual(await mark('dial', 'Review/density', 'client'), {
    kind: 'dial',
    id: 'Review/density',
    audience: 'client',
  });
  // Internal is stored for a dial: it overrules a client() in the code.
  await mark('dial', 'Review/avatars', 'internal');
  await mark('variant', 'Lift', 'client');
  await mark('variant', 'Sink', 'client');
  await mark('variant', 'Sink', 'internal');
  // Unmarking a variant never marked is no error.
  await mark('variant', 'Baseline', 'internal');
  assert.deepEqual(await kv.hgetall(keyOf(A, 'controls', 'sample-list')), {
    'dial:Review/density': 'client',
    'dial:Review/avatars': 'internal',
    'variant:Lift': 'client',
  });
  assert.deepEqual(await own.controlsOf(A, studio, 'sample-list'), {
    view: 'studio',
    dials: { 'Review/density': 'client', 'Review/avatars': 'internal' },
    variants: ['Lift'],
  });
  // Marks are per prototype.
  assert.deepEqual(await own.controlsOf(A, studio, 'sample-page'), {
    view: 'studio',
    dials: {},
    variants: [],
  });
});

test('controls: only Studio marks, and every field is checked', async () => {
  const input = { prototype: 'sample-list', kind: 'dial', id: 'Review/density', audience: 'client' };
  await rejects(review.setControl(A, client, input), 'forbidden');
  await rejects(review.setControl(A, null, input), 'unauthorized');
  await assert.rejects(
    review.setControl(A, studio, { prototype: 'guide', kind: 'knob', id: ' x', audience: 'all' }),
    (e: unknown) =>
      e instanceof ReviewError &&
      e.code === 'invalid' &&
      e.problems.join('|') ===
        [
          'prototype: a prototype slug',
          'kind: one of dial, variant',
          'id: the control’s name, one line of at most 200 characters',
          'audience: one of internal, client',
        ].join('|'),
  );
  assert.deepEqual((await review.controlsOf(A, studio, 'sample-list')).dials, {});
});

test('controls: a Client reads the marks of a client-facing prototype, and none of an internal one', async () => {
  await review.setControl(A, studio, {
    prototype: 'sample-list',
    kind: 'dial',
    id: 'Review/density',
    audience: 'client',
  });
  await review.setControl(A, studio, {
    prototype: 'secret-plan',
    kind: 'variant',
    id: 'Lift',
    audience: 'client',
  });
  assert.deepEqual(await review.controlsOf(A, client, 'sample-list'), {
    view: 'client',
    dials: { 'Review/density': 'client' },
    variants: [],
  });
  // The same answer as for a prototype that does not exist.
  await rejects(review.controlsOf(A, client, 'secret-plan'), 'not_found');
  await rejects(review.controlsOf(A, client, 'never-made'), 'not_found');
  await rejects(review.controlsOf(A, null, 'sample-list'), 'unauthorized');
  await rejects(review.controlsOf(A, studio, 'guide'), 'invalid');
  assert.deepEqual((await review.controlsOf(A, studio, 'secret-plan')).variants, ['Lift']);
});

// Scopes: one client never reaches another's anything.
const B: Scope = { client: 'bravo', project: 'launch' };
/** A client and project nobody ever wrote to. */
const EMPTY: Scope = { client: 'zulu', project: 'void' };

/** What an op answered: its value, or its error's code, message and problems. */
const outcome = (p: Promise<unknown>) =>
  p.then(
    (value) => ({ value }),
    (e: unknown) => {
      if (!(e instanceof ReviewError)) throw e;
      return { code: e.code, message: e.message, problems: e.problems };
    },
  );

/** Client B's own things: a Client, a client-facing thread with a reply, and a marked dial. */
async function bravo() {
  await review.addClient(studio, { slug: 'bravo', host: 'bravo.studio.test', name: 'Bravo' });
  await review.addProject(B, studio, { slug: 'launch', name: 'Launch' });
  await review.startBuild(B, studio, 'b'.repeat(16));
  await review.setBuild(B, studio, 'b'.repeat(16));
  const bee = await review.addPerson(B, studio, { name: 'Bea', team: 'Bravo' });
  await review.setAudience(B, studio, anchor.prototype, 'client');
  const thread = await review.add(B, bee.person, { body: 'Bravo’s note', anchor });
  const reply = await review.reply(B, studio, {
    prototype: anchor.prototype,
    thread: thread.id,
    body: 'Seen',
  });
  await review.setControl(B, studio, {
    prototype: anchor.prototype,
    kind: 'dial',
    id: 'Card/x',
    audience: 'client',
  });
  return { bee, thread, reply };
}

type Ids = { person: string; thread: string; token: string };
const at = (ids: Ids) => ({ prototype: anchor.prototype, id: ids.thread });
/** Every op with an actor, each run with the ids it names. */
const OPS: [string, (s: Scope, actor: Person, ids: Ids) => Promise<unknown>][] = [
  ['listPeople', (s, a) => review.listPeople(s, a)],
  ['addPerson', (s, a) => review.addPerson(s, a, { name: 'Oz', team: 'Bravo' })],
  ['newLink', (s, a, ids) => review.newLink(s, a, ids.person)],
  ['signOutEverywhere', (s, a, ids) => review.signOutEverywhere(s, a, ids.person)],
  ['revoke', (s, a, ids) => review.revoke(s, a, ids.person)],
  ['setAccess', (s, a, ids) => review.setAccess(s, a, ids.person, 'open')],
  ['setEmail', (s, a, ids) => review.setEmail(s, a, ids.person, 'bea@bravo.test')],
  ['defaultAccess', (s, a) => review.defaultAccess(s, a)],
  ['setDefaultAccess', (s, a) => review.setDefaultAccess(s, a, 'open')],
  ['listComments', (s, a) => review.listComments(s, a, anchor.prototype)],
  ['allComments', (s, a) => review.allComments(s, a)],
  ['add', (s, a) => review.add(s, a, { body: 'x', anchor })],
  [
    'reply',
    (s, a, ids) => review.reply(s, a, { prototype: anchor.prototype, thread: ids.thread, body: 'x' }),
  ],
  ['edit', (s, a, ids) => review.edit(s, a, { ...at(ids), body: 'x' })],
  ['remove', (s, a, ids) => review.remove(s, a, at(ids))],
  ['resolve', (s, a, ids) => review.resolve(s, a, { ...at(ids), resolved: true })],
  ['retriage', (s, a, ids) => review.retriage(s, a, { ...at(ids), triage: { kind: 'bug' } })],
  ['setAudience', (s, a) => review.setAudience(s, a, anchor.prototype, 'internal')],
  ['controlsOf', (s, a) => review.controlsOf(s, a, anchor.prototype)],
  [
    'setControl',
    (s, a) =>
      review.setControl(s, a, {
        prototype: anchor.prototype,
        kind: 'dial',
        id: 'Card/x',
        audience: 'internal',
      }),
  ],
  ['visiblePrototypes', (s, a) => review.visiblePrototypes(s, a)],
  ['locate', (s, a, ids) => review.locate(s, a, ids.thread)],
  ['listProjects', (s, a) => review.listProjects(s, a)],
  ['addProject', (s, a) => review.addProject(s, a, { slug: 'next', name: 'Next' })],
  ['setRepo', (s, a) => review.setRepo(s, a, 'acme/next')],
  ['renameProject', (s, a) => review.renameProject(s, a, 'Next')],
  ['newProjectPlan', (s, a) => review.newProjectPlan(s, a, { name: 'Next' })],
  ['fileRequest', (s, a) => review.fileRequest(s, a, 'Next')],
  ['listRequests', (s, a) => review.listRequests(s, a)],
  ['removeRequest', (s, a, ids) => review.removeRequest(s, a, { id: ids.thread })],
  ['readyShare', (s, a) => review.readyShare(s, a)],
  ['startBuild', (s, a) => review.startBuild(s, a, 'c'.repeat(16))],
  ['setBuild', (s, a) => review.setBuild(s, a, 'c'.repeat(16))],
  ['buildsOf', (s, a) => review.buildsOf(s, a)],
  ['forgetBuilds', (s, a) => review.forgetBuilds(s, a, ['c'.repeat(16)])],
  ['whoSees', (s, a) => review.whoSees(s, a, [anchor.prototype])],
  ['setWhoSees', (s, a) => review.setWhoSees(s, a, { prototype: anchor.prototype, for: 'public' })],
  ['deckLinks', (s, a) => review.deckLinks(s, a)],
  ['startShare', (s, a) => startAt(review, s, a, [{ path: 'index.html', size: 1 }])],
  [
    'finishShare',
    (s, a) =>
      review.finishShare(
        s,
        a,
        { build: 'c'.repeat(32), expected: null, commit: null, files: [{ path: 'index.html', size: 1 }] },
        memoryFiles(),
      ),
  ],
  [
    'addClient',
    (s, a) => review.addClient(a, { slug: s.client, host: `${s.client}.elsewhere.test`, name: 'X' }),
  ],
  ['clientRecord', (s, a) => review.clientRecord(s, a)],
  ['setClientAccess', (s, a) => review.setClientAccess(s, a, 'open')],
  ['archiveClient', (s, a) => review.archiveClient(s, a)],
  ['forgetClient', (s, a) => review.forgetClient(s, a)],
  ['startProof', (s, a) => review.startProof(s, a)],
  ['endProof', (s, a) => review.endProof(s, a)],
];
/** The ops on the studio as a whole, which name no client: Studio's alone, refused to a Client before anything is read. */
const STUDIO_WIDE: [string, (actor: Person | null) => Promise<unknown>][] = [
  ['addStudioPerson', (a) => review.addStudioPerson(a, { name: 'Oz', team: 'Studio' })],
  ['newStudioLink', (a) => review.newStudioLink(a, studio.id)],
  ['studioAccess', (a) => review.studioAccess(a)],
  ['setStudioAccess', (a) => review.setStudioAccess(a, 'open')],
  ['clientWait', (a) => review.clientWait(a, { slug: 'acme', host: 'acme.studio.test' })],
  ['setStudioHost', (a) => review.setStudioHost(a, 'studio.studio.test')],
  ['listClients', (a) => review.listClients(a)],
  ['startHandoff', (a) => review.startHandoff(a, { client: 'acme', project: null })],
  ['studioClient', (a) => review.studioClient(a, 'acme')],
  ['studioHostProven', (a) => review.studioHostProven(a)],
  ['studioHost', (a) => review.studioHost(a)],
  ['setPlan', (a) => review.setPlan(a, 'paid')],
  ['setBrand', (a) => review.setBrand(a, { name: 'Elsewhere' })],
  ['startStudioProof', (a) => review.startStudioProof(a)],
  ['endStudioProof', (a) => review.endStudioProof(a)],
  ['owner', (a) => review.owner(a)],
  ['setOwner', (a) => review.setOwner(a, studio.id)],
  ['openStudioPeople', (a) => review.openStudioPeople(a)],
  ['peekDevice', (a) => review.peekDevice(a, 'BCDFGHJK')],
  ['approveDevice', (a) => review.approveDevice(a, 'BCDFGHJK')],
  ['listDevices', (a) => review.listDevices(a)],
  ['revokeDevice', (a) => review.revokeDevice(a, 'nope')],
  [
    'setGithubHome',
    (a) => review.setGithubHome(a, { login: 'acme-studio', kind: 'user', create: false, team: null }),
  ],
  ['githubPending', (a) => review.githubPending(a)],
  ['githubDone', (a) => review.githubDone(a, ['nope'])],
  ['githubWaiting', (a) => review.githubWaiting(a)],
  ['githubHomeOf', (a) => review.githubHomeOf(a)],
  ['setGithub', (a) => review.setGithub(STUDIO_SITE, a, 'nope', 'max-example')],
];
/** The ops that name an id, whose answer to an unknown one is what out of scope must match. */
const BY_ID = new Set([
  'newLink',
  'signOutEverywhere',
  'revoke',
  'setAccess',
  'setEmail',
  'reply',
  'edit',
  'remove',
  'resolve',
  'retriage',
  'locate',
]);
const UNKNOWN: Ids = { person: 'nope', thread: 'nope', token: 'b'.repeat(43) };
/** The ops that take no actor, so the cross-client test cannot run them as client A’s person. */
const ACTORLESS = [
  'person',
  'sessionPerson',
  'peekLink',
  'useLink',
  'askCode',
  'useCode',
  // The gate's cap and the record of what the mail provider answered: studio-wide, by no person.
  'hit',
  'recordMail',
  'mailRecord',
  'audienceOf',
  'clientOfHost',
  'siteOfHost',
  'projectOf',
  'proofAnswer',
  'claimHandoff',
  'studioProofAnswer',
  // The actor's own role: it refuses nobody, and answers null for nobody signed in.
  'role',
  // The studio's name, for the first-sign-in tour: anyone signed in may read it, and nobody gets null.
  'studioName',
  // The studio's name and logo, which the sign-in pages show before anyone signs in.
  'brand',
  'logo',
  // The studio's own host, which a client's sign-in page links to before anyone signs in.
  'signInHost',
  // The actor's own name: it reaches nobody else's, so it has no client to cross.
  'renameSelf',
  // Whether a people answer carries usernames for the actor: it refuses nobody, and answers false for nobody signed in.
  'seesGithub',
  // A Mac asking to join, collecting its token by its secret, and each later call by its token (M3), and the store's mark.
  'startDevice',
  'collectDevice',
  'deviceActor',
  'studioId',
  // A presentation's own link, by its token, on its client's host.
  'deckLink',
  'opensDeck',
  // Whether a username is free for a person: read by add, change and join, by no person.
  'githubRefusal',
];

test('every op of the review service is in the cross-client test or named as having no actor', () => {
  const listed = [...OPS.map(([name]) => name), ...STUDIO_WIDE.map(([name]) => name), ...ACTORLESS].sort();
  assert.deepEqual(Object.keys(createReview(suiteKV())).sort(), listed);
});

test('every op from client A’s person on client B’s scope answers as an unknown id does, and changes nothing', async () => {
  let snapshot = '';
  review = createReview(
    suiteKV(live('acme'), (s) => {
      snapshot = JSON.stringify(s);
    }),
  );
  studio = (
    await review.addPerson(A, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  client = (await review.addPerson(A, studio, { name: 'Rae', team: 'Acme' })).person;
  const b = await bravo();
  const real: Ids = { person: b.bee.person.id, thread: b.thread.id, token: b.bee.token };
  for (const ids of [real, { ...real, thread: b.reply.id }, { ...real, person: studio.id }]) {
    for (const [name, op] of OPS) {
      const before = snapshot;
      const out = await outcome(op(B, client, ids));
      assert.equal(snapshot, before, `${name} wrote nothing`);
      // The same answer whether B holds anything or not.
      assert.deepEqual(out, await outcome(op(EMPTY, client, ids)), `${name}: B and an empty client`);
      if (BY_ID.has(name))
        assert.deepEqual(out, await outcome(op(B, studio, UNKNOWN)), `${name}: an unknown id`);
      if (name === 'locate') assert.deepEqual(out, { value: null });
      else assert.equal((out as { code?: string }).code, 'not_found', name);
    }
  }
  // B's things are all still there, for B.
  assert.equal((await review.listComments(B, b.bee.person, anchor.prototype)).length, 2);
  assert.equal((await review.peekLink(B, b.bee.token))?.id, b.bee.person.id);
});

test('internal space: a Client is in no scope of it, and every op there answers as an unknown id does, changing nothing', async () => {
  let snapshot = '';
  review = createReview(
    suiteKV(live('acme', INTERNAL_SPACE), (s) => {
      snapshot = JSON.stringify(s);
    }),
  );
  studio = (
    await review.addPerson(A, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  client = (await review.addPerson(A, studio, { name: 'Rae', team: 'Acme' })).person;
  const I: Scope = { client: INTERNAL_SPACE, project: 'site' };
  await review.addProject({ client: INTERNAL_SPACE }, studio, { slug: 'site', name: 'Studio site' });
  const thread = await review.add(I, studio, { body: 'For the studio', anchor });
  const ids: Ids = { person: studio.id, thread: thread.id, token: 'b'.repeat(43) };
  for (const [name, op] of OPS) {
    const before = snapshot;
    const out = await outcome(op(I, client, ids));
    assert.equal(snapshot, before, `${name} wrote nothing`);
    if (name === 'locate') assert.deepEqual(out, { value: null });
    else assert.equal((out as { code?: string }).code, 'not_found', name);
  }
});

/** The refusal's code an op answers, or null when it answers at all. */
const codeOf = async (p: Promise<unknown>) => {
  const out = await outcome(p);
  return 'code' in out ? out.code : null;
};

test('internal space: Studio starts and comments on its projects, and it has no people of its own, Client or Studio', async () => {
  review = createReview(suiteKV(live('acme', INTERNAL_SPACE)));
  studio = (
    await review.addPerson(A, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  const at: Scope = { client: INTERNAL_SPACE };
  await review.addProject(at, studio, { slug: 'site', name: 'Studio site' });
  const I = { ...at, project: 'site' };
  await review.startBuild(I, studio, 'c'.repeat(16));
  await review.setBuild(I, studio, 'c'.repeat(16));
  await review.add(I, studio, { body: 'Tighten the hero', anchor });
  assert.equal((await review.allComments(I, studio)).length, 1);
  // Its people are the studio's own, run on the studio's host: nobody is added to it or listed in it.
  for (const kind of ['client', 'studio'])
    assert.equal(
      await codeOf(review.addPerson(at, studio, { name: 'Oz', team: 'Studio', kind })),
      'forbidden',
    );
  assert.equal(await codeOf(review.listPeople(at, studio)), 'forbidden');
  // A Studio person reaches it; nobody else is ever signed in there.
  assert.equal((await review.sessionPerson(at, studio.id, studio.epoch))?.id, studio.id);
});

/** The ops on a client's record itself, which run while it is absent or archived: adding, reading, archiving, forgetting it. */
const ON_RECORD = new Set(['addClient', 'clientRecord', 'archiveClient', 'forgetClient']);

test('every op in a client archived, forgotten or never added answers as an unknown id, and writes nothing', async () => {
  let snapshot = '';
  review = createReview(
    suiteKV(undefined, (s) => {
      snapshot = JSON.stringify(s);
    }),
  );
  studio = await review.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  const b = await bravo();
  const real: Ids = { person: b.bee.person.id, thread: b.thread.id, token: b.bee.token };
  const dead = async (state: string) => {
    for (const ids of [real, UNKNOWN])
      for (const [name, op] of OPS.filter(([name]) => !ON_RECORD.has(name))) {
        const scope = state === 'never added' ? EMPTY : B;
        const before = snapshot;
        const out = await outcome(op(scope, studio, ids));
        assert.equal(snapshot, before, `${state}: ${name} wrote nothing`);
        if (name === 'locate') assert.deepEqual(out, { value: null }, `${state}: ${name}`);
        else assert.equal((out as { code?: string }).code, 'not_found', `${state}: ${name}`);
      }
  };
  await review.archiveClient(B, studio);
  await dead('archived');
  await review.forgetClient(B, studio);
  await dead('forgotten');
  await dead('never added');
});

test('a client added over keys an earlier client of its slug left starts clean, every kind of key', async () => {
  let seen: Snapshot = { hashes: {}, sets: {} };
  const kv = suiteKV(undefined, (s) => {
    seen = s;
  });
  const r = createReview(kv);
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  // An earlier acme with one of everything: people, a revocation, an epoch, links, a project and
  // its keys, keys of a project no record names, its own default access, a host proof under way.
  await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Old' });
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  await r.startBuild(A, ed, 'a'.repeat(16));
  await r.setBuild(A, ed, 'a'.repeat(16));
  const bob = await r.addPerson(A, ed, { name: 'Bob', team: 'Old' });
  const gone = await r.addPerson(A, ed, { name: 'Gone', team: 'Old' });
  await r.revoke(A, ed, gone.person.id);
  await r.signOutEverywhere(A, ed, bob.person.id);
  const spare = await r.newLink(A, ed, bob.person.id);
  const unlisted = { client: 'acme', project: 'atlas' };
  for (const at of [A, unlisted]) {
    await r.setAudience(at, ed, anchor.prototype, 'client');
    await r.add(at, bob.person, { body: 'Old note', anchor });
    await r.setControl(at, ed, { prototype: 'marked-only', kind: 'dial', id: 'Card/x', audience: 'client' });
  }
  await r.setDefaultAccess(A, ed, 'open');
  await r.startProof(A, ed);
  // The record goes and the keys stay, as if the archive had never swept them, or a write landed after it.
  await kv.hdel(keyOf('studio', 'clients'), 'acme');
  await kv.hdel(keyOf('studio', 'hosts'), 'acme.studio.test');
  await kv.hdel(keyOf('studio', 'claims'), 'client:acme');
  await kv.hdel(keyOf('studio', 'claims'), 'host:acme.studio.test');
  // And no index names what is left: no project list, no prototype set, no audiences.
  await kv.del(keyOf({ client: 'acme' }, 'projects'));
  for (const at of [A, unlisted]) {
    await kv.del(keyOf(at, 'prototypes'));
    await kv.del(keyOf(at, 'audiences'));
  }
  const left = (s: Snapshot) =>
    [
      ...Object.entries(s.hashes).filter(([, v]) => Object.keys(v).length),
      ...Object.entries(s.sets).filter(([, v]) => v.length),
    ]
      .map(([k]) => k)
      .filter((k) => k.startsWith('hub4:c:acme:'));
  assert.ok(left(seen).length >= 10, 'every kind of key is there to begin with');

  const fresh = await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'New' });
  assert.equal(fresh.access, null);
  // Nothing of the client is left, a project no record named included.
  assert.deepEqual(left(seen), []);
  assert.deepEqual(await r.listPeople(A, ed), [ed]);
  assert.equal(await r.useLink(A, bob.token), null);
  assert.equal(await r.useLink(A, spare.token), null);
  assert.equal(await r.sessionPerson(A, bob.person.id, 1), null);
  assert.equal(await r.person(A, gone.person.id), null);
  assert.deepEqual(await r.listProjects({ client: 'acme' }, ed), []);
  assert.equal(await r.projectOf(A), null);
  assert.equal(await r.defaultAccess(A, ed), '3m');
  assert.deepEqual(await kv.hgetall(keyOf({ client: 'acme' }, 'proof')), {});
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  await r.addProject({ client: 'acme' }, ed, { slug: 'atlas', name: 'Atlas' });
  assert.deepEqual(
    left(seen).filter((k) => k.includes(':p:')),
    [],
  );
  for (const at of [A, unlisted]) {
    assert.deepEqual(await r.listComments(at, ed, anchor.prototype), []);
    assert.equal(await r.audienceOf(at, anchor.prototype), 'internal');
    assert.deepEqual((await r.controlsOf(at, ed, 'marked-only')).dials, {});
    assert.equal((await r.add(at, ed, { body: 'New', anchor })).number, 1);
  }
});

test('the local store’s client, which has no record, runs every op as before, and no studio may add a client by its name', async () => {
  const kv = suiteKV();
  const r = createReview(kv);
  const SITE: Scope = { client: 'site', project: 'site' };
  const ed = (
    await r.addPerson(SITE, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  const rae = await r.addPerson(SITE, ed, { name: 'Rae', team: 'Acme' });
  assert.equal((await r.useLink(SITE, rae.token))?.name, 'Rae');
  assert.equal((await r.newLink(SITE, ed, rae.person.id)).person.id, rae.person.id);
  await r.setAudience(SITE, ed, anchor.prototype, 'client');
  const thread = await r.add(SITE, rae.person, { body: 'x', anchor });
  await r.reply(SITE, ed, { prototype: anchor.prototype, thread: thread.id, body: 'y' });
  await r.resolve(SITE, rae.person, { prototype: anchor.prototype, id: thread.id, resolved: true });
  assert.equal((await r.listComments(SITE, rae.person, anchor.prototype)).length, 2);
  assert.equal((await r.locate(SITE, ed, thread.id))?.prototype, anchor.prototype);
  // Its default access is the studio's, read and set.
  assert.equal(await r.setDefaultAccess(SITE, ed, 'open'), 'open');
  assert.equal(await r.studioAccess(ed), 'open');
  assert.equal(await r.defaultAccess(SITE, ed), 'open');
  assert.ok((await r.revoke(SITE, ed, rae.person.id)).revokedAt);
  assert.equal(await kv.hget(keyOf('studio', 'clients'), 'site'), null);
  await rejects(r.addClient(ed, { slug: 'site', host: 'site.studio.test', name: 'Site' }), 'invalid');
});

test('a session, a link and a person of client A are nobody on client B; Studio is someone on both', async () => {
  const bee = await review.addPerson(B, studio, { name: 'Bea', team: 'Bravo' });
  assert.equal(await review.person(B, client.id), null);
  assert.equal(await review.sessionPerson(B, client.id, 0), null);
  assert.equal(await review.peekLink(B, clientToken), null);
  assert.equal(await review.useLink(B, clientToken), null);
  assert.equal(await review.useLink(A, bee.token), null);
  // Refused elsewhere, the link still works once where it belongs.
  assert.equal((await review.useLink(A, clientToken))?.id, client.id);
  assert.equal((await review.useLink(B, bee.token))?.client, 'bravo');
  assert.ok(await review.sessionPerson(A, client.id, 0));
  // A Studio person and their link reach every client.
  const ed = await review.addPerson(A, studio, { name: 'Jo', team: 'Studio', kind: 'studio' });
  assert.equal(ed.person.client, null);
  assert.ok(await review.sessionPerson(B, studio.id, 0));
  assert.ok(await review.sessionPerson(EMPTY, studio.id, 0));
  assert.equal((await review.useLink(B, ed.token))?.id, ed.person.id);
  // People lists hold the scope's Clients and Studio, never another client's.
  const names = async (s: Scope) => (await review.listPeople(s, studio)).map((p) => p.name).sort();
  assert.deepEqual(await names(A), ['Ed', 'Jo', 'Rae']);
  assert.deepEqual(await names(B), ['Bea', 'Ed', 'Jo']);
  // Studio manages B's person from B's scope only.
  await rejects(review.revoke(A, studio, bee.person.id), 'not_found');
  assert.ok((await review.revoke(B, studio, bee.person.id)).revokedAt);
});

test('a project’s comments, numbers, marks and audiences are its own, the same slug elsewhere included', async () => {
  const A2: Scope = { client: 'acme', project: 'other' };
  for (const s of [B, A2]) await review.setAudience(s, studio, anchor.prototype, 'client');
  const a = await review.add(A, client, { body: 'A', anchor });
  const b = await review.add(B, studio, { body: 'B', anchor, audience: 'client' });
  const a2 = await review.add(A2, client, { body: 'A2', anchor });
  assert.deepEqual([a.number, b.number, a2.number], [1, 1, 1]);
  const bodies = async (s: Scope) =>
    (await review.listComments(s, studio, anchor.prototype)).map((c) => c.body);
  assert.deepEqual([await bodies(A), await bodies(B), await bodies(A2)], [['A'], ['B'], ['A2']]);
  await rejects(review.edit(A, studio, { prototype: anchor.prototype, id: b.id, body: 'x' }), 'not_found');
  assert.equal(await review.locate(A, studio, b.id), null);
  await review.setAudience(B, studio, anchor.prototype, 'internal');
  assert.equal(await review.audienceOf(A, anchor.prototype), 'client');
  assert.equal(await review.audienceOf(B, anchor.prototype), 'internal');
  await review.setControl(B, studio, {
    prototype: anchor.prototype,
    kind: 'variant',
    id: 'Lift',
    audience: 'client',
  });
  assert.deepEqual((await review.controlsOf(A, studio, anchor.prototype)).variants, []);
  assert.deepEqual((await review.controlsOf(B, studio, anchor.prototype)).variants, ['Lift']);
  // A client's default access length is its own.
  await review.setDefaultAccess(B, studio, 'open');
  assert.equal(await review.defaultAccess(A, studio), '3m');
});

test('every record lives under its own scope’s keys, and Studio’s under the studio’s', async () => {
  let seen: Snapshot = { hashes: {}, sets: {} };
  review = createReview(
    suiteKV(undefined, (s) => {
      seen = s;
    }),
  );
  await review.addClient({ ...studio, id: 'cli' }, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  const ed = (
    await review.addPerson(A, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  await review.addProject(A, ed, { slug: 'rebrand', name: 'Rebrand' });
  const rae = (await review.addPerson(A, ed, { name: 'Rae', team: 'Acme' })).person;
  await review.setAudience(A, ed, anchor.prototype, 'client');
  await review.add(A, rae, { body: 'x', anchor });
  await review.setControl(A, ed, {
    prototype: anchor.prototype,
    kind: 'dial',
    id: 'Card/x',
    audience: 'client',
  });
  await review.setDefaultAccess(A, ed, '6m');
  await review.revoke(A, ed, rae.id);
  assert.deepEqual(Object.keys(seen.hashes).sort(), [
    'hub4:c:acme:epochs',
    'hub4:c:acme:links',
    'hub4:c:acme:p:rebrand:audiences',
    'hub4:c:acme:p:rebrand:comments:sample-list',
    'hub4:c:acme:p:rebrand:controls:sample-list',
    'hub4:c:acme:p:rebrand:counters',
    'hub4:c:acme:people',
    'hub4:c:acme:projects',
    'hub4:c:acme:revoked',
    'hub4:claims',
    'hub4:clients',
    'hub4:hosts',
    'hub4:studio:links',
    'hub4:studio:people',
  ]);
  assert.deepEqual(Object.keys(seen.sets), ['hub4:c:acme:p:rebrand:prototypes']);
  // A client's default access lives on its record.
  assert.equal(JSON.parse(seen.hashes['hub4:clients'].acme).access, '6m');
  // The client is where the records are, never a field in the profile.
  assert.equal('client' in JSON.parse(seen.hashes['hub4:c:acme:people'][rae.id]), false);
});

test('a profile stored at the wrong home is no person: a Client with the studio, Studio with a client', async () => {
  const kv = suiteKV(LIVE);
  const r = createReview(kv);
  const rae = (await r.addPerson(A, studio, { name: 'Rae', team: 'Acme' })).person;
  const profile = JSON.parse((await kv.hget(keyOf(A, 'people'), rae.id)) ?? '{}');
  await kv.hset(keyOf('studio', 'people'), 'moved', JSON.stringify({ ...profile, id: 'moved' }));
  await kv.hset(keyOf(A, 'people'), 'boss', JSON.stringify({ ...profile, id: 'boss', kind: 'studio' }));
  for (const id of ['moved', 'boss']) {
    assert.equal(await r.person(A, id), null, id);
    assert.equal(await r.sessionPerson(A, id, 0), null, id);
  }
  assert.deepEqual(
    (await r.listPeople(A, studio)).map((p) => p.id),
    [rae.id],
  );
});

test('a host names its client while the client is live and its records agree; anything else is no client', async () => {
  review = createReview(suiteKV());
  const acme = await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  assert.deepEqual(acme, {
    slug: 'acme',
    host: 'acme.studio.test',
    name: 'Acme',
    access: null,
    createdAt: acme.createdAt,
    archivedAt: null,
    provenAt: null,
  });
  assert.equal((await review.clientOfHost('acme.studio.test'))?.slug, 'acme');
  assert.equal((await review.clientOfHost('ACME.studio.test:443'))?.slug, 'acme');
  for (const host of ['', 'nope.studio.test', 'studio.test', 'acme.studio.test.evil', 'a b'])
    assert.equal(await review.clientOfHost(host), null, host);
  // A host table entry the client's own record does not agree with, or an archived client, is no client.
  const kv = suiteKV();
  const r = createReview(kv);
  await r.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await kv.hset(keyOf('studio', 'hosts'), 'alias.studio.test', 'acme');
  await kv.hset(keyOf('studio', 'hosts'), 'odd.studio.test', 'ACME:x');
  assert.equal(await r.clientOfHost('alias.studio.test'), null);
  assert.equal(await r.clientOfHost('odd.studio.test'), null);
  const stored = JSON.parse((await kv.hget(keyOf('studio', 'clients'), 'acme')) ?? '{}');
  await kv.hset(keyOf('studio', 'clients'), 'acme', JSON.stringify({ ...stored, archivedAt: 'then' }));
  assert.equal(await r.clientOfHost('acme.studio.test'), null);
  await kv.hset(keyOf('studio', 'clients'), 'acme', 'not json');
  assert.equal(await r.clientOfHost('acme.studio.test'), null);
});

test('a client is Studio’s to add, with a slug and a host nobody has, and never a name the studio keeps', async () => {
  review = createReview(suiteKV());
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await rejects(review.addClient(studio, { slug: 'acme', host: 'other.studio.test', name: 'A' }), 'invalid');
  await rejects(review.addClient(studio, { slug: 'other', host: 'acme.studio.test', name: 'A' }), 'invalid');
  for (const slug of ['studio', 'www', 'api', 'site', 'Acme', 'a:b', ''])
    await rejects(
      review.addClient(studio, { slug, host: `x${slug.length}.studio.test`, name: 'X' }),
      'invalid',
    );
  for (const host of ['ACME2.studio.test', 'nodot', 'a b.test', 5])
    await rejects(review.addClient(studio, { slug: 'acme-two', host, name: 'X' }), 'invalid');
  await rejects(review.addClient(client, { slug: 'acme', host: 'z.studio.test', name: 'X' }), 'forbidden');
  await rejects(review.addClient(null, { slug: 'zeta', host: 'z.studio.test', name: 'X' }), 'unauthorized');
});

test('a project is its client’s: listed with a build, opened only from its own client', async () => {
  review = createReview(suiteKV());
  const acme = { client: 'acme' };
  await rejects(review.addProject(acme, studio, { slug: 'rebrand', name: 'Rebrand' }), 'not_found');
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  const made = await review.addProject(acme, studio, { slug: 'rebrand', name: 'Rebrand' });
  assert.deepEqual(made, {
    slug: 'rebrand',
    client: 'acme',
    name: 'Rebrand',
    build: null,
    createdAt: made.createdAt,
    createdBy: { id: studio.id, name: studio.name, team: studio.team },
    repo: null,
  });
  await review.addProject(acme, studio, { slug: 'atlas', name: 'Atlas' });
  await rejects(review.addProject(acme, studio, { slug: 'rebrand', name: 'Again' }), 'invalid');
  for (const slug of [
    'invite',
    'api',
    '_gate',
    '_p',
    '_deck',
    'assets',
    'guide',
    'index.html',
    'favicon.svg',
    'A',
  ])
    await rejects(review.addProject(acme, studio, { slug, name: 'X' }), 'invalid');
  await rejects(review.addProject(acme, client, { slug: 'mine', name: 'X' }), 'forbidden');
  // Nothing is listed until it has a build; then by name.
  assert.deepEqual(await review.listProjects(acme, client), []);
  await rejects(review.startBuild(A, studio, '1'), 'invalid');
  await rejects(review.setBuild(A, studio, '1'), 'invalid');
  await rejects(review.startBuild(A, studio, 'B'.repeat(16)), 'invalid');
  await rejects(review.setBuild(A, studio, 'B'.repeat(16)), 'invalid');
  await rejects(review.startBuild({ client: 'acme', project: 'gone' }, studio, 'a'.repeat(16)), 'not_found');
  await rejects(review.setBuild({ client: 'acme', project: 'gone' }, studio, 'a'.repeat(16)), 'not_found');
  await rejects(review.startBuild(A, client, 'a'.repeat(16)), 'forbidden');
  await rejects(review.setBuild(A, client, 'a'.repeat(16)), 'forbidden');
  await review.startBuild(A, studio, 'a'.repeat(16));
  assert.equal((await review.setBuild(A, studio, 'a'.repeat(16))).build, 'a'.repeat(16));
  await review.startBuild({ client: 'acme', project: 'atlas' }, studio, 'b'.repeat(16));
  await review.setBuild({ client: 'acme', project: 'atlas' }, studio, 'b'.repeat(16));
  assert.deepEqual(
    (await review.listProjects(acme, client)).map((p) => p.slug),
    ['atlas', 'rebrand'],
  );
  await rejects(review.listProjects(acme, null), 'unauthorized');
  // Another client has none of them, by any name.
  assert.equal((await review.projectOf(A))?.build, 'a'.repeat(16));
  for (const scope of [
    { client: 'bravo', project: 'rebrand' },
    { client: 'acme', project: 'gone' },
    { client: 'acme', project: 'a:b' },
    { client: 'acme' },
    { client: 'studio', project: 'rebrand' },
  ])
    assert.equal(await review.projectOf(scope), null, JSON.stringify(scope));
});

test('a Client is refused every studio-wide op, and a signed-out caller is unauthorized, with nothing written', async () => {
  let snapshot = '';
  review = createReview(
    suiteKV(LIVE, (x) => {
      snapshot = JSON.stringify(x);
    }),
  );
  studio = await review.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  client = (await review.addPerson(A, studio, { name: 'Rae', team: 'Acme' })).person;
  for (const [name, op] of STUDIO_WIDE) {
    const before = snapshot;
    assert.equal(((await outcome(op(client))) as { code?: string }).code, 'forbidden', name);
    assert.equal(((await outcome(op(null))) as { code?: string }).code, 'unauthorized', name);
    assert.equal(snapshot, before, `${name} wrote nothing`);
  }
});

test('a Studio person added studio-wide reaches every client, and each of their links signs in once', async () => {
  const jo = await review.addStudioPerson(studio, { name: 'Jo', team: 'Studio', kind: 'client' });
  assert.equal(jo.kind, 'studio');
  assert.equal(jo.client, null);
  assert.equal(jo.accessEndsAt, null);
  const onA = await review.newStudioLink(studio, jo.id);
  const onB = await review.newStudioLink(studio, jo.id);
  // Two links, one per client host: neither cancels the other, and each works once.
  assert.equal((await review.useLink(A, onA.token))?.id, jo.id);
  assert.equal((await review.useLink(B, onB.token))?.id, jo.id);
  assert.equal(await review.useLink(B, onB.token), null);
  assert.equal(await review.useLink(A, onA.token), null);
  await rejects(review.newStudioLink(studio, client.id), 'not_found');
  await rejects(review.newStudioLink(studio, 'nope'), 'not_found');
  await review.revoke(A, studio, jo.id);
  await rejects(review.newStudioLink(studio, jo.id), 'invalid');
});

test('access resolves the person’s own, then the client’s, then the studio’s, then 3m (S13)', async () => {
  // The day each new person's access ends; the clock starts at 2030-01-01.
  const ends = async (input: Record<string, unknown>, scope: Scope = A) =>
    (await review.addPerson(scope, studio, { team: 'Acme', ...input })).person.accessEndsAt?.slice(0, 10) ??
    null;
  assert.equal(await review.studioAccess(studio), '3m');
  assert.equal(await review.defaultAccess(A, studio), '3m');
  assert.equal(await ends({ name: 'P' }), '2030-04-01');
  assert.equal(await review.setStudioAccess(studio, '6m'), '6m');
  assert.equal(await review.defaultAccess(A, studio), '6m');
  assert.equal(await ends({ name: 'P2' }), '2030-07-01');
  assert.equal((await review.setClientAccess(A, studio, 'open')).access, 'open');
  assert.equal(await review.defaultAccess(A, studio), 'open');
  assert.equal(await ends({ name: 'Q' }), null);
  // Another client without its own takes the studio's.
  assert.equal(await review.defaultAccess(B, studio), '6m');
  assert.equal(await ends({ name: 'Bo', team: 'Bravo' }, B), '2030-07-01');
  // The person's own length wins over both, and Studio stays open-ended.
  assert.equal(await ends({ name: 'R', access: '3m' }), '2030-04-01');
  assert.equal(await ends({ name: 'S', team: 'Studio', kind: 'studio' }), null);
  // null hands it back to the studio's; anything else is refused.
  assert.equal((await review.setClientAccess(A, studio, null)).access, null);
  assert.equal(await review.defaultAccess(A, studio), '6m');
  await rejects(review.setClientAccess(A, studio, '9m'), 'invalid');
  await rejects(review.setClientAccess({ client: 'nobody' }, studio, '6m'), 'not_found');
  await rejects(review.setClientAccess(A, client, '6m'), 'forbidden');
  assert.equal((await review.clientRecord(A, studio)).access, null);
});

test('the People tab’s default access reads and sets the same value: the client’s on its host, the studio’s in the local store', async () => {
  await review.setStudioAccess(studio, '6m');
  assert.equal(await review.defaultAccess(A, studio), '6m');
  // Set on the client's scope, it is the client's own: what defaultAccess reads there, and no other client's.
  assert.equal(await review.setDefaultAccess(A, studio, 'open'), 'open');
  assert.equal(await review.defaultAccess(A, studio), 'open');
  assert.equal((await review.clientRecord(A, studio)).access, 'open');
  assert.equal(await review.studioAccess(studio), '6m');
  assert.equal(await review.defaultAccess(B, studio), '6m');
  // A new Client of the client gets it.
  const p = await review.addPerson(A, studio, { name: 'Q', team: 'Acme' });
  assert.equal(p.person.accessEndsAt, null);
  // A scope with no client record (the local store's) reads and sets the studio's.
  const SITE = { client: 'site', project: 'site' };
  assert.equal(await review.setDefaultAccess(SITE, studio, '3m'), '3m');
  assert.equal(await review.defaultAccess(SITE, studio), '3m');
  assert.equal(await review.studioAccess(studio), '3m');
  assert.equal(await review.defaultAccess(A, studio), 'open');
  // Only a Studio person sets it.
  await rejects(review.setDefaultAccess(A, client, '3m'), 'forbidden');
  assert.equal(await review.defaultAccess(A, studio), 'open');
});

test('of two adds at once, one gets the slug and one the host; the other is refused and holds nothing', async () => {
  review = createReview(suiteKV());
  const make = (slug: string, host: string) => outcome(review.addClient(studio, { slug, host, name: slug }));
  const sameSlug = await Promise.all([make('acme', 'one.studio.test'), make('acme', 'two.studio.test')]);
  assert.equal(sameSlug.filter((o) => 'value' in o).length, 1);
  const sameHost = await Promise.all([make('bravo', 'b.studio.test'), make('charlie', 'b.studio.test')]);
  assert.equal(sameHost.filter((o) => 'value' in o).length, 1);
  // The loser's slug or host was let go: it can be added again with a free one.
  const lostHost = sameSlug.find((o) => 'code' in o)
    ? (sameSlug.find((o) => 'value' in o) as { value: { host: string } }).value.host
    : '';
  const freeHost = lostHost === 'one.studio.test' ? 'two.studio.test' : 'one.studio.test';
  const lostSlug =
    (sameHost.find((o) => 'value' in o) as { value: { slug: string } }).value.slug === 'bravo'
      ? 'charlie'
      : 'bravo';
  assert.equal(
    (await review.addClient(studio, { slug: lostSlug, host: freeHost, name: 'X' })).host,
    freeHost,
  );
});

test('archiving a client removes every key it has, so the slug and host start clean when added again', async () => {
  const kv = suiteKV();
  const tick = () => {
    clock += 1000;
    return new Date(clock);
  };
  const r = createReview(kv, { now: tick });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  const acme = await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await r.addClient(ed, { slug: 'bravo', host: 'bravo.studio.test', name: 'Bravo' });
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  await r.startBuild(A, ed, 'a'.repeat(16));
  await r.setBuild(A, ed, 'a'.repeat(16));
  const rae = await r.addPerson(A, ed, { name: 'Rae', team: 'Acme' });
  await r.setAudience(A, ed, anchor.prototype, 'client');
  await r.add(A, rae.person, { body: 'x', anchor });
  await r.setControl(A, ed, { prototype: 'marked-only', kind: 'dial', id: 'Card/x', audience: 'client' });
  await r.setAudience(A, ed, 'shared-only', 'client');
  await r.setClientAccess(A, ed, 'open');
  await r.startProof(A, ed);
  const bravoPerson = await r.addPerson(B, ed, { name: 'Bea', team: 'Bravo' });
  const before = await Promise.all([kv.hgetall(keyOf('studio', 'people')), kv.hgetall(keyOf(B, 'people'))]);

  const archived = await r.archiveClient(A, ed);
  assert.deepEqual(archived, {
    client: { ...acme, access: 'open', archivedAt: archived?.client.archivedAt },
    ownHost: true,
  });
  assert.ok(archived?.client.archivedAt);
  assert.equal(await r.clientOfHost('acme.studio.test'), null);
  const acmeKeys = [
    keyOf(A, 'people'),
    keyOf(A, 'links'),
    keyOf({ client: 'acme' }, 'projects'),
    keyOf(A, 'audiences'),
    keyOf(A, 'counters'),
    keyOf(A, 'comments', anchor.prototype),
    keyOf(A, 'controls', 'marked-only'),
    keyOf({ client: 'acme' }, 'proof'),
  ];
  for (const key of acmeKeys) assert.deepEqual(await kv.hgetall(key), {}, key);
  assert.deepEqual(await kv.smembers(keyOf(A, 'prototypes')), []);
  // The record stays, archived and naming its host, until forgetClient: run again, it still knows the host.
  assert.equal((await r.archiveClient(A, ed))?.client.host, 'acme.studio.test');
  await rejects(r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' }), 'invalid');
  await r.forgetClient(A, ed);
  assert.equal(await kv.hget(keyOf('studio', 'claims'), 'client:acme'), null);
  assert.equal(await kv.hget(keyOf('studio', 'claims'), 'host:acme.studio.test'), null);
  // Nothing of the studio's or another client's went with it.
  assert.deepEqual(
    await Promise.all([kv.hgetall(keyOf('studio', 'people')), kv.hgetall(keyOf(B, 'people'))]),
    before,
  );
  assert.equal((await r.clientOfHost('bravo.studio.test'))?.slug, 'bravo');
  assert.equal((await r.useLink(B, bravoPerson.token))?.name, 'Bea');
  // Running it again finds nothing and is no error.
  assert.equal(await r.archiveClient(A, ed), null);
  await r.forgetClient(A, ed);
  // Until every gate's cached answer for the host has run out, neither the slug nor the host comes back.
  assert.ok((await r.clientWait(ed, { slug: 'acme', host: 'elsewhere.studio.test' })) > 60);
  assert.ok((await r.clientWait(ed, { slug: 'other', host: 'acme.studio.test' })) > 60);
  assert.equal(await r.clientWait(ed, { slug: 'other', host: 'elsewhere.studio.test' }), 0);
  for (const input of [
    { slug: 'acme', host: 'acme.studio.test' },
    { slug: 'acme', host: 'elsewhere.studio.test' },
    { slug: 'other', host: 'acme.studio.test' },
  ])
    await assert.rejects(r.addClient(ed, { ...input, name: 'X' }), (e: ReviewError) => {
      assert.match(e.message, /archived moments ago: add it again in \d+ seconds/);
      return true;
    });
  // A refused add holds nothing: no record, and no claim on the slug or host.
  assert.equal(await r.clientOfHost('elsewhere.studio.test'), null);
  assert.equal(await kv.hget(keyOf('studio', 'clients'), 'other'), null);
  assert.equal(await kv.hget(keyOf('studio', 'claims'), 'client:other'), null);
  clock += REUSE_SECONDS * 1000;
  assert.equal(await r.clientWait(ed, { slug: 'acme', host: 'acme.studio.test' }), 0);

  // The slug and host again: a new client, with no person, project, comment or access of the old one.
  const again = await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  assert.notEqual(again.createdAt, acme.createdAt);
  assert.equal(again.access, null);
  assert.equal(await r.useLink(A, rae.token), null);
  assert.equal(await r.sessionPerson(A, rae.person.id, 0), null);
  assert.deepEqual(await r.listProjects({ client: 'acme' }, ed), []);
  assert.equal(await r.projectOf(A), null);
  assert.deepEqual(await r.listComments(A, ed, anchor.prototype), []);
  assert.equal(await r.audienceOf(A, 'shared-only'), 'internal');
  await rejects(r.archiveClient(A, rae.person), 'forbidden');
});

test('an archive keeps a host another client has, and frees a slug or host whose add stopped part way', async () => {
  const kv = suiteKV();
  let now = Date.parse('2030-01-01T00:00:00Z');
  const r = createReview(kv, { now: () => new Date(now) });
  const record = (slug: string, host: string) =>
    kv.hset(
      keyOf('studio', 'clients'),
      slug,
      JSON.stringify({
        slug,
        host,
        name: slug,
        access: null,
        createdAt: 'x',
        archivedAt: null,
        provenAt: null,
      }),
    );
  const claims = keyOf('studio', 'claims');
  await r.addClient(studio, { slug: 'bravo', host: 'shared.studio.test', name: 'Bravo' });
  // A client record whose host the table gives to another: archiving it leaves that host alone.
  await record('acme', 'shared.studio.test');
  assert.equal((await r.archiveClient({ client: 'acme' }, studio))?.ownHost, false);
  await r.forgetClient({ client: 'acme' }, studio);
  assert.equal((await r.clientOfHost('shared.studio.test'))?.slug, 'bravo');
  assert.equal(await kv.hget(claims, 'host:shared.studio.test'), '1');
  // Nor a host a live client's record names, though no host entry serves it yet: an add under way.
  await record('carol', 'open.studio.test');
  await kv.hincrby(claims, 'host:open.studio.test', 1);
  await record('dave', 'open.studio.test');
  assert.equal((await r.archiveClient({ client: 'dave' }, studio))?.ownHost, false);
  await r.forgetClient({ client: 'dave' }, studio);
  assert.equal(await kv.hget(claims, 'host:open.studio.test'), '1');
  // A slug claimed by an add that never wrote its record is refused until it is archived.
  await kv.hincrby(claims, 'client:zeta', 1);
  await rejects(r.addClient(studio, { slug: 'zeta', host: 'z.studio.test', name: 'Z' }), 'invalid');
  assert.equal(await r.archiveClient({ client: 'zeta' }, studio), null);
  await r.forgetClient({ client: 'zeta' }, studio);
  assert.equal((await r.addClient(studio, { slug: 'zeta', host: 'z.studio.test', name: 'Z' })).slug, 'zeta');
  // An add that stopped after its claims and before its host entry: the host answers "already serves"
  // for every other slug, until the stopped one is archived, which frees the host as well as the slug.
  await kv.hincrby(claims, 'client:yara', 1);
  await record('yara', 'y.studio.test');
  await kv.hincrby(claims, 'host:y.studio.test', 1);
  await rejects(r.addClient(studio, { slug: 'other', host: 'y.studio.test', name: 'O' }), 'invalid');
  assert.equal((await r.archiveClient({ client: 'yara' }, studio))?.ownHost, true);
  await r.forgetClient({ client: 'yara' }, studio);
  assert.equal(await kv.hget(claims, 'host:y.studio.test'), null);
  assert.equal(await kv.hget(claims, 'client:yara'), null);
  now += REUSE_SECONDS * 1000;
  assert.equal(
    (await r.addClient(studio, { slug: 'other', host: 'y.studio.test', name: 'O' })).host,
    'y.studio.test',
  );
  assert.equal((await r.addClient(studio, { slug: 'yara', host: 'y2.studio.test', name: 'Y' })).slug, 'yara');
  // forgetClient refuses a client that is not archived.
  await rejects(r.forgetClient({ client: 'bravo' }, studio), 'invalid');
  assert.equal((await r.clientOfHost('shared.studio.test'))?.slug, 'bravo');
});

test('a host proof is Studio’s to start and end, answers only its own ask in its own client, and keeps no ask', async () => {
  const kv = suiteKV();
  const r = createReview(kv);
  await r.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await r.addClient(studio, { slug: 'bravo', host: 'bravo.studio.test', name: 'Bravo' });
  await rejects(r.startProof({ client: 'zeta' }, studio), 'not_found');
  const rae = await r.addPerson(A, studio, { name: 'Rae', team: 'Acme' });
  await rejects(r.startProof(A, rae.person), 'forbidden');
  await rejects(r.startProof(A, null), 'unauthorized');
  const { ask, answer } = await r.startProof(A, studio);
  assert.match(ask, /^[\w-]{43}$/);
  assert.notEqual(ask, answer);
  assert.equal(await r.proofAnswer(A, ask), answer);
  // The store holds the ask's hash, never the ask.
  assert.doesNotMatch(JSON.stringify(await kv.hgetall(keyOf(A, 'proof'))), new RegExp(ask));
  for (const [scope, given] of [
    [B, ask],
    [A, answer],
    [A, 'x'.repeat(43)],
    [A, 'short'],
    [{ client: 'site' }, ask],
  ] as const)
    assert.equal(await r.proofAnswer(scope, given), null, `${scope.client} ${given}`);
  await rejects(r.endProof(A, rae.person), 'forbidden');
  // Started, the client is still being added; ended, it is marked proven, once.
  assert.equal((await r.clientRecord(A, studio)).provenAt, null);
  const proven = await r.endProof(A, studio);
  assert.ok(proven.provenAt);
  assert.equal(await r.proofAnswer(A, ask), null);
  assert.deepEqual(await r.clientRecord(A, studio), proven);
  assert.deepEqual(await r.endProof(A, studio), proven);
  assert.equal((await r.clientRecord(B, studio)).provenAt, null);
});

/**
 * A store that holds the next write to a comments key back until it is let
 * go: a request that passed the live check before an archive, and lands after
 * the archive swept the project list, the prototype set and the audiences.
 */
function holdingKV(kv: KV) {
  let armed = false;
  let reached = () => {};
  let go = () => {};
  const waiting = new Promise<void>((r) => {
    reached = r;
  });
  const released = new Promise<void>((r) => {
    go = r;
  });
  const held: KV = {
    ...kv,
    hset: async (key, field, value) => {
      if (armed && key.includes(':comments:')) {
        armed = false;
        reached();
        await released;
      }
      return kv.hset(key, field, value);
    },
  };
  return {
    kv: held,
    arm: () => {
      armed = true;
    },
    waiting,
    release: () => go(),
  };
}

for (const lands of ['during the archive', 'after the forget'] as const)
  test(`a write that passed the live check before an archive and lands ${lands} is gone before the slug is a client again`, async () => {
    let at = Date.parse('2030-01-01T00:00:00Z');
    const deps = {
      now: () => {
        at += 1000;
        return new Date(at);
      },
    };
    const kv = suiteKV();
    const held = holdingKV(kv);
    const site = createReview(held.kv, deps);
    const cli = createReview(kv, deps);
    const ed = await cli.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
    const company = async (name: string) => {
      await cli.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name });
      await cli.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
      await cli.startBuild(A, ed, 'a'.repeat(16));
      await cli.setBuild(A, ed, 'a'.repeat(16));
      await cli.setAudience(A, ed, anchor.prototype, 'client');
      return (await cli.addPerson(A, ed, { name: `${name} person`, team: name })).person;
    };
    const rae = await company('Old Co');
    const thread = await cli.add(A, rae, { body: 'Old Co plan', anchor });
    // Rae resolves her thread: the live check passes, and the write is held.
    held.arm();
    const resolving = site.resolve(A, rae, { prototype: anchor.prototype, id: thread.id, resolved: true });
    await held.waiting;
    await cli.archiveClient({ client: 'acme' }, ed);
    if (lands === 'during the archive') {
      held.release();
      await resolving;
    }
    await cli.forgetClient({ client: 'acme' }, ed);
    if (lands === 'after the forget') {
      held.release();
      await resolving;
    }
    const comments = keyOf(A, 'comments', anchor.prototype);
    assert.equal(Object.keys(await kv.hgetall(comments)).length, lands === 'during the archive' ? 0 : 1);
    assert.deepEqual(await kv.smembers(keyOf(A, 'prototypes')), [], 'no index names the write');

    // After the hold, the slug, the project and the client-facing prototype, for another company.
    at += REUSE_SECONDS * 1000;
    const zed = await company('New Co');
    assert.deepEqual(await kv.hgetall(comments), {});
    assert.deepEqual(await cli.listComments(A, zed, anchor.prototype), []);
    assert.deepEqual(await cli.allComments(A, ed), []);
  });

test('a sweep reaches its own scope’s keys only: never acme-two’s, a sibling project’s, the studio’s or the directory’s', async () => {
  let at = Date.parse('2030-01-01T00:00:00Z');
  let seen: Snapshot = { hashes: {}, sets: {} };
  const kv = suiteKV(undefined, (s) => {
    seen = s;
  });
  const r = createReview(kv, {
    now: () => {
      at += 1000;
      return new Date(at);
    },
  });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  await r.setStudioAccess(ed, '6m');
  await kv.hset(keyOf('studio', 'mark'), 'id', 'studio-one');
  const PROJECTS = ['rebrand', 'rebrand-two'];
  const fill = async (slug: string) => {
    await r.addClient(ed, { slug, host: `${slug}.studio.test`, name: slug });
    const person = (await r.addPerson({ client: slug }, ed, { name: 'Rae', team: slug })).person;
    for (const project of PROJECTS) {
      const scope = { client: slug, project };
      await r.addProject({ client: slug }, ed, { slug: project, name: project });
      await r.setAudience(scope, ed, anchor.prototype, 'client');
      await r.add(scope, person, { body: `${slug} ${project}`, anchor });
      await r.setControl(scope, ed, {
        prototype: anchor.prototype,
        kind: 'dial',
        id: 'Card/x',
        audience: 'client',
      });
    }
    return person;
  };
  await fill('acme');
  await fill('acme-two');
  await r.startProof({ client: 'acme-two' }, ed);
  // Everything outside acme's own prefix, but the directory's acme fields, which archive and add rewrite.
  const outside = () =>
    JSON.stringify(
      Object.entries({ ...seen.hashes, ...seen.sets })
        .filter(([k]) => !k.startsWith('hub4:c:acme:'))
        .map(([k, v]) => [
          k,
          Array.isArray(v)
            ? v
            : Object.entries(v).filter(
                ([f]) => !['acme', 'client:acme', 'host:acme.studio.test', 'acme.studio.test'].includes(f),
              ),
        ])
        .filter(([, v]) => v.length),
    );
  const before = outside();
  assert.match(before, /hub4:c:acme-two:p:rebrand:comments:sample-list/);

  await r.archiveClient({ client: 'acme' }, ed);
  await r.forgetClient({ client: 'acme' }, ed);
  at += REUSE_SECONDS * 1000;
  await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'New' });
  assert.equal(outside(), before);
  assert.deepEqual(
    Object.keys(seen.hashes).filter(
      (k) => k.startsWith('hub4:c:acme:') && Object.keys(seen.hashes[k]).length,
    ),
    [],
  );
  assert.equal((await r.clientOfHost('acme-two.studio.test'))?.slug, 'acme-two');
  assert.equal(await r.studioAccess(ed), '6m');
  assert.equal(await kv.hget(keyOf('studio', 'mark'), 'id'), 'studio-one');

  // A project added sweeps its own prefix: never its client's other projects, rebrand-two beside rebrand.
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand-two', name: 'Two' });
  const zed = (await r.addPerson(A, ed, { name: 'Zed', team: 'New' })).person;
  const two = { client: 'acme', project: 'rebrand-two' };
  await r.setAudience(two, ed, anchor.prototype, 'client');
  await r.add(two, zed, { body: 'kept', anchor });
  await kv.hset(keyOf(A, 'comments', anchor.prototype), 'stray', '{}');
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  assert.deepEqual(await kv.hgetall(keyOf(A, 'comments', anchor.prototype)), {});
  assert.deepEqual(
    (await r.listComments(two, zed, anchor.prototype)).map((c) => c.body),
    ['kept'],
  );
  assert.deepEqual((await r.listPeople(A, ed)).map((p) => p.name).sort(), ['Ed', 'Zed']);
  assert.equal(outside(), before);
});

test('the local store is never swept: archive and forget of its client change nothing, and a project added in it deletes nothing', async () => {
  let snapshot = '';
  const kv = suiteKV(undefined, (s) => {
    snapshot = JSON.stringify(s);
  });
  const r = createReview(kv);
  const SITE: Scope = { client: 'site', project: 'site' };
  const ed = (
    await r.addPerson(SITE, { ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio', kind: 'studio' })
  ).person;
  const rae = await r.addPerson(SITE, ed, { name: 'Rae', team: 'Acme' });
  await r.setAudience(SITE, ed, anchor.prototype, 'client');
  await r.add(SITE, rae.person, { body: 'kept', anchor });
  const before = snapshot;
  assert.match(before, /hub4:c:site:p:site:comments:sample-list/);
  await rejects(r.archiveClient({ client: 'site' }, ed), 'not_found');
  await rejects(r.forgetClient(SITE, ed), 'not_found');
  for (const slug of ['site', 'other'])
    await assert.rejects(r.addProject({ client: 'site' }, ed, { slug, name: slug }), /local store/);
  assert.equal(snapshot, before);
  assert.deepEqual(
    (await r.listComments(SITE, rae.person, anchor.prototype)).map((c) => c.body),
    ['kept'],
  );
  assert.equal(await r.audienceOf(SITE, anchor.prototype), 'client');
});

test('a client default set while the client’s record goes is refused, and never lands as the studio’s', async () => {
  const kv = suiteKV();
  const r = createReview(kv);
  await r.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  // The record is there for the live check, and gone by the time the default is written: a forget landed between.
  let reads = 0;
  const racing: KV = {
    ...kv,
    hget: async (key, field) =>
      key === keyOf('studio', 'clients') && field === 'acme' && reads++ > 0 ? null : kv.hget(key, field),
  };
  await rejects(createReview(racing).setDefaultAccess(A, studio, 'open'), 'not_found');
  assert.equal(await kv.hget(keyOf('studio', 'settings'), 'access'), null);
  assert.equal(await r.studioAccess(studio), '3m');
  assert.equal((await r.clientRecord(A, studio)).access, null);
});

test('a project points only at a build started for it, never one started before the live one, and pruning never forgets the live one', async () => {
  const acme = { client: 'acme' };
  await review.addProject(acme, studio, { slug: 'rebrand', name: 'Rebrand' });
  const [first, slow, fast] = ['1', '2', '3'].map((d) => d.repeat(16));
  // Not started for this project: refused.
  await rejects(review.setBuild(A, studio, first), 'invalid');
  for (const b of [first, slow, fast]) await review.startBuild(A, studio, b);
  // An id is started once.
  await rejects(review.startBuild(A, studio, first), 'invalid');
  await review.setBuild(A, studio, first);
  // The share started last goes live first; the one started before it then can never.
  await review.setBuild(A, studio, fast);
  await rejects(review.setBuild(A, studio, slow), 'invalid');
  assert.equal((await review.projectOf(A))?.build, fast);
  // The same build again is no move back.
  assert.equal((await review.setBuild(A, studio, fast)).build, fast);
  assert.deepEqual(await review.buildsOf(A, studio), {
    live: fast,
    builds: [
      { build: first, n: 1, live: true },
      { build: slow, n: 2, live: false },
      { build: fast, n: 3, live: true },
    ],
  });
  await review.forgetBuilds(A, studio, [first, slow, fast]);
  assert.deepEqual((await review.buildsOf(A, studio)).builds, [{ build: fast, n: 3, live: true }]);
  // A build of another project, or of this one before it was made again, is none of its own.
  await review.addProject(acme, studio, { slug: 'atlas', name: 'Atlas' });
  await rejects(review.setBuild({ client: 'acme', project: 'atlas' }, studio, fast), 'invalid');
});

// ── Shares through the Mac door: the file budget and the claim (M17) ───────

/** A store with acme's rebrand, Ed (Studio) and Rae (Acme's Client), on a clock a test sets. */
async function shareStudio() {
  const kv = suiteKV(LIVE);
  const clock = { at: Date.parse('2030-03-15T12:00:00Z') };
  const r = createReview(kv, { now: () => new Date(clock.at) });
  const keys = { ...studio, id: KEY_HOLDER };
  const ed = (await r.addPerson(A, keys, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
  const rae = (await r.addPerson(A, keys, { name: 'Rae', team: 'Acme' })).person;
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  const day = (back: number) => new Date(clock.at - back * DAY).toISOString().slice(0, 10);
  const usage = keyOf('studio', 'usage');
  const count = async (back: number) => Number((await kv.hget(usage, day(back))) ?? 0);
  return { kv, clock, r, keys, ed, rae, day, usage, count };
}

const listed = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `f${i}.js`, size: 1 }));
const BUDGET_ERROR = (e: unknown) => e instanceof ReviewError && e.code === 'invalid';

test('the file budget at the edge: 1,800 files over today and the 31 days before pass, one more is refused, and a refusal counts nothing', async () => {
  const s = await shareStudio();
  // The 32-day window: 31 days back counts, 32 back does not.
  await s.kv.hincrby(s.usage, s.day(31), 1_000);
  await s.kv.hincrby(s.usage, s.day(32), 500);
  await s.kv.hincrby(s.usage, s.day(0), 798);
  const started = await startAt(s.r, A, s.ed, listed(2));
  assert.equal(started.files.length, 2);
  assert.equal(started.files[0].type, 'text/javascript; charset=utf-8');
  // A permit lasts an hour: a large build on a slow uplink still goes up.
  assert.equal(started.until, s.clock.at + 60 * 60_000);
  assert.equal(await s.count(0), 800);
  // The day that left the window is dropped.
  assert.equal(await s.kv.hget(s.usage, s.day(32)), null);
  const refused = await startAt(s.r, A, s.ed, listed(1)).catch((e) => e);
  assert.ok(BUDGET_ERROR(refused));
  assert.equal(refused.said.reason, 'file_budget');
  assert.match(refused.said.fix, new RegExp(`on or after ${s.day(-1)}`));
  assert.equal(
    refused.message,
    `This share needs 1 files, and the studio has shared 1,800 of the 1,800 a free plan allows in 32 days. On ${s.day(-1)}, the files shared on ${s.day(31)} stop counting.`,
  );
  assert.equal(await s.count(0), 800);
  // A day later the oldest day has left the window: the same share passes.
  s.clock.at += DAY;
  assert.equal((await startAt(s.r, A, s.ed, listed(1))).files.length, 1);
});

test('two shares starting together never both pass the file budget, and both pass when both fit', async () => {
  const s = await shareStudio();
  await s.kv.hincrby(s.usage, s.day(0), 1_000);
  const pair = await Promise.allSettled([
    startAt(s.r, A, s.ed, listed(500)),
    startAt(s.r, A, s.ed, listed(500)),
  ]);
  const passed = pair.filter((x) => x.status === 'fulfilled').length;
  assert.ok(passed <= 1, 'both passed the budget');
  for (const x of pair) if (x.status === 'rejected') assert.ok(BUDGET_ERROR(x.reason));
  assert.equal(await s.count(0), 1_000 + 500 * passed);
  // Two that fit together both pass, and both are counted.
  await s.kv.hset(s.usage, s.day(0), '1000');
  const fit = await Promise.all([startAt(s.r, A, s.ed, listed(400)), startAt(s.r, A, s.ed, listed(400))]);
  assert.notEqual(fit[0].build, fit[1].build);
  assert.equal(await s.count(0), 1_800);
});

test('a share bigger than the whole file budget says so and counts nothing; a paid studio has no budget', async () => {
  const s = await shareStudio();
  const big = await startAt(s.r, A, s.ed, listed(1_801)).catch((e) => e);
  assert.ok(BUDGET_ERROR(big));
  assert.equal(big.said.reason, 'file_budget');
  assert.match(
    big.message,
    /^This share has 1,801 files\. A studio on a free plan can share 1,800 files in 32 days, so it can never send this one\./,
  );
  assert.equal(await s.count(0), 0);
  // Paid, recorded by the owner's studio deploy: no budget, and nothing counted.
  await s.kv.hincrby(s.usage, s.day(0), 1_800);
  assert.equal(await s.r.setPlan(s.keys, 'paid'), 'paid');
  assert.equal((await startAt(s.r, A, s.ed, listed(1_900))).files.length, 1_900);
  assert.equal(await s.count(0), 1_800);
  // The plan is the owner's to record: a member and a Client are refused.
  await s.r.setOwner(s.keys, (await s.r.addStudioPerson(s.keys, { name: 'Mo', team: 'Studio' })).id);
  await rejects(s.r.setPlan(s.ed, 'free'), 'forbidden');
  await rejects(s.r.setPlan(s.rae, 'free'), 'forbidden');
  await rejects(s.r.setPlan(s.keys, 'cheap'), 'invalid');
  assert.equal(await s.kv.hget(keyOf('studio', 'settings'), 'plan'), 'paid');
});

test('M17 on every store: two shares from the same live build finish at once, and exactly one goes live', async () => {
  const s = await shareStudio();
  const files = memoryFiles();
  const one = [{ path: 'index.html', size: 1 }];
  const start = async () => {
    const started = await startAt(s.r, A, s.ed, one);
    await files.put(`c/acme/rebrand/${started.build}/index.html`, new Uint8Array(1), 'text/html');
    return started;
  };
  const finish = (build: string, expected: string | null) =>
    s.r.finishShare(A, s.ed, { build, expected, commit: null, files: one }, files);
  const [a, b] = [await start(), await start()];
  assert.deepEqual([a.expected, b.expected], [null, null]);
  const both = await Promise.allSettled([finish(a.build, null), finish(b.build, null)]);
  assert.deepEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  const won = both[0].status === 'fulfilled' ? a.build : b.build;
  assert.equal((await s.r.projectOf(A))?.build, won);
  assert.deepEqual((await s.r.projectOf(A))?.shared?.by, { id: s.ed.id, name: 'Ed', team: 'Studio' });
  const lost = both.find((x) => x.status === 'rejected') as PromiseRejectedResult;
  assert.equal(lost.reason.code, 'conflict');
  assert.equal(lost.reason.said.reason, 'shared_meanwhile');
  assert.equal(lost.reason.message, 'Ed shared while you were sharing.');
  assert.deepEqual(await files.list('c/acme/'), [`c/acme/rebrand/${won}/index.html`]);
  // A Client never starts a share; another project's build is none of this one's.
  await rejects(startAt(s.r, A, s.rae, one), 'forbidden');
  await s.r.addProject({ client: 'acme' }, s.ed, { slug: 'atlas', name: 'Atlas' });
  await rejects(
    s.r.finishShare(
      { client: 'acme', project: 'atlas' },
      s.ed,
      { build: won, expected: null, commit: null, files: one },
      files,
    ),
    'not_found',
  );
});

test('pruning forgets a build that lost its claim only once its permits have ended: the same hour', async () => {
  const s = await shareStudio();
  await s.r.setPlan(s.keys, 'paid');
  const files = memoryFiles();
  const one = [{ path: 'index.html', size: 1 }];
  const go = async () => {
    const started = await startAt(s.r, A, s.ed, one);
    await files.put(`c/acme/rebrand/${started.build}/index.html`, new Uint8Array(1), 'text/html');
    await s.r.finishShare(
      A,
      s.ed,
      { build: started.build, expected: started.expected, commit: null, files: one },
      files,
    );
    return started.build;
  };
  const slow = await startAt(s.r, A, s.ed, one);
  await go();
  // 59 minutes on, its permits still work: a prune keeps its entry, so its finish is told who shared.
  s.clock.at += 59 * 60_000;
  await go();
  assert.ok(await s.kv.hget(keyOf(A, 'builds'), slow.build));
  // Past the hour its permits have ended, and the next prune forgets it.
  s.clock.at += 2 * 60_000;
  await go();
  assert.equal(await s.kv.hget(keyOf(A, 'builds'), slow.build), null);
});

test('a share over a cap is refused by name: over 2,000 files, a file over 100 MB, over 1 GB in all', async () => {
  const s = await shareStudio();
  await s.r.setPlan(s.keys, 'paid');
  const MB = 1024 * 1024;
  const cases: [unknown[], RegExp][] = [
    [listed(2_001), /^This share has 2,001 files, over the 2,000 one share may hold\.$/],
    [[{ path: 'film.mp4', size: 101 * MB }], /^A file of this share is over 100 MB\.$/],
    [
      listed(11).map((f) => ({ ...f, size: 99 * MB })),
      /^This share is 1,089 MB, over the 1 GB one share may hold\.$/,
    ],
  ];
  for (const [files, said] of cases) {
    const refused = await startAt(s.r, A, s.ed, files).catch((e) => e);
    assert.ok(refused instanceof ReviewError && refused.code === 'invalid');
    assert.match(refused.message, said);
    assert.equal(refused.said.reason, 'share_too_big');
    assert.match(String(refused.said.fix), /at most 2,000 files, 100 MB a file and 1 GB in all/);
  }
});

test('a finish must send the file list its start did: a list that differs is refused and nothing goes live', async () => {
  const s = await shareStudio();
  const files = memoryFiles();
  const one = [{ path: 'index.html', size: 1 }];
  const started = await startAt(s.r, A, s.ed, one);
  await files.put(`c/acme/rebrand/${started.build}/index.html`, new Uint8Array(1), 'text/html');
  await files.put(`c/acme/rebrand/${started.build}/extra.js`, new Uint8Array(1), 'text/javascript');
  const other = [...one, { path: 'extra.js', size: 1 }];
  const refused = await s.r
    .finishShare(A, s.ed, { build: started.build, expected: null, commit: null, files: other }, files)
    .catch((e) => e);
  assert.ok(refused instanceof ReviewError && refused.code === 'invalid');
  assert.equal(refused.message, 'The file list differs from the one this share started with.');
  assert.equal((await s.r.projectOf(A))?.build ?? null, null);
});

test('M17: a call that read the project before two later shares went live never writes the pointer back to a build they left', async () => {
  const base = suiteKV(LIVE);
  const writes: (string | null)[] = [];
  let stale: string | null = null;
  // The project record as a stalled call read it, and every pointer written.
  const kv: KV = {
    ...base,
    hget: async (key, field) =>
      stale !== null && key === keyOf({ client: 'acme' }, 'projects') && field === 'rebrand'
        ? stale
        : base.hget(key, field),
    hset: async (key, field, value) => {
      if (key === keyOf({ client: 'acme' }, 'projects') && field === 'rebrand')
        writes.push(JSON.parse(value).build ?? null);
      return base.hset(key, field, value);
    },
  };
  const r = createReview(kv, { now: () => new Date('2030-03-15T12:00:00Z') });
  const keys = { ...studio, id: KEY_HOLDER };
  const ed = (await r.addPerson(A, keys, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  await r.setPlan(keys, 'paid');
  const files = memoryFiles();
  const one = [{ path: 'index.html', size: 1 }];
  const share = async () => {
    const started = await startAt(r, A, ed, one);
    await files.put(`c/acme/rebrand/${started.build}/index.html`, new Uint8Array(1), 'text/html');
    await r.finishShare(
      A,
      ed,
      { build: started.build, expected: started.expected, commit: null, files: one },
      files,
    );
    return started.build;
  };
  const first = await share();
  const before = await base.hget(keyOf({ client: 'acme' }, 'projects'), 'rebrand');
  const second = await share();
  const third = await share();
  // A call that read the project while `first` was live, and resumes now.
  stale = before;
  writes.length = 0;
  await startAt(r, A, ed, one);
  stale = null;
  assert.equal((await r.projectOf(A))?.build, third);
  assert.ok(
    !writes.includes(first) && !writes.includes(second),
    `the pointer went back: ${writes.join(', ')}`,
  );
});

// ── The studio's own host and the handoff ──────────────────────────────────

/** A store with acme added (its host proven) and bravo still waiting for its host, on a clock a test moves. */
async function handoffStudio() {
  const kv = suiteKV();
  let t = Date.parse('2030-01-01T00:00:00Z');
  const r = createReview(kv, { now: () => new Date(t) });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await r.addClient(ed, { slug: 'bravo', host: 'bravo.studio.test', name: 'Bravo' });
  await r.endProof({ client: 'acme' }, ed);
  await r.addProject({ client: 'acme' }, ed, { slug: 'rebrand', name: 'Rebrand' });
  await r.addProject({ client: 'acme' }, ed, { slug: 'draft', name: 'Draft' });
  await r.startBuild({ client: 'acme', project: 'rebrand' }, ed, 'a'.repeat(32));
  await r.setBuild({ client: 'acme', project: 'rebrand' }, ed, 'a'.repeat(32));
  return { kv, r, ed, move: (ms: number) => (t += ms) };
}

test('the client a studio-host op names is an added, live client of the studio, or not found as an unknown one; Studio only', async () => {
  const { r, ed } = await handoffStudio();
  assert.equal((await r.studioClient(ed, 'acme')).host, 'acme.studio.test');
  // bravo still waits for its host; zeta is unknown; the rest are no client's slug.
  for (const slug of ['bravo', 'zeta', 'studio', 'site', '../acme', 'ACME', '', null, 42, { client: 'acme' }])
    await rejects(r.studioClient(ed, slug), 'not_found');
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  await rejects(r.studioClient(rae.person, 'acme'), 'forbidden');
  await rejects(r.studioClient(null, 'acme'), 'unauthorized');
  await r.archiveClient({ client: 'acme' }, ed);
  await rejects(r.studioClient(ed, 'acme'), 'not_found');
});

test('people on the studio’s own host are the studio’s alone, Studio only, and no Client is made or found there', async () => {
  const { kv, r, ed } = await handoffStudio();
  const at = 'studio' as const;
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  const sam = await r.addPerson(at, ed, { name: 'Sam', kind: 'studio' });
  assert.deepEqual([sam.person.client, sam.person.kind, sam.person.team], [null, 'studio', 'Studio']);
  assert.equal(sam.person.accessEndsAt, null);
  assert.equal((await r.useLink(at, sam.token))?.id, sam.person.id);
  assert.deepEqual(
    (await r.listPeople(at, ed)).map((p) => p.name),
    ['Ed', 'Sam'],
  );
  // A Client belongs to a client: none is named here, so none is made.
  const before = JSON.stringify(await kv.hgetall(keyOf('studio', 'people')));
  await rejects(r.addPerson(at, ed, { name: 'Oz', team: 'Acme', kind: 'client' }), 'invalid');
  assert.equal(JSON.stringify(await kv.hgetall(keyOf('studio', 'people'))), before);
  // A Client's id is no one here, for every op by id.
  await rejects(r.newLink(at, ed, rae.person.id), 'not_found');
  await rejects(r.signOutEverywhere(at, ed, rae.person.id), 'not_found');
  await rejects(r.revoke(at, ed, rae.person.id), 'not_found');
  await rejects(r.setAccess(at, ed, rae.person.id, '6m'), 'not_found');
  assert.equal(
    (await r.listPeople({ client: 'acme' }, ed)).some((p) => p.id === rae.person.id),
    true,
  );
  // Each op on the studio's own people works there.
  assert.match((await r.newLink(at, ed, sam.person.id)).token, /^[\w-]{43}$/);
  assert.equal((await r.signOutEverywhere(at, ed, sam.person.id)).person.epoch, 1);
  assert.notEqual((await r.setAccess(at, ed, sam.person.id, '3m')).accessEndsAt, null);
  assert.ok((await r.revoke(at, ed, sam.person.id)).revokedAt);
  await rejects(r.revoke(at, ed, ed.id), 'invalid');
  // A Client, even signed in, and a caller signed out get nothing, and nothing is written.
  const snapshot = JSON.stringify(await kv.hgetall(keyOf('studio', 'people')));
  for (const [who, actor, code] of [
    ['a Client', rae.person, 'forbidden'],
    ['signed out', null, 'unauthorized'],
  ] as const) {
    await rejects(r.listPeople(at, actor), code);
    await rejects(r.addPerson(at, actor, { name: 'Oz', kind: 'studio' }), code);
    await rejects(r.newLink(at, actor, ed.id), code);
    await rejects(r.signOutEverywhere(at, actor, ed.id), code);
    await rejects(r.revoke(at, actor, ed.id), code);
    await rejects(r.setAccess(at, actor, ed.id, 'open'), code);
    assert.equal(JSON.stringify(await kv.hgetall(keyOf('studio', 'people'))), snapshot, who);
  }
});

test('the studio’s own host is Studio’s to set, once; it is no client’s, and no client may take it', async () => {
  const { r, ed } = await handoffStudio();
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  await rejects(r.setStudioHost(rae.person, 'studio.studio.test'), 'forbidden');
  assert.equal(await r.siteOfHost('studio.studio.test'), null);
  assert.equal(await r.studioHost(ed), null);
  assert.equal(await r.setStudioHost(ed, 'studio.studio.test'), 'added');
  assert.equal(await r.studioHost(ed), 'studio.studio.test');
  assert.equal(await r.setStudioHost(ed, 'studio.studio.test'), 'kept');
  assert.equal(await r.siteOfHost('STUDIO.studio.test.'), 'studio');
  assert.equal(await r.clientOfHost('studio.studio.test'), null);
  assert.equal(((await r.siteOfHost('acme.studio.test')) as { slug: string }).slug, 'acme');
  await rejects(r.setStudioHost(ed, 'acme.studio.test'), 'invalid');
  await rejects(r.setStudioHost(ed, 'Studio.studio.test'), 'invalid');
  await rejects(r.addClient(ed, { slug: 'zeta', host: 'studio.studio.test', name: 'Z' }), 'invalid');
});

test('on the studio’s own host only Studio signs in: a Client’s link and session are nobody there', async () => {
  const { r, ed } = await handoffStudio();
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  assert.equal(await r.peekLink('studio', rae.token), null);
  assert.equal(await r.useLink('studio', rae.token), null);
  assert.equal(await r.sessionPerson('studio', rae.person.id, 0), null);
  // Rae's link was never used up by the tries there.
  assert.equal((await r.peekLink({ client: 'acme' }, rae.token))?.id, rae.person.id);
  const { token } = await r.newStudioLink(ed, ed.id);
  assert.equal((await r.peekLink('studio', token))?.id, ed.id);
  assert.equal((await r.useLink('studio', token))?.id, ed.id);
  assert.equal(await r.useLink('studio', token), null);
  assert.equal((await r.sessionPerson('studio', ed.id, 0))?.id, ed.id);
  assert.equal(await r.sessionPerson('studio', ed.id, 1), null);
});

test('the studio lists every client with all its projects, by name, archived ones too; Studio only', async () => {
  const { r, ed } = await handoffStudio();
  const listed = await r.listClients(ed);
  assert.deepEqual(
    listed.map(({ client, projects }) => [
      client.slug,
      client.provenAt !== null,
      projects.map((p) => p.slug),
    ]),
    [
      ['acme', true, ['draft', 'rebrand']],
      ['bravo', false, []],
    ],
  );
  await r.archiveClient({ client: 'bravo' }, ed);
  assert.ok((await r.listClients(ed))[1].client.archivedAt);
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  await rejects(r.listClients(rae.person), 'forbidden');
});

test('a handoff opens one added client once, on its own host only, within a minute', async () => {
  const { kv, r, ed, move } = await handoffStudio();
  const acme = { client: 'acme' };
  const made = await r.startHandoff(ed, { client: 'acme', project: null });
  assert.equal(made.host, 'acme.studio.test');
  assert.match(made.token, /^[\w-]{43}$/);
  // The store keeps the token's hash, never the token.
  assert.doesNotMatch(JSON.stringify(await kv.hgetall(keyOf(acme, 'handoffs'))), new RegExp(made.token));
  // Another client's host, a malformed token or the local store's client finds nothing, and uses nothing up.
  for (const scope of [{ client: 'bravo' }, { client: 'site' }, { client: 'zeta' }])
    assert.equal(await r.claimHandoff(scope, made.token), null, scope.client);
  assert.equal(await r.claimHandoff(acme, 'short'), null);
  const claimed = await r.claimHandoff(acme, made.token);
  assert.equal(claimed?.person.id, ed.id);
  assert.equal(claimed?.project, null);
  assert.equal(await r.claimHandoff(acme, made.token), null);
  // A project of the client with a build goes with it; past HANDOFF_SECONDS it is nothing.
  const onto = await r.startHandoff(ed, { client: 'acme', project: 'rebrand' });
  assert.equal((await r.claimHandoff(acme, onto.token))?.project, 'rebrand');
  // And one prototype in it, for the studio page's list: the gate on the client's host still decides on it.
  const proto = await r.startHandoff(ed, { client: 'acme', project: 'rebrand', prototype: 'checkout' });
  const opened = await r.claimHandoff(acme, proto.token);
  assert.deepEqual([opened?.project, opened?.prototype], ['rebrand', 'checkout']);
  const late = await r.startHandoff(ed, { client: 'acme', project: null });
  move(60_000);
  assert.equal(await r.claimHandoff(acme, late.token), null);
  // Two claims at once: one person.
  const twice = await r.startHandoff(ed, { client: 'acme', project: null });
  const both = await Promise.all([r.claimHandoff(acme, twice.token), r.claimHandoff(acme, twice.token)]);
  assert.equal(both.filter(Boolean).length, 1);
  // Unclaimed handoffs past their time go as new ones are made; claimed ones are gone already.
  await r.startHandoff(ed, { client: 'acme', project: null });
  assert.equal(Object.keys(await kv.hgetall(keyOf(acme, 'handoffs'))).length, 1);
  move(60_000);
  await r.startHandoff(ed, { client: 'acme', project: null });
  assert.equal(Object.keys(await kv.hgetall(keyOf(acme, 'handoffs'))).length, 1);
});

test('no handoff for a client still being added, archived or unknown, or a project it has not built; Studio only', async () => {
  const { r, ed } = await handoffStudio();
  const asks: { client: unknown; project: unknown; prototype?: unknown }[] = [
    { client: 'bravo', project: null },
    { client: 'zeta', project: null },
    { client: 'studio', project: null },
    { client: 'site', project: null },
    { client: '../acme', project: null },
    { client: 'acme', project: 'draft' },
    { client: 'acme', project: 'nope' },
    { client: 'acme', project: '../bravo' },
    { client: 'acme', project: 'invite' },
    // A prototype only inside a project, and only by slug.
    { client: 'acme', project: null, prototype: 'checkout' },
    { client: 'acme', project: 'rebrand', prototype: '../x' },
    { client: 'acme', project: 'rebrand', prototype: '_p' },
  ];
  for (const ask of asks) await rejects(r.startHandoff(ed, ask), 'not_found');
  const rae = await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' });
  await rejects(r.startHandoff(rae.person, { client: 'acme', project: null }), 'forbidden');
  await rejects(r.startHandoff(null, { client: 'acme', project: null }), 'unauthorized');
  // Made, then the client archived, or the person revoked: the claim gives nothing.
  const made = await r.startHandoff(ed, { client: 'acme', project: null });
  const jo = await r.addStudioPerson(ed, { name: 'Jo', team: 'Studio' });
  const byJo = await r.startHandoff(jo, { client: 'acme', project: null });
  await r.revoke({ client: 'acme' }, ed, jo.id);
  assert.equal(await r.claimHandoff({ client: 'acme' }, byJo.token), null);
  await r.archiveClient({ client: 'acme' }, ed);
  assert.equal(await r.claimHandoff({ client: 'acme' }, made.token), null);
  await rejects(r.startHandoff(ed, { client: 'acme', project: null }), 'not_found');
});

test('the studio host’s proof is Studio’s to start and end, answers only its own ask, keeps no ask, and marks the host proven once', async () => {
  const { kv, r, ed } = await handoffStudio();
  assert.equal(await r.studioHostProven(ed), false);
  const { ask, answer } = await r.startStudioProof(ed);
  assert.notEqual(ask, answer);
  assert.equal(await r.studioProofAnswer(ask), answer);
  assert.doesNotMatch(JSON.stringify(await kv.hgetall(keyOf('studio', 'proof'))), new RegExp(ask));
  for (const given of [answer, 'x'.repeat(43), 'short'])
    assert.equal(await r.studioProofAnswer(given), null, given);
  // A client's proof is never the studio's, nor the other way.
  const client = await r.startProof({ client: 'bravo' }, ed);
  assert.equal(await r.studioProofAnswer(client.ask), null);
  assert.equal(await r.proofAnswer({ client: 'bravo' }, ask), null);
  const next = await r.startStudioProof(ed);
  assert.equal(await r.studioProofAnswer(ask), null);
  await r.endStudioProof(ed);
  assert.equal(await r.studioProofAnswer(next.ask), null);
  assert.equal(await r.studioHostProven(ed), true);
  const at = await kv.hget(keyOf('studio', 'settings'), 'hostProvenAt');
  await r.endStudioProof(ed);
  assert.equal(await kv.hget(keyOf('studio', 'settings'), 'hostProvenAt'), at);
});

// ── Email sign-in: an address on a person, and the code rules (email.md, E4 to E8) ──

/** The key codes are kept under in these tests, as a studio site's gate secret would be. */
const CODE_KEY = 'c'.repeat(32);
const ACME: Scope = { client: 'acme' };
const BRAVO: Scope = { client: 'bravo' };
const MINUTE = 60_000;
/** useCode, by a name no lint reads as a React hook, for the loops that call it. */
const tryCode = (r: Review, ...args: Parameters<Review['useCode']>) => r.useCode.apply(r, args);

/** Clients acme and bravo, live; Studio's Ed; a service given a code key, on a clock a test moves. */
async function mailStudio(at: Snapshot = LIVE) {
  let snapshot = '';
  const kv = suiteKV(at, (s) => {
    snapshot = JSON.stringify(s);
  });
  let t = Date.parse('2030-01-01T00:00:00Z');
  const r = createReview(kv, { now: () => new Date(t), codeKey: CODE_KEY });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  const add = async (at: Scope | 'studio', name: string, email: string | null, access?: string) =>
    (
      await r.addPerson(at, ed, {
        name,
        kind: at === 'studio' ? 'studio' : 'client',
        email,
        ...(access ? { access } : {}),
      })
    ).person;
  return { kv, r, ed, add, move: (ms: number) => (t += ms), written: () => snapshot };
}

test('an email is optional on a person, kept trimmed and lower case; a profile stored without one reads as null', async () => {
  const { kv, r, ed, add } = await mailStudio();
  assert.equal((await add(ACME, 'Rae', '  Rae@Acme.TEST ')).email, 'rae@acme.test');
  assert.equal((await add(ACME, 'Kim', null)).email, null);
  assert.equal((await add(ACME, 'Lu', '')).email, null);
  assert.equal((await r.addPerson(ACME, ed, { name: 'Mo' })).person.email, null);
  // A profile written before email existed has no field at all: a person with no address.
  const old = { id: 'old1', name: 'Old', team: 'Acme', kind: 'client', accessEndsAt: null, createdAt: '' };
  await kv.hset(keyOf(ACME, 'people'), 'old1', JSON.stringify(old));
  assert.equal((await r.person(ACME, 'old1'))?.email, null);
  assert.ok((await r.listPeople(ACME, ed)).some((p) => p.id === 'old1' && p.email === null));
  // Something that is not an address is refused, with the field named, and no one is added.
  const before = (await r.listPeople(ACME, ed)).length;
  for (const email of ['nope', 'a@b', 'a b@acme.test', 'a@acme.test, b@acme.test', '<a@acme.test>', 42, {}])
    await assert.rejects(
      r.addPerson(ACME, ed, { name: 'Oz', email }),
      (e: unknown) => e instanceof ReviewError && e.problems.some((p) => p.startsWith('email:')),
      String(email),
    );
  await rejects(r.addPerson(ACME, ed, { name: 'Oz', email: `${'a'.repeat(250)}@acme.test` }), 'invalid');
  assert.equal((await r.listPeople(ACME, ed)).length, before);
});

test('E5: within one client, or the studio’s own people, an address belongs to one live person; another client’s may hold it too', async () => {
  const { kv, r, ed, add } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'same@mail.test');
  const kim = await add(ACME, 'Kim', null);
  // A second Acme person with Rae's address, in any case: refused, and nothing written.
  const people = JSON.stringify(await kv.hgetall(keyOf(ACME, 'people')));
  await rejects(r.addPerson(ACME, ed, { name: 'Oz', email: 'SAME@mail.test' }), 'invalid');
  assert.equal(JSON.stringify(await kv.hgetall(keyOf(ACME, 'people'))), people);
  await rejects(r.setEmail(ACME, ed, kim.id, 'same@mail.test'), 'invalid');
  assert.equal((await r.person(ACME, kim.id))?.email, null);
  // Bravo's people and the studio's own are other lists: each may hold it once.
  const bea = await add(BRAVO, 'Bea', 'same@mail.test');
  const sam = await add('studio', 'Sam', 'same@mail.test');
  assert.deepEqual([bea.email, sam.email], ['same@mail.test', 'same@mail.test']);
  await rejects(
    r.addPerson('studio', ed, { name: 'Jo', kind: 'studio', email: 'same@mail.test' }),
    'invalid',
  );
  await rejects(r.addStudioPerson(ed, { name: 'Jo', team: 'Studio', email: 'same@mail.test' }), 'invalid');
  assert.deepEqual(await kv.hgetall(keyOf(ACME, 'emails')), { 'same@mail.test': rae.id });
  assert.deepEqual(await kv.hgetall(keyOf(BRAVO, 'emails')), { 'same@mail.test': bea.id });
  assert.deepEqual(await kv.hgetall(keyOf('studio', 'emails')), { 'same@mail.test': sam.id });
});

test('E5: a revoked person frees their address; a person past their access end keeps it, and longer access brings their sign-in back', async () => {
  const { r, ed, add, move } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  await r.revoke(ACME, ed, rae.id);
  const again = await add(ACME, 'Rae', 'rae@acme.test');
  assert.equal((await r.askCode(ACME, 'rae@acme.test'))?.person.id, again.id);
  // Kim's access runs out: she keeps her address, so nobody else may take it, and no code goes to her.
  const kim = await add(ACME, 'Kim', 'kim@acme.test', '3m');
  move(100 * DAY);
  await rejects(r.addPerson(ACME, ed, { name: 'Oz', email: 'kim@acme.test' }), 'invalid');
  assert.equal(await r.askCode(ACME, 'kim@acme.test'), null);
  await r.setAccess(ACME, ed, kim.id, '6m');
  assert.equal((await r.askCode(ACME, 'kim@acme.test'))?.person.id, kim.id);
});

test('setting, changing and clearing an address: Studio only, the old one freed, and the live code ended', async () => {
  const { kv, r, ed, add, move } = await mailStudio();
  const rae = await add(ACME, 'Rae', null);
  assert.equal((await r.setEmail(ACME, ed, rae.id, ' Rae@Acme.test')).email, 'rae@acme.test');
  // The same address again changes nothing.
  assert.equal((await r.setEmail(ACME, ed, rae.id, 'rae@acme.test')).email, 'rae@acme.test');
  const sent = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(sent);
  assert.equal((await r.setEmail(ACME, ed, rae.id, 'rae@new.test')).email, 'rae@new.test');
  // The code went to the old address: it signs in on neither.
  assert.equal(await r.useCode(ACME, 'rae@acme.test', sent.code), null);
  assert.equal(await r.useCode(ACME, 'rae@new.test', sent.code), null);
  // The old address is free for someone else; the new one is Rae's.
  assert.equal((await add(ACME, 'Kim', 'rae@acme.test')).email, 'rae@acme.test');
  assert.deepEqual(await kv.hgetall(keyOf(ACME, 'emails')), {
    'rae@new.test': rae.id,
    'rae@acme.test': (await r.listPeople(ACME, ed)).find((p) => p.name === 'Kim')?.id,
  });
  // Cleared, by null or empty: links only again, and the address is free.
  move(MINUTE);
  assert.ok(await r.askCode(ACME, 'rae@new.test'));
  assert.equal((await r.setEmail(ACME, ed, rae.id, '')).email, null);
  assert.deepEqual(await kv.hget(keyOf(ACME, 'codes'), rae.id), null);
  assert.equal(await kv.hget(keyOf(ACME, 'emails'), 'rae@new.test'), null);
  assert.equal((await r.setEmail(ACME, ed, rae.id, 'rae@new.test')).email, 'rae@new.test');
  assert.equal((await r.setEmail(ACME, ed, rae.id, null)).email, null);
  // Refused: no address given, a malformed one, a revoked person, a Client, someone signed out, an unknown id.
  await rejects(r.setEmail(ACME, ed, rae.id, undefined), 'invalid');
  await rejects(r.setEmail(ACME, ed, rae.id, 'nope'), 'invalid');
  const client = (await r.addPerson(ACME, ed, { name: 'Bo' })).person;
  await rejects(r.setEmail(ACME, client, rae.id, 'x@acme.test'), 'forbidden');
  await rejects(r.setEmail(ACME, null, rae.id, 'x@acme.test'), 'unauthorized');
  await rejects(r.setEmail(ACME, ed, 'nobody', 'x@acme.test'), 'not_found');
  await r.revoke(ACME, ed, rae.id);
  await rejects(r.setEmail(ACME, ed, rae.id, 'x@acme.test'), 'invalid');
  // On the studio's own host, the studio's own people only.
  const sam = await add('studio', 'Sam', null);
  assert.equal((await r.setEmail('studio', ed, sam.id, 'sam@studio.test')).email, 'sam@studio.test');
  await rejects(r.setEmail('studio', ed, client.id, 'bo@acme.test'), 'not_found');
  await rejects(r.setEmail('studio', client, sam.id, 'x@studio.test'), 'forbidden');
});

test('an entry left by a change or a revoke that stopped part way locks nobody out', async () => {
  const { kv, r, ed, add } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  // Rae moved on to a new address, but the old entry stayed, as if the release never ran.
  await r.setEmail(ACME, ed, rae.id, 'rae@new.test');
  await kv.hset(keyOf(ACME, 'emails'), 'rae@acme.test', rae.id);
  const kim = await add(ACME, 'Kim', 'rae@acme.test');
  assert.equal(await kv.hget(keyOf(ACME, 'emails'), 'rae@acme.test'), kim.id);
  // A revoke that stopped before it freed the address: the entry names someone revoked, so it is free.
  const lu = await add(ACME, 'Lu', 'lu@acme.test');
  await r.revoke(ACME, ed, lu.id);
  await kv.hset(keyOf(ACME, 'emails'), 'lu@acme.test', lu.id);
  assert.equal((await add(ACME, 'Lu', 'lu@acme.test')).email, 'lu@acme.test');
  // An entry naming nobody at all is free as well.
  await kv.hset(keyOf(ACME, 'emails'), 'ghost@acme.test', 'nobody');
  assert.equal((await add(ACME, 'Lu', 'ghost@acme.test')).email, 'ghost@acme.test');
  // A Studio entry is never a client's, and the other way: each list is its own.
  assert.equal(await kv.hget(keyOf('studio', 'emails'), 'rae@acme.test'), null);
});

test('E6: a code is 8 digits, signs in once, and the store keeps only its HMAC under the key the service was given', async () => {
  const { kv, r, add, written } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const sent = await r.askCode(ACME, ' RAE@acme.test ');
  assert.ok(sent);
  assert.match(sent.code, /^\d{8}$/);
  assert.equal(sent.person.id, rae.id);
  assert.equal(written().includes(sent.code), false);
  const stored = JSON.parse((await kv.hget(keyOf(ACME, 'codes'), rae.id)) ?? '{}');
  assert.match(stored.hash, /^[0-9a-f]{64}$/);
  assert.equal(stored.expiresAt, '2030-01-01T00:10:00.000Z');
  // A service with another key cannot check it, nor one with none at all.
  const other = createReview(kv, { now: () => new Date('2030-01-01T00:01:00Z'), codeKey: 'x'.repeat(32) });
  assert.equal(await other.useCode(ACME, 'rae@acme.test', sent.code), null);
  await assert.rejects(createReview(kv).useCode(ACME, 'rae@acme.test', sent.code), /no key/);
  await assert.rejects(createReview(kv).askCode(ACME, 'rae@acme.test'), /no key/);
  // Typed with a space between the halves, it signs Rae in, once.
  const typed = `${sent.code.slice(0, 4)} ${sent.code.slice(4)}`;
  assert.equal((await r.useCode(ACME, 'rae@acme.test', typed))?.id, rae.id);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', sent.code), null);
  assert.equal(await kv.hget(keyOf(ACME, 'codes'), rae.id), null);
});

test('E6: the 6th wrong try kills the code, a right answer included; 5 tries are counted, never got past by many at once', async () => {
  const { r, add, move } = await mailStudio();
  await add(ACME, 'Rae', 'rae@acme.test');
  const wrong = (code: string) => String((Number(code) + 1) % 1e8).padStart(8, '0');
  // Four wrong, then right on the 5th: signed in.
  const first = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(first);
  for (let i = 0; i < 4; i++) assert.equal(await tryCode(r, ACME, 'rae@acme.test', wrong(first.code)), null);
  assert.ok(await r.useCode(ACME, 'rae@acme.test', first.code));
  // Five wrong, then right on the 6th: dead. A new code starts the tries again.
  move(MINUTE);
  const second = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(second);
  for (let i = 0; i < 5; i++) assert.equal(await tryCode(r, ACME, 'rae@acme.test', wrong(second.code)), null);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', second.code), null);
  move(MINUTE);
  const third = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(third);
  // Ten wrong tries at once: the count is the limit, so the right one after them is the 11th, and dead.
  await Promise.all(Array.from({ length: 10 }, () => r.useCode(ACME, 'rae@acme.test', wrong(third.code))));
  assert.equal(await r.useCode(ACME, 'rae@acme.test', third.code), null);
});

test('E6: a code lasts 10 minutes: in its 11th minute it is dead', async () => {
  const { r, add, move } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const early = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(early);
  move(10 * MINUTE - 1000);
  assert.equal((await r.useCode(ACME, 'rae@acme.test', early.code))?.id, rae.id);
  const late = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(late);
  move(10 * MINUTE);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', late.code), null);
});

test('E6: one code a minute, a new one replaces the old, and 5 an hour; the next hour gives one again', async () => {
  const { kv, r, add, move } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const one = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(one);
  // A second ask inside the minute: nothing made, nothing counted.
  move(MINUTE - 1000);
  assert.equal(await r.askCode(ACME, 'rae@acme.test'), null);
  move(1000);
  const two = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(two);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', one.code), null);
  // Three more, a minute apart, make five this hour; the 6th is refused.
  for (let i = 0; i < 3; i++) {
    move(MINUTE);
    assert.ok(await r.askCode(ACME, 'rae@acme.test'), `code ${i + 3}`);
  }
  move(MINUTE);
  assert.equal(await r.askCode(ACME, 'rae@acme.test'), null);
  // The next hour gives one again, and the earlier hour's count goes.
  move(60 * MINUTE);
  assert.ok(await r.askCode(ACME, 'rae@acme.test'));
  // The try counted earlier went once its code had ended.
  assert.deepEqual(await kv.hgetall(keyOf(ACME, 'tries')), {});
  assert.deepEqual(Object.keys(await kv.hgetall(keyOf(ACME, 'sends'))), [
    `${rae.id}:${Math.floor(Date.parse('2030-01-01T01:05:00Z') / 3_600_000)}`,
  ]);
});

test('E6: asks at once make one code: one a minute holds between them, so a double press sends one mail', async () => {
  const { r, add, move } = await mailStudio();
  await add(ACME, 'Rae', 'rae@acme.test');
  const two = await Promise.all([r.askCode(ACME, 'rae@acme.test'), r.askCode(ACME, 'rae@acme.test')]);
  const made = two.filter((c) => c !== null);
  assert.equal(made.length, 1);
  // The one code made is the live one: it signs in.
  const [only] = made;
  assert.ok(only);
  assert.ok(await r.useCode(ACME, 'rae@acme.test', only.code));
  move(MINUTE);
  const eight = await Promise.all(Array.from({ length: 8 }, () => r.askCode(ACME, 'rae@acme.test')));
  assert.equal(eight.filter(Boolean).length, 1);
});

test('E6: of two right answers at once, one signs in', async () => {
  const { r, add } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const sent = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(sent);
  const both = await Promise.all([
    r.useCode(ACME, 'rae@acme.test', sent.code),
    r.useCode(ACME, 'rae@acme.test', sent.code),
  ]);
  assert.deepEqual(both.map((p) => p?.id ?? null).sort(), [rae.id, null].sort());
});

test('every askCode refusal is null, and those before any limit write nothing: malformed, unknown, revoked, past access end', async () => {
  const { r, ed, add, move, written } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  await add(ACME, 'Kim', 'kim@acme.test', '3m');
  const lu = await add(ACME, 'Lu', 'lu@acme.test');
  await r.revoke(ACME, ed, lu.id);
  move(100 * DAY);
  await r.setAccess(ACME, ed, rae.id, 'open');
  const before = written();
  const asks: unknown[] = [
    undefined,
    null,
    42,
    '',
    'rae',
    'rae@acme',
    'rae @acme.test',
    ['rae@acme.test'],
    { email: 'rae@acme.test' },
    `${'r'.repeat(300)}@acme.test`,
    'nobody@acme.test',
    'lu@acme.test',
    'kim@acme.test',
  ];
  for (const email of asks) assert.equal(await r.askCode(ACME, email), null, String(email));
  assert.equal(written(), before);
  // useCode answers null the same way, for each of those and for a code that is not 8 digits.
  const sent = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(sent);
  for (const email of asks) assert.equal(await tryCode(r, ACME, email, sent.code), null, String(email));
  for (const code of [undefined, null, 12345678, '1234567', '123456789', 'abcdefgh', `${sent.code}x`])
    assert.equal(await tryCode(r, ACME, 'rae@acme.test', code), null, String(code));
  // None of them raised a try: the right code still signs Rae in.
  assert.equal((await r.useCode(ACME, 'rae@acme.test', sent.code))?.id, rae.id);
  // With no live code, a try finds nothing to count.
  assert.equal(await r.useCode(ACME, 'rae@acme.test', sent.code), null);
});

test('E4: a Client’s address answers only on their client’s host; anywhere else it is an unknown address, and nothing is written', async () => {
  const { r, add, written } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const sam = await add('studio', 'Sam', 'sam@studio.test');
  const before = written();
  // A Client's on the studio's host or another client's host: nobody.
  for (const [at, email] of [
    ['studio', 'rae@acme.test'],
    [BRAVO, 'rae@acme.test'],
  ] as const)
    assert.equal(await r.askCode(at, email), null, `${JSON.stringify(at)} ${email}`);
  assert.equal(written(), before);
  // Each signs in where it belongs, and its code is nobody's anywhere else.
  const forRae = await r.askCode(ACME, 'rae@acme.test');
  const forSam = await r.askCode('studio', 'sam@studio.test');
  assert.ok(forRae && forSam);
  assert.equal(await r.useCode(BRAVO, 'rae@acme.test', forRae.code), null);
  assert.equal(await r.useCode('studio', 'rae@acme.test', forRae.code), null);
  assert.equal((await r.useCode(ACME, 'rae@acme.test', forRae.code))?.id, rae.id);
  assert.equal((await r.useCode('studio', 'sam@studio.test', forSam.code))?.id, sam.id);
  // Bravo's person with the same address is Bravo's alone.
  const bea = await add(BRAVO, 'Bea', 'rae@acme.test');
  assert.equal((await r.askCode(BRAVO, 'rae@acme.test'))?.person.id, bea.id);
});

test('E4: a Studio address answers on every client’s host, unless a live person of that client holds it', async () => {
  const { r, ed, add } = await mailStudio();
  const sam = await add('studio', 'Sam', 'sam@studio.test');
  const sent = await r.askCode(ACME, 'sam@studio.test');
  assert.equal(sent?.person.id, sam.id);
  assert.equal((await r.useCode(ACME, 'sam@studio.test', sent?.code ?? ''))?.id, sam.id);
  const own = await add(BRAVO, 'Sam as a client', 'sam@studio.test');
  const asClient = await r.askCode(BRAVO, 'sam@studio.test');
  assert.equal(asClient?.person.id, own.id);
  // Their client entry revoked, the address is the studio's person there again; revoked too, nobody's.
  await r.revoke(BRAVO, ed, own.id);
  await r.signOutEverywhere('studio', ed, sam.id);
  await r.revoke('studio', ed, sam.id);
  assert.equal(await r.askCode(BRAVO, 'sam@studio.test'), null);
  assert.equal(await r.askCode(ACME, 'sam@studio.test'), null);
});

test('internal space: a Studio address signs in there by code, as on the studio’s host; a Client’s is nobody', async () => {
  const { r, add } = await mailStudio(live('acme', INTERNAL_SPACE));
  const I = { client: INTERNAL_SPACE };
  const sam = await add('studio', 'Sam', 'sam@studio.test');
  await add(ACME, 'Rae', 'rae@acme.test');
  assert.equal(await r.askCode(I, 'rae@acme.test'), null);
  const sent = await r.askCode(I, 'sam@studio.test');
  assert.equal(sent?.person.id, sam.id);
  assert.equal((await r.useCode(I, 'sam@studio.test', sent?.code ?? ''))?.id, sam.id);
});

test('a sign out everywhere ends the live code, and a revoke between the compare and the claim signs nobody in', async () => {
  const kv = suiteKV(LIVE);
  let between: (() => Promise<unknown>) | null = null;
  const watched: KV = {
    ...kv,
    hdel: async (key, field) => {
      const run = key === keyOf(ACME, 'codes') ? between : null;
      between = null;
      await run?.();
      return kv.hdel(key, field);
    },
  };
  let t = Date.parse('2030-01-01T00:00:00Z');
  const r = createReview(watched, { now: () => new Date(t), codeKey: CODE_KEY });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  const rae = (await r.addPerson(ACME, ed, { name: 'Rae', email: 'rae@acme.test' })).person;
  const sent = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(sent);
  await r.signOutEverywhere(ACME, ed, rae.id);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', sent.code), null);
  t += MINUTE;
  const next = await r.askCode(ACME, 'rae@acme.test');
  assert.ok(next);
  // The revoke lands after the code was checked, before it is claimed.
  between = () => r.revoke(ACME, ed, rae.id);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', next.code), null);
  assert.ok((await r.person(ACME, rae.id))?.revokedAt);
});

// ── Fix pass: the tries are a code's own ──

/** A store in which a test can hold one call back until it lets go. */
function gatedKV(kv: KV) {
  let hold: ((op: string, key: string) => Promise<void> | undefined) | null = null;
  const wrapped = Object.fromEntries(
    Object.entries(kv).map(([name, op]) => [
      name,
      async (...args: string[]) => {
        await hold?.(name, args[0]);
        return (op as (...a: string[]) => Promise<unknown>)(...args);
      },
    ]),
  ) as unknown as KV;
  return { kv: wrapped, onCall: (h: typeof hold) => (hold = h) };
}

/** A store whose every call first waits a few ticks, chosen by `seed`, so calls at once interleave in many orders. */
function jitterKV(kv: KV, seed: number): KV {
  let s = seed;
  const ticks = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return (s >>> 16) % 4;
  };
  return Object.fromEntries(
    Object.entries(kv).map(([name, op]) => [
      name,
      async (...args: string[]) => {
        for (let i = ticks(); i > 0; i--) await new Promise((r) => setImmediate(r));
        return (op as (...a: string[]) => Promise<unknown>)(...args);
      },
    ]),
  ) as unknown as KV;
}

test('E6: wrong tries that land while a new code is being written still count: the 10th try, right, is dead', async () => {
  const g = gatedKV(suiteKV(LIVE));
  const r = createReview(g.kv, { now: () => new Date('2030-01-01T00:00:00Z'), codeKey: CODE_KEY });
  const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
  await r.addPerson(ACME, ed, { name: 'Rae', email: 'rae@acme.test' });
  let release = () => {};
  let reached = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const there = new Promise<void>((resolve) => {
    reached = resolve;
  });
  // askCode has written the new code; whatever it does to the tries after that (a try counts by HINCRBY, so
  // anything else is askCode's) waits here, and the test goes on only once it has got there.
  g.onCall((op, key) => {
    if (op === 'hincrby' || key !== keyOf(ACME, 'tries')) return undefined;
    reached();
    return held;
  });
  const asking = r.askCode(ACME, 'rae@acme.test');
  await there;
  for (let i = 0; i < 5; i++) assert.equal(await tryCode(r, ACME, 'rae@acme.test', '00000000'), null);
  release();
  const sent = await asking;
  g.onCall(null);
  assert.ok(sent && sent.code !== '00000000');
  for (let i = 0; i < 4; i++) assert.equal(await tryCode(r, ACME, 'rae@acme.test', '00000000'), null);
  assert.equal(await r.useCode(ACME, 'rae@acme.test', sent.code), null);
});

test('E6: new codes and guesses at once never compare more than 5 guesses a code, 25 an hour, in any order tried', async () => {
  for (let seed = 1; seed <= 6; seed++) {
    let compared = 0;
    const base = suiteKV(LIVE);
    const counting: KV = {
      ...base,
      hincrby: async (key, field, by) => {
        const n = await base.hincrby(key, field, by);
        if (key === keyOf(ACME, 'tries') && n <= CODE.tries) compared++;
        return n;
      },
    };
    let t = Date.parse('2030-01-01T00:00:00Z');
    const r = createReview(jitterKV(counting, seed), { now: () => new Date(t), codeKey: CODE_KEY });
    const ed = await r.addStudioPerson({ ...studio, id: 'cli' }, { name: 'Ed', team: 'Studio' });
    await r.addPerson(ACME, ed, { name: 'Rae', email: 'rae@acme.test' });
    for (let minute = 0; minute < 8; minute++) {
      const work: Promise<unknown>[] = [r.askCode(ACME, 'rae@acme.test')];
      for (let i = 0; i < 12; i++) work.push(tryCode(r, ACME, 'rae@acme.test', '00000000'));
      await Promise.all(work);
      t += MINUTE + 1;
    }
    assert.ok(compared <= 5 * CODE.tries, `seed ${seed}: ${compared} guesses compared in one hour`);
  }
});

test('saving the same address again mends a person whose entry is missing or names someone no longer holding it', async () => {
  const { kv, r, ed, add } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  // The entry is gone, as a change at the same moment can leave it: no code goes to Rae.
  await kv.hdel(keyOf(ACME, 'emails'), 'rae@acme.test');
  assert.equal(await r.askCode(ACME, 'rae@acme.test'), null);
  assert.equal((await r.setEmail(ACME, ed, rae.id, 'rae@acme.test')).email, 'rae@acme.test');
  assert.equal((await r.askCode(ACME, 'rae@acme.test'))?.person.id, rae.id);
  // The entry names a person since revoked: saving it again takes it back.
  const kim = await add(ACME, 'Kim', 'kim@acme.test');
  const gone = await add(ACME, 'Gone', null);
  await r.revoke(ACME, ed, gone.id);
  await kv.hset(keyOf(ACME, 'emails'), 'kim@acme.test', gone.id);
  assert.equal(await r.askCode(ACME, 'kim@acme.test'), null);
  await r.setEmail(ACME, ed, kim.id, 'kim@acme.test');
  assert.equal((await r.askCode(ACME, 'kim@acme.test'))?.person.id, kim.id);
  // While a live person holds it, saving it on someone else is still refused, the address named.
  const lu = await add(ACME, 'Lu', null);
  await assert.rejects(r.setEmail(ACME, ed, lu.id, 'kim@acme.test'), /already signs in with that address/);
});

test('a refused address is said in a sentence, taken or malformed, by add and by setEmail; other refusals still name their fields', async () => {
  const { r, ed, add } = await mailStudio();
  const rae = await add(ACME, 'Rae', 'rae@acme.test');
  const kim = await add(ACME, 'Kim', null);
  const said = (p: Promise<unknown>, message: string, problems: string[]) =>
    assert.rejects(p, (e: unknown) => {
      assert.ok(e instanceof ReviewError);
      assert.deepEqual([e.message, e.problems], [message, problems]);
      return true;
    });
  const TAKEN = 'Someone here already signs in with that address.';
  const MALFORMED = 'That is not an email address. Use one such as name@example.com, or leave it empty.';
  const PROBLEM = 'email: an address such as name@example.com, or empty for links only';
  await said(r.setEmail(ACME, ed, kim.id, 'rae@acme.test'), TAKEN, ['email: another person’s here']);
  await said(r.addPerson(ACME, ed, { name: 'Oz', email: 'rae@acme.test' }), TAKEN, [
    'email: another person’s here',
  ]);
  await said(r.setEmail(ACME, ed, kim.id, 'rae@acme'), MALFORMED, [PROBLEM]);
  await said(r.addPerson(ACME, ed, { name: 'Oz', email: 'rae@acme' }), MALFORMED, [PROBLEM]);
  // With another field wrong too, every problem is named, as before.
  await said(r.addPerson(ACME, ed, { name: '', email: 'rae@acme' }), 'Some fields are not valid.', [
    'name: required',
    PROBLEM,
  ]);
  assert.equal((await r.person(ACME, rae.id))?.email, 'rae@acme.test');
});

// M13: the owner runs the studio's own people; a member does the rest of what Studio does.

/** A studio with an owner (Ed), a member (Mo), a Client of Acme (Rae) and a second Studio person (Sam), every write seen. */
async function ownedStudio(now?: () => Date) {
  let snapshot = '';
  const r = createReview(
    suiteKV(live('acme', 'bravo'), (x) => {
      snapshot = JSON.stringify(x);
    }),
    now ? { now } : {},
  );
  const keys = { ...studio, id: KEY_HOLDER };
  const ed = await r.addStudioPerson(keys, { name: 'Ed', team: 'Studio' });
  const mo = await r.addStudioPerson(keys, { name: 'Mo', team: 'Studio' });
  const sam = await r.addStudioPerson(keys, { name: 'Sam', team: 'Studio' });
  const rae = (await r.addPerson(A, keys, { name: 'Rae', team: 'Acme' })).person;
  assert.deepEqual(await r.setOwner(keys, ed.id), { owner: ed.id, state: 'set' });
  return { r, keys, ed, mo, sam, rae, seen: () => snapshot };
}

test('the studio’s name is its owner’s team, for anyone signed in, a Client too', async () => {
  const { r, keys, mo, rae } = await ownedStudio();
  const named = await r.addStudioPerson(keys, { name: 'Lee', team: 'Elsewhere' });
  assert.equal(await r.studioName(rae), 'Studio');
  assert.equal(await r.studioName(mo), 'Studio');
  // A member's own team never stands in while the studio has an owner.
  assert.equal(await r.studioName(named), 'Studio');
  assert.equal(await r.studioName(null), null);
  // No owner yet: a Studio person's own team, and nothing for a Client.
  const fresh = createReview(suiteKV(live('acme')));
  const one = await fresh.addStudioPerson(keys, { name: 'One', team: 'Suits & Sandals' });
  const client = (await fresh.addPerson(A, keys, { name: 'Ann', team: 'Acme' })).person;
  assert.equal(await fresh.studioName(one), 'Suits & Sandals');
  assert.equal(await fresh.studioName(client), null);
});

/** A 1×1 PNG, and an SVG twice as wide as tall: a mark and a wordmark. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const WORDMARK = btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 50"><rect width="200" height="50"/></svg>',
);

test('the owner sets the studio’s name and logo; anyone reads them, before sign-in too', async () => {
  const { r, ed, mo, rae, seen } = await ownedStudio();
  // Before any is set: the owner's team, as studioName reads it, and no logo.
  assert.deepEqual(await r.brand(), { name: 'Studio', logo: null });
  const set = await r.setBrand(ed, { name: '  North Studio ', logo: { type: 'image/png', data: PNG } });
  assert.equal(set.name, 'North Studio');
  assert.equal(set.logo?.wide, false);
  assert.match(set.logo?.src ?? '', /^\/_gate\/logo\?v=[0-9a-f]{16}$/);
  assert.deepEqual(await r.brand(), set);
  assert.equal(await r.studioName(rae), 'North Studio');
  const logo = await r.logo();
  assert.equal(logo?.type, 'image/png');
  assert.equal(btoa(String.fromCharCode(...(logo?.bytes ?? []))), PNG);
  // A field left out is kept; a wordmark is wide.
  const wide = await r.setBrand(ed, { logo: { type: 'image/svg+xml', data: WORDMARK } });
  assert.equal(wide.name, 'North Studio');
  assert.equal(wide.logo?.wide, true);
  assert.notEqual(wide.logo?.src, set.logo?.src);
  // A member is told to ask the owner, and nothing changes.
  const before = seen();
  await assert.rejects(r.setBrand(mo, { name: 'Mine' }), {
    code: 'forbidden',
    message: 'Only Ed can change the studio’s name and logo. Ask Ed.',
  });
  assert.equal(seen(), before);
  // Taken off.
  assert.equal((await r.setBrand(ed, { logo: null })).logo, null);
  assert.equal(await r.logo(), null);
});

test('a brand that is not one is refused whole, and changes nothing', async () => {
  const { r, ed, seen } = await ownedStudio();
  const before = seen();
  const svg = (body: string) => ({
    type: 'image/svg+xml',
    data: btoa(`<svg viewBox="0 0 10 10">${body}</svg>`),
  });
  for (const input of [
    { name: '' },
    { name: 'x'.repeat(81) },
    { name: 'Bad\u202eName' },
    { name: 'Fine', logo: { type: 'image/gif', data: PNG } },
    { logo: { type: 'image/jpeg', data: PNG } },
    { logo: { type: 'image/png', data: 'not base64!' } },
    { logo: { type: 'image/png', data: btoa('x'.repeat(41 * 1024)) } },
    { logo: svg('<script>alert(1)</script>') },
    { logo: svg('<rect onload="x()"/>') },
    { logo: { type: 'image/svg+xml', data: btoa('<svg></svg>') } },
  ])
    await assert.rejects(r.setBrand(ed, input), { code: 'invalid' }, JSON.stringify(input).slice(0, 60));
  assert.equal(seen(), before);
});

test('anyone signed in changes their own name, and only their own', async () => {
  const { r, mo, rae } = await ownedStudio();
  assert.equal((await r.renameSelf(rae, '  Rae Chen ')).name, 'Rae Chen');
  assert.equal((await r.person(A, rae.id))?.name, 'Rae Chen');
  assert.equal((await r.renameSelf(mo, 'Mo Lee')).name, 'Mo Lee');
  await assert.rejects(r.renameSelf(mo, ''), { code: 'invalid' });
  await assert.rejects(r.renameSelf(null, 'Nobody'), { code: 'unauthorized' });
  // The folder's keys are no person, so they have no name of their own to change.
  await assert.rejects(r.renameSelf({ ...studio, id: KEY_HOLDER }, 'Keys'), { code: 'forbidden' });
});

const NOT_OWNER = 'Only Ed can change the studio’s own people. Ask Ed.';
const LOCAL: Scope = { client: LOCAL_CLIENT };

/** Each op on the studio's own people (M13), with the person it acts on; where `at` is, a client's scope or the studio's host. */
const OWNER_ONLY: [string, (r: Review, actor: Person, sam: Person) => Promise<unknown>][] = [
  ['addPerson studio, in a client', (r, a) => r.addPerson(A, a, { name: 'Oz', kind: 'studio' })],
  ['addPerson, on the studio host', (r, a) => r.addPerson(STUDIO_SITE, a, { name: 'Oz', kind: 'studio' })],
  ['addStudioPerson', (r, a) => r.addStudioPerson(a, { name: 'Oz', team: 'Studio' })],
  ['newLink, in a client', (r, a, sam) => r.newLink(A, a, sam.id)],
  ['newLink, on the studio host', (r, a, sam) => r.newLink(STUDIO_SITE, a, sam.id)],
  ['newStudioLink', (r, a, sam) => r.newStudioLink(a, sam.id)],
  ['signOutEverywhere', (r, a, sam) => r.signOutEverywhere(STUDIO_SITE, a, sam.id)],
  ['revoke', (r, a, sam) => r.revoke(A, a, sam.id)],
  ['setAccess', (r, a, sam) => r.setAccess(STUDIO_SITE, a, sam.id, '6m')],
  ['setEmail', (r, a, sam) => r.setEmail(A, a, sam.id, 'sam@studio.test')],
  ['setStudioAccess', (r, a) => r.setStudioAccess(a, '6m')],
  [
    'setDefaultAccess, the local store’s, which is the studio’s',
    (r, a) => r.setDefaultAccess(LOCAL, a, '6m'),
  ],
];

for (const [name, op] of OWNER_ONLY)
  test(`M13: a member is refused ${name}, told who to ask, with nothing written; the owner and the keys pass`, async () => {
    const { r, keys, ed, mo, sam, seen } = await ownedStudio();
    const before = seen();
    assert.deepEqual(await outcome(op(r, mo, sam)), { code: 'forbidden', message: NOT_OWNER, problems: [] });
    assert.equal(seen(), before, 'nothing written');
    assert.ok('value' in (await outcome(op(r, ed, sam))), 'the owner');
    assert.ok('value' in (await outcome(op(r, keys, sam))), 'the keys');
  });

test('M13: a member still adds and removes client people, and does everything else Studio does', async () => {
  const { r, mo, rae } = await ownedStudio();
  const kim = (await r.addPerson(A, mo, { name: 'Kim' })).person;
  await r.newLink(A, mo, kim.id);
  await r.signOutEverywhere(A, mo, kim.id);
  await r.setAccess(A, mo, kim.id, '6m');
  await r.setEmail(A, mo, kim.id, 'kim@acme.test');
  await r.setDefaultAccess(A, mo, '6m');
  assert.equal((await r.revoke(A, mo, rae.id)).revokedAt !== null, true);
  // Studio-wide reads and a client's setup stay every Studio person's.
  assert.equal((await r.listClients(mo)).length, 2);
  assert.ok((await r.listPeople(STUDIO_SITE, mo)).length >= 3);
  await r.addProject(A, mo, { slug: 'rebrand', name: 'Rebrand' });
  await r.setAudience(A, mo, anchor.prototype, 'client');
  assert.equal((await r.add(A, mo, { body: 'Mo’s note', anchor })).author.id, mo.id);
});

test('M13: the role is read from the owner, never stored on a person; while no owner is set every Studio person passes as before', async () => {
  const { r, keys, ed, mo, rae, sam } = await ownedStudio();
  assert.equal(await r.role(ed), 'owner');
  assert.equal(await r.role(mo), 'member');
  assert.equal(await r.role(keys), 'owner');
  assert.equal(await r.role(rae), null);
  assert.equal(await r.role(null), null);
  assert.equal('role' in ((await r.person(A, ed.id)) as object), false);
  // The owner is set once: a second ask keeps it.
  assert.deepEqual(await r.setOwner(keys, mo.id), { owner: ed.id, state: 'kept' });
  assert.equal(await r.owner(mo), ed.id);
  // A store the one-time step has not reached: every Studio person owns it, as before roles.
  const fresh = createReview(suiteKV(live('acme')));
  const one = await fresh.addStudioPerson(keys, { name: 'One', team: 'Studio' });
  const two = await fresh.addStudioPerson(one, { name: 'Two', team: 'Studio' });
  assert.equal(await fresh.role(two), 'owner');
  await fresh.setStudioAccess(two, '6m');
  await fresh.revoke(STUDIO_SITE, two, one.id);
  // Only a live Studio person can be made the owner.
  await rejects(fresh.setOwner(keys, one.id), 'not_found');
  await rejects(fresh.setOwner(keys, sam.id), 'not_found');
  assert.equal(await fresh.owner(two), null);
});

test('M13: with the owner gone, a member is told the studio has no owner and who sets one, and the keys still pass', async () => {
  const { r, keys, ed, mo } = await ownedStudio();
  const other = await r.addStudioPerson(ed, { name: 'Lu', team: 'Studio' });
  await r.revoke(STUDIO_SITE, keys, ed.id);
  await assert.rejects(r.newStudioLink(mo, other.id), {
    message: 'The studio has no owner right now. Ask whoever deploys the studio to set one.',
  });
  assert.ok(await r.newStudioLink(keys, other.id));
});

test('M13: an owner revoked or past their end date is replaced, and the answer names who it was; a live one is kept', async () => {
  let at = Date.parse('2030-01-01T00:00:00Z');
  const { r, keys, ed, mo, sam } = await ownedStudio(() => new Date(at));
  assert.deepEqual(await r.setOwner(keys, mo.id), { owner: ed.id, state: 'kept' });
  await r.revoke(STUDIO_SITE, keys, ed.id);
  assert.deepEqual(await r.setOwner(keys, mo.id), { owner: mo.id, state: 'changed', from: ed.id });
  assert.equal(await r.role(mo), 'owner');
  assert.equal(await r.role(sam), 'member');
  // Mo's access ends: the studio has no live owner, and Sam may be made it.
  await r.setAccess(STUDIO_SITE, keys, mo.id, '3m');
  at += 120 * DAY;
  await assert.rejects(r.newStudioLink(sam, sam.id), { message: /^The studio has no owner right now\./ });
  assert.deepEqual(await r.setOwner(keys, sam.id), { owner: sam.id, state: 'changed', from: mo.id });
});

test('M13: no one whose access has ended, or who is revoked, can be made the owner', async () => {
  let at = Date.parse('2030-01-01T00:00:00Z');
  const fresh = createReview(suiteKV(live('acme')), { now: () => new Date(at) });
  const keys = { ...studio, id: KEY_HOLDER };
  const fay = await fresh.addStudioPerson(keys, { name: 'Fay', team: 'Studio', access: '3m' });
  at += 120 * DAY;
  await rejects(fresh.setOwner(keys, fay.id), 'not_found');
  assert.equal(await fresh.owner(keys), null);
});

test('a profile stored before clients and github reads as every client for Studio and none for a Client, and passes as before', async () => {
  const kv = suiteKV(live('acme', 'bravo'));
  const r = createReview(kv);
  const old = (id: string, kind: string, extra: object = {}) =>
    JSON.stringify({
      id,
      name: id,
      team: 'T',
      kind,
      email: null,
      accessEndsAt: null,
      createdAt: '',
      ...extra,
    });
  await kv.hset(keyOf('studio', 'people'), 'olds', old('olds', 'studio'));
  await kv.hset(keyOf({ client: 'acme' }, 'people'), 'oldc', old('oldc', 'client'));
  // A Client's profile that says every client is still a Client of their own client.
  await kv.hset(keyOf({ client: 'acme' }, 'people'), 'odd', old('odd', 'client', { clients: 'all' }));
  const s = (await r.sessionPerson(STUDIO_SITE, 'olds', 0)) as Person;
  assert.deepEqual([s.clients, s.github], ['all', null]);
  assert.equal((await r.sessionPerson(B, 'olds', 0))?.id, 'olds');
  const c = (await r.sessionPerson(A, 'oldc', 0)) as Person;
  assert.deepEqual([c.clients, c.github], [null, null]);
  const odd = (await r.sessionPerson(A, 'odd', 0)) as Person;
  assert.equal(odd.clients, null);
  assert.equal(await r.sessionPerson(B, 'odd', 0), null);
  await rejects(r.listClients(odd), 'forbidden');
  // The old Studio profile does what Studio does: every client, the studio's own people while no owner is set.
  assert.equal((await r.listClients(s)).length, 2);
  await r.setAudience(B, s, anchor.prototype, 'client');
  assert.ok(await r.addStudioPerson(s, { name: 'New', team: 'T' }));
  // A Studio profile whose clients is a value nothing writes sees no client; a bad GitHub username is no person.
  await kv.hset(keyOf('studio', 'people'), 'none', old('none', 'studio', { clients: null }));
  await kv.hset(keyOf('studio', 'people'), 'bad', old('bad', 'studio', { github: '-x' }));
  assert.equal(await r.sessionPerson(A, 'none', 0), null);
  assert.equal(await r.sessionPerson(STUDIO_SITE, 'none', 0), null);
  assert.equal(await r.sessionPerson(STUDIO_SITE, 'bad', 0), null);
});

test('github: a Studio person’s GitHub username by GitHub’s rule, optional; a Client has none', async () => {
  const keys = { ...studio, id: KEY_HOLDER };
  const max = await review.addStudioPerson(keys, { name: 'Max', team: 'Studio', github: 'max-example' });
  assert.equal(max.github, 'max-example');
  assert.equal((await review.person(A, max.id))?.github, 'max-example');
  assert.equal((await review.addStudioPerson(keys, { name: 'No', team: 'Studio' })).github, null);
  assert.equal((await review.addStudioPerson(keys, { name: 'E', team: 'Studio', github: ' ' })).github, null);
  const via = await review.addPerson(A, keys, { name: 'Via', kind: 'studio', github: 'Via1' });
  assert.deepEqual([via.person.github, via.person.clients], ['Via1', 'all']);
  for (const bad of ['-max', 'max-', 'ma--x', 'm_x', 'a'.repeat(40), 'max example', 7])
    await rejects(review.addStudioPerson(keys, { name: 'Bad', team: 'Studio', github: bad }), 'invalid');
  assert.ok(await review.addStudioPerson(keys, { name: 'Long', team: 'Studio', github: 'a'.repeat(39) }));
  await assert.rejects(review.addPerson(A, keys, { name: 'Rae', github: 'rae' }), {
    problems: ['github: Studio people only'],
  });
  assert.equal(client.github, null);
  assert.equal(client.clients, null);
});

test('M12: a Studio person has no end date unless one is set; a Client keeps three months', async () => {
  const keys = { ...studio, id: KEY_HOLDER };
  assert.equal((await review.addStudioPerson(keys, { name: 'Jo', team: 'Studio' })).accessEndsAt, null);
  assert.equal((await review.addPerson(A, keys, { name: 'Lu', kind: 'studio' })).person.accessEndsAt, null);
  const kim = (await review.addPerson(A, keys, { name: 'Kim' })).person;
  // Three months from the clock's 1 January 2030.
  assert.match(String(kim.accessEndsAt), /^2030-04-01T/);
});

test('M12, once: the end date of every live Studio person is cleared, and a later run leaves one the owner set since', async () => {
  const { r, keys, ed, mo, sam, rae } = await ownedStudio();
  await r.setAccess(STUDIO_SITE, ed, mo.id, '3m');
  await r.setAccess(STUDIO_SITE, ed, sam.id, '6m');
  await r.revoke(STUDIO_SITE, ed, sam.id);
  await r.setAccess(A, ed, rae.id, '3m');
  await rejects(r.openStudioPeople(mo), 'forbidden');
  assert.deepEqual(await r.openStudioPeople(keys), {
    state: 'cleared',
    cleared: [{ id: mo.id, name: 'Mo' }],
  });
  assert.equal((await r.person(A, mo.id))?.accessEndsAt, null);
  // A revoked person and a Client keep theirs.
  assert.notEqual((await r.person(A, sam.id))?.accessEndsAt, null);
  assert.notEqual((await r.person(A, rae.id))?.accessEndsAt, null);
  await r.setAccess(STUDIO_SITE, ed, mo.id, '6m');
  assert.deepEqual(await r.openStudioPeople(keys), { state: 'kept', cleared: [] });
  assert.notEqual((await r.person(A, mo.id))?.accessEndsAt, null);
});

test('M12, once: a Studio person whose access has already ended stays ended, and cannot sign in', async () => {
  let at = Date.parse('2030-01-01T00:00:00Z');
  const { r, keys, ed, mo, sam } = await ownedStudio(() => new Date(at));
  await r.setAccess(STUDIO_SITE, ed, mo.id, '3m');
  await r.setAccess(STUDIO_SITE, ed, sam.id, '6m');
  at += 120 * DAY;
  const ended = (await r.person(A, mo.id))?.accessEndsAt;
  assert.equal(await r.sessionPerson(STUDIO_SITE, mo.id, 0), null);
  assert.deepEqual(await r.openStudioPeople(keys), {
    state: 'cleared',
    cleared: [{ id: sam.id, name: 'Sam' }],
  });
  assert.equal((await r.person(A, mo.id))?.accessEndsAt, ended);
  assert.equal(await r.sessionPerson(STUDIO_SITE, mo.id, 0), null);
  assert.equal((await r.person(A, sam.id))?.accessEndsAt, null);
});

test('a project’s repo: none on a record stored before it, set by GitHub’s rules, kept when the same, never by a Client', async () => {
  await review.addProject({ client: 'acme' }, studio, { slug: 'atlas', name: 'Atlas' });
  const at = { client: 'acme', project: 'atlas' };
  assert.equal((await review.projectOf(at))?.repo, null);
  // A record stored before the repo was kept, or holding a malformed one, reads as none.
  const stored = readProject(
    JSON.stringify({
      slug: 'atlas',
      client: 'acme',
      name: 'Atlas',
      build: null,
      createdAt: '2030-01-01T00:00:00Z',
    }),
  );
  assert.equal(stored?.repo, null);
  assert.equal(
    readProject(JSON.stringify({ ...stored, repo: { host: 'github', owner: '-x', name: 'y' } }))?.repo,
    null,
  );
  for (const bad of [
    'atlas',
    'acme/atlas/x',
    'acme/.git',
    'acme/a.git',
    'acme/..',
    'acme/a..b',
    'acme/-x',
    'acme/.',
    { owner: 'acme', name: 'atlas' },
    undefined,
  ])
    await rejects(review.setRepo(at, studio, bad), 'invalid');
  await rejects(review.setRepo(at, client, 'acme/atlas'), 'forbidden');
  const set = await review.setRepo(at, studio, 'acme/atlas');
  assert.deepEqual(
    [set.record, set.project.repo],
    ['set', { host: 'github', owner: 'acme', name: 'atlas', by: authorOf(studio), at: set.project.repo?.at }],
  );
  assert.match(String(set.project.repo?.at), /^2030-/);
  assert.equal((await review.setRepo(at, studio, 'ACME/Atlas')).record, 'kept');
  // Ed set it, so Ed may clear it.
  assert.equal((await review.setRepo(at, studio, null)).project.repo, null);
  const made = await review.addProject({ client: 'acme' }, studio, {
    slug: 'beta',
    name: 'Beta',
    repo: 'acme/beta',
  });
  assert.equal(made.repo?.name, 'beta');
  await rejects(
    review.addProject({ client: 'acme' }, studio, { slug: 'gamma', name: 'Gamma', repo: 'x' }),
    'invalid',
  );
  assert.deepEqual(repoOf('acme/x_y.z-1'), { host: 'github', owner: 'acme', name: 'x_y.z-1' });
});

test('a repo records who set it and when; they or the owner may change or clear it, anyone else is refused naming who can', async () => {
  const keys = { ...studio, id: KEY_HOLDER, name: 'CLI' } as Person;
  const mo = (await review.addPerson(A, studio, { name: 'Mo', kind: 'studio' })).person;
  const ola = (await review.addPerson(A, studio, { name: 'Ola', kind: 'studio' })).person;
  await review.setOwner(keys, ola.id);
  await review.addProject({ client: 'acme' }, studio, { slug: 'atlas', name: 'Atlas', repo: 'acme/atlas' });
  const at = { client: 'acme', project: 'atlas' };
  assert.deepEqual((await review.projectOf(at))?.repo?.by, authorOf(studio));
  // Mo did not set it and is not the owner: refused, by code, naming Ed and Ola.
  const refused = await review.setRepo(at, mo, 'mo/atlas').catch((e) => e);
  assert.equal(refused.code, 'forbidden');
  assert.equal(refused.said.reason, 'repo_locked');
  assert.equal(refused.message, 'Only Ed or Ola can change or clear this project’s repo, acme/atlas.');
  assert.match(refused.said.fix, /Ed or Ola runs design-hub project link with --repo/);
  await rejects(review.setRepo(at, mo, null), 'forbidden');
  // Ed, who set it, may put it right; the record still names him.
  const fixed = await review.setRepo(at, studio, 'acme/atlas-2');
  assert.deepEqual([fixed.project.repo?.name, fixed.project.repo?.by?.name], ['atlas-2', 'Ed']);
  // The owner may change or clear it, and is then who set it.
  assert.equal((await review.setRepo(at, ola, 'acme/atlas')).project.repo?.by?.name, 'Ola');
  await rejects(review.setRepo(at, studio, null), 'forbidden');
  assert.equal((await review.setRepo(at, ola, null)).project.repo, null);
});

const A_PRODUCT = { client: 'acme', project: 'product' };

test('renameProject changes the name alone, for any Studio person, and refuses a Client and a name that cannot be one', async () => {
  const r = createReview(suiteKV());
  const keys = { ...studio, id: 'cli' };
  const ed = await r.addStudioPerson(keys, { name: 'Ed', team: 'Studio' });
  const mo = await r.addStudioPerson(keys, { name: 'Mo', team: 'Studio' });
  await r.setOwner(keys, ed.id);
  await r.addClient(ed, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  const made = await r.addProject({ client: 'acme' }, ed, {
    slug: 'product',
    name: 'Product',
    repo: 'acme/product',
  });
  // A member renames it: only the name moves.
  const done = await r.renameProject(A_PRODUCT, mo, '  Product design ');
  assert.equal(done.record, 'renamed');
  assert.deepEqual(done.project, { ...made, name: 'Product design' });
  assert.deepEqual(await r.projectOf(A_PRODUCT), done.project);
  assert.equal((await r.renameProject(A_PRODUCT, ed, 'Product design')).record, 'kept');
  const rae = (await r.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' })).person;
  await assert.rejects(r.renameProject(A_PRODUCT, rae, 'Mine'), (e: ReviewError) => e.code === 'forbidden');
  await assert.rejects(
    r.renameProject(A_PRODUCT, null, 'Mine'),
    (e: ReviewError) => e.code === 'unauthorized',
  );
  for (const bad of ['', '   ', 'x'.repeat(81), 'a\u202eb', 7])
    await assert.rejects(r.renameProject(A_PRODUCT, ed, bad), (e: ReviewError) => e.code === 'invalid');
  await assert.rejects(
    r.renameProject({ client: 'acme', project: 'none' }, ed, 'X'),
    (e: ReviewError) => e.code === 'not_found',
  );
  assert.equal((await r.projectOf(A_PRODUCT))?.name, 'Product design');
});
