import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Person, Scope } from './model.ts';
import { createReview, type Review } from './service.ts';
import { keyOf, memoryKV } from './store.ts';

const AT = { client: 'acme', project: 'rebrand' };
const person = (id: string, name: string, more: Partial<Person> = {}) =>
  ({
    id,
    name,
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
    ...more,
  }) as Person;
const mo = person('mo', 'Mo');
const jo = person('jo', 'Jo');
const rae = person('rae', 'Rae', { kind: 'client', client: 'acme', clients: null });

let kv: ReturnType<typeof memoryKV>;
let review: Review;
let clock = 0;
beforeEach(async () => {
  clock = Date.parse('2030-01-01T00:00:00Z');
  kv = memoryKV();
  review = createReview(kv, {
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
  });
  for (const slug of ['acme', 'bravo'])
    await review.addClient(mo, { slug, host: `${slug}.studio.test`, name: slug });
  await review.addProject({ client: 'acme' }, mo, { slug: 'rebrand', name: 'Rebrand' });
});

const set = (to: string, by = mo, password?: string, scope: Scope = AT) =>
  review.setWhoSees(scope, by, { prototype: 'pitch', for: to, password });

test('a presentation is internal, then for the client, and neither has a link', async () => {
  assert.deepEqual(await review.whoSees(AT, mo, ['pitch', 'other']), [
    { prototype: 'pitch', for: 'internal', token: null, by: null, mine: false },
    { prototype: 'other', for: 'internal', token: null, by: null, mine: false },
  ]);
  assert.equal((await set('client')).for, 'client');
  assert.equal(await review.audienceOf(AT, 'pitch'), 'client');
  assert.equal((await set('internal')).for, 'internal');
  assert.equal(await review.audienceOf(AT, 'pitch'), 'internal');
  assert.deepEqual(await review.deckLinks(AT, mo), []);
});

test('a public link opens the one presentation on its own client’s host, until it is taken away for good', async () => {
  const { token, for: kind, by } = await set('public');
  assert.ok(token && token.length >= 22);
  assert.deepEqual([kind, by], ['public', 'Mo']);
  assert.deepEqual(await review.deckLinks(AT, jo), [{ prototype: 'pitch', token }]);
  assert.deepEqual(await review.deckLink('acme', token), {
    project: 'rebrand',
    prototype: 'pitch',
    locked: false,
    key: '',
  });
  assert.equal(await review.deckLink('bravo', token), null);
  // Said again, it is the same link; the client's people keep what they had, which was nothing.
  assert.equal((await set('public', jo)).token, token);
  assert.equal(await review.audienceOf(AT, 'pitch'), 'internal');
  await set('internal', jo);
  assert.equal(await review.deckLink('acme', token), null);
  assert.notEqual((await set('public')).token, token);
});

test('a password is kept as a hash, and only who set it changes it or opens the link to anyone', async () => {
  await assert.rejects(set('password'), /at least 6 characters/);
  await assert.rejects(set('password', mo, 'short'), /at least 6 characters/);
  const { token } = await set('password', mo, 'open sesame');
  assert.ok(token);
  assert.doesNotMatch(JSON.stringify(await kv.hgetall(keyOf({ client: 'acme' }, 'decks'))), /sesame/);
  const before = await review.deckLink('acme', token);
  assert.equal(before?.locked, true);
  assert.equal(await review.opensDeck('acme', token, 'open sesame'), true);
  assert.equal(await review.opensDeck('acme', token, 'open sesame!'), false);
  assert.equal(await review.opensDeck('bravo', token, 'open sesame'), false);

  await assert.rejects(set('password', jo, 'my own one'), /Only Mo, who set this password, can change it/);
  await assert.rejects(set('public', jo), /Only Mo/);
  assert.deepEqual(await set('password', jo), {
    prototype: 'pitch',
    for: 'password',
    token,
    by: 'Mo',
    mine: false,
  });
  // A new password keeps the link and ends what the old one opened.
  assert.equal((await set('password', mo, 'another one')).token, token);
  assert.notEqual((await review.deckLink('acme', token))?.key, before?.key);
  assert.equal(await review.opensDeck('acme', token, 'open sesame'), false);
  // Anyone at the studio can end the link.
  assert.equal((await set('internal', jo)).token, null);
  assert.equal(await review.opensDeck('acme', token, 'another one'), false);
});

test('a client’s person, and a project that is not there, get nothing', async () => {
  await assert.rejects(set('public', rae), { code: 'forbidden' });
  await assert.rejects(review.whoSees(AT, rae, ['pitch']), { code: 'forbidden' });
  await assert.rejects(review.deckLinks(AT, null), { code: 'unauthorized' });
  await assert.rejects(set('public', mo, undefined, { client: 'acme', project: 'nope' }), {
    code: 'not_found',
  });
  await review.addClient(mo, { slug: 'internal', host: 'internal.studio.test', name: 'Studio' });
  await review.addProject({ client: 'internal' }, mo, { slug: 'talks', name: 'Talks' });
  await assert.rejects(
    set('client', mo, undefined, { client: 'internal', project: 'talks' }),
    /have no client/,
  );
  await assert.rejects(set('everyone'), { code: 'invalid' });
});

test('a record that does not read opens nothing, and one whose password does not read never opens without it', async () => {
  const { token } = await set('password', mo, 'open sesame');
  assert.ok(token);
  const key = keyOf({ client: 'acme' }, 'decks');
  const good = JSON.parse((await kv.hget(key, token)) ?? '');
  const { password: _gone, ...bare } = good;
  for (const bad of ['', '{', '[]', JSON.stringify(bare), JSON.stringify({ ...good, password: 'x' })]) {
    await kv.hset(key, token, bad);
    assert.equal(await review.deckLink('acme', token), null, bad);
  }
  // A project of the same slug made later has none of the earlier one's links.
  await kv.hset(key, token, JSON.stringify({ ...good, since: '2020-01-01T00:00:00.000Z' }));
  assert.equal(await review.deckLink('acme', token), null);
});
