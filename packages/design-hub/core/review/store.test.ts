import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Scope } from './model.ts';
import { keyOf, sweepPrefix } from './store.ts';

const A: Scope = { client: 'acme', project: 'rebrand' };

test('keys: the studio’s, a client’s and a project’s, each under hub4:', () => {
  assert.equal(keyOf('studio', 'people'), 'hub4:studio:people');
  assert.equal(keyOf('studio', 'settings'), 'hub4:studio:settings');
  assert.equal(keyOf(A, 'people'), 'hub4:c:acme:people');
  assert.equal(keyOf({ client: 'acme' }, 'links'), 'hub4:c:acme:links');
  assert.equal(keyOf(A, 'audiences'), 'hub4:c:acme:p:rebrand:audiences');
  assert.equal(keyOf(A, 'prototypes'), 'hub4:c:acme:p:rebrand:prototypes');
  assert.equal(keyOf(A, 'comments', 'sample-list'), 'hub4:c:acme:p:rebrand:comments:sample-list');
  assert.equal(keyOf(A, 'controls', 'sample-list'), 'hub4:c:acme:p:rebrand:controls:sample-list');
  // A reserved prototype name is read like any other, and finds nothing.
  assert.equal(keyOf(A, 'comments', 'guide'), 'hub4:c:acme:p:rebrand:comments:guide');
});

test('a key is never built from a part that could reach another scope’s keys', () => {
  const bad: [string, () => string][] = [
    ['a client with a colon', () => keyOf({ client: 'acme:p:x' }, 'people')],
    ['an empty client', () => keyOf({ client: '' }, 'people')],
    ['the studio’s host as a client', () => keyOf({ client: 'studio' }, 'people')],
    ['a reserved client', () => keyOf({ client: 'www' }, 'people')],
    ['a project op with no project', () => keyOf({ client: 'acme' }, 'audiences')],
    ['a project with a colon', () => keyOf({ client: 'acme', project: 'a:b' }, 'counters')],
    ['a reserved project', () => keyOf({ client: 'acme', project: 'invite' }, 'counters')],
    ['a prototype with a colon', () => keyOf(A, 'comments', 'x:y')],
    ['no prototype', () => keyOf(A, 'controls', undefined as unknown as string)],
    ['a client that is not text', () => keyOf({ client: 3 as unknown as string }, 'people')],
  ];
  for (const [what, build] of bad) assert.throws(build, /Not a store key/, what);
});

test('a sweep prefix holds every key of its scope and no other scope’s, the studio’s or the local store’s', () => {
  const acme = sweepPrefix({ client: 'acme' });
  const rebrand = sweepPrefix(A);
  assert.equal(acme, 'hub4:c:acme:');
  assert.equal(rebrand, 'hub4:c:acme:p:rebrand:');
  const ofProject = (s: Scope) => [
    keyOf(s, 'audiences'),
    keyOf(s, 'counters'),
    keyOf(s, 'prototypes'),
    keyOf(s, 'comments', 'sample-list'),
    keyOf(s, 'controls', 'sample-list'),
  ];
  const ofClient = (s: Scope) => [
    ...(['people', 'revoked', 'epochs', 'links'] as const).map((n) => keyOf(s, n)),
    keyOf(s, 'projects'),
    keyOf(s, 'proof'),
    ...ofProject(s),
  ];
  const studio = (
    [
      'people',
      'revoked',
      'epochs',
      'links',
      'settings',
      'mark',
      'clients',
      'hosts',
      'claims',
      'held',
    ] as const
  ).map((n) => keyOf('studio', n));
  for (const key of ofClient(A)) assert.ok(key.startsWith(acme), key);
  for (const key of ofProject(A)) assert.ok(key.startsWith(rebrand), key);
  // acme never reaches acme-two or acm, nor rebrand reaches rebrand-two; no client reaches the studio's keys.
  const notAcme = [
    ...ofClient({ client: 'acme-two', project: 'rebrand' }),
    ...ofClient({ client: 'acm', project: 'rebrand' }),
    ...ofClient({ client: 'site', project: 'site' }),
    ...studio,
  ];
  for (const key of notAcme) assert.ok(!key.startsWith(acme), key);
  for (const key of ofProject({ client: 'acme', project: 'rebrand-two' }))
    assert.ok(!key.startsWith(rebrand), key);
  // The local store's records are this machine's own: no prefix is ever built to sweep them.
  assert.throws(() => sweepPrefix({ client: 'site' }), /local store/);
  assert.throws(() => sweepPrefix({ client: 'site', project: 'site' }), /local store/);
  for (const bad of [
    { client: 'acme:p:x' },
    { client: '' },
    { client: 'studio' },
    { client: 'acme', project: 'a:b' },
  ])
    assert.throws(() => sweepPrefix(bad), /Not a store key/, JSON.stringify(bad));
});
