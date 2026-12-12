import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { filePath, memoryFiles } from '../core/files.ts';
import { INTERNAL_SPACE, KEY_HOLDER, type Person, STUDIO_SITE } from '../core/review/model.ts';
import { can } from '../core/review/policy.ts';
import { createReview, REUSE_SECONDS, type Review } from '../core/review/service.ts';
import { type KV, keyOf, memoryKV } from '../core/review/store.ts';
import { actorFrom, handleReview, handleStudioReview, studioHandler } from './api.ts';
import { hostCache } from './hosts.ts';
import { LOCAL_SCOPE } from './local.ts';
import { type FakeMailer, fakeMailer } from './mailers/fake.ts';
import { issuePersonToken, PERSON_COOKIE, studioGate } from './session.ts';
import { fakeUpstash } from './stores/fake-upstash.ts';
import { upstashKV } from './stores/upstash.ts';

/** The handler runs in whatever scope its adapter gives it; these tests give it the dev server's. */
const S = LOCAL_SCOPE;

const origin = 'https://hub.example';
const gate = { secret: 's'.repeat(32), site: 'https://kv-a.test', client: LOCAL_SCOPE.client, since: '' };
let review: Review;
let memory: KV;
let studio: Person;

const get = (op: string, extra = '') => new Request(`${origin}/api/review?op=${op}${extra}`);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${origin}/api/review`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      host: 'hub.example',
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
    body: JSON.stringify(body),
  });
const call = async (r: Request, actor: Person | null = studio) => {
  const res = await handleReview(r, { review, actor, scope: S });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

beforeEach(async () => {
  memory = memoryKV();
  review = createReview(memory);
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
  studio = (await review.addPerson(S, root, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
});

test('me says who is signed in, without the epoch', async () => {
  assert.deepEqual((await call(get('me'), null)).body, { person: null });
  const me = (await call(get('me'))).body.person;
  assert.equal(me.name, 'Ed');
  assert.equal('epoch' in me, false);
});

test('me names the client of the request, so a Studio person, with none of their own, gets Studio controls', async () => {
  const { body } = await call(get('me'));
  assert.equal(body.person.client, null);
  assert.equal(body.client, S.client);
  assert.equal(can(body.person, { client: body.client }, 'people'), true);
  assert.equal(can(body.person, { client: body.client }, 'triage'), true);
  // The old check, the person's own client, refused every Studio control.
  assert.equal(can(body.person, { client: body.person.client ?? '' }, 'people'), false);
});

test('adding a person returns a one-time link that signs that person in', async () => {
  const { body } = await call(post({ op: 'people.add', name: 'Rae', team: 'Acme' }));
  assert.match(body.link, /^\/invite\/[\w-]{43}$/);
  assert.equal(body.person.kind, 'client');
  assert.equal(body.person.email, null);
  assert.match(body.person.accessEndsAt, /^\d{4}-/);
  assert.equal('epoch' in body.person, false);
  const named = await call(post({ op: 'people.add', name: 'Sam', team: 'Studio', kind: 'studio' }));
  assert.equal(named.body.person.accessEndsAt, null);
  const token = body.link.split('/').pop();
  assert.equal((await review.useLink(S, token))?.name, 'Rae');
  assert.equal(await review.useLink(S, token), null);
  const bad = await call(post({ op: 'people.add', name: 'Oz', team: 'Acme', access: '1y' }));
  assert.equal(bad.status, 422);
  assert.deepEqual(bad.body.problems, ['access: one of 3m, 6m, open']);
});

test('the project default is read and set by Studio only', async () => {
  assert.deepEqual((await call(get('access'))).body, { access: '3m', mail: 'off' });
  assert.deepEqual((await call(post({ op: 'access.set', access: 'open' }))).body, { access: 'open' });
  const added = (await call(post({ op: 'people.add', name: 'Rae', team: 'Acme' }))).body.person;
  assert.equal(added.accessEndsAt, null);
  const client = await review.person(S, added.id);
  assert.equal((await call(get('access'), client)).status, 403);
  assert.equal((await call(post({ op: 'access.set', access: '6m' }), client)).status, 403);
  assert.equal((await call(post({ op: 'people.link', id: added.id }), client)).status, 403);
  assert.equal((await call(post({ op: 'access.set', access: 'never' }))).status, 422);
});

test('errors map to status codes with the problems named', async () => {
  assert.equal((await call(get('people'), null)).status, 401);
  const bad = await call(post({ op: 'comment.add', body: '' }));
  assert.equal(bad.status, 422);
  assert.ok(bad.body.problems.length >= 2);
  assert.equal((await call(get('comments', '&prototype=../x'))).status, 422);
  assert.equal((await call(get('nope'))).status, 400);
});

test('refuses a cross-site POST and a non-JSON body', async () => {
  assert.equal((await call(post({ op: 'people.add' }, { 'sec-fetch-site': 'cross-site' }))).status, 403);
  const form = new Request(`${origin}/api/review`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: 'op=x',
  });
  assert.equal((await call(form)).status, 400);
});

test('the cookie names the actor until sign out everywhere or the access end', async () => {
  const root = { ...studio, id: 'cli' };
  const cookieFor = async (p: Person) =>
    new Request(`${origin}/`, {
      headers: { cookie: `${PERSON_COOKIE}=${await issuePersonToken(gate, p, p.accessEndsAt)}` },
    });
  const withCookie = await cookieFor(studio);
  assert.equal((await actorFrom(withCookie, review, gate, S))?.id, studio.id);
  await review.signOutEverywhere(S, root, studio.id);
  assert.equal(await actorFrom(withCookie, review, gate, S), null);

  const rae = (await review.addPerson(S, root, { name: 'Rae', team: 'Acme' })).person;
  const raeCookie = await cookieFor(rae);
  assert.equal((await actorFrom(raeCookie, review, gate, S))?.id, rae.id);
  // Her access ends: the token still verifies, but the store no longer names her.
  const ended = { ...rae, accessEndsAt: new Date(Date.now() - 1000).toISOString() };
  await memory.hset(keyOf(S, 'people'), rae.id, JSON.stringify(ended));
  assert.equal(await actorFrom(raeCookie, review, gate, S), null);
  assert.equal(await actorFrom(new Request(`${origin}/`), review, gate, S), null);
});

test('the API acts in the scope it is given: another client’s person is no one, and a request cannot name a scope', async () => {
  const B = { client: 'bravo', project: 'launch' };
  await review.addClient(studio, { slug: 'bravo', host: 'bravo.studio.test', name: 'Bravo' });
  const bee = (await review.addPerson(B, studio, { name: 'Bea', team: 'Bravo' })).person;
  const rae = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  const cookie = async (p: Person, g = gate) =>
    new Request(`${origin}/`, {
      headers: { cookie: `${PERSON_COOKIE}=${await issuePersonToken(g, p, p.accessEndsAt)}` },
    });
  // A cookie signed to this site's client, for a person of another client: nobody here.
  assert.equal(await actorFrom(await cookie(bee), review, gate, S), null);
  // A cookie signed to another client never verifies on this site's gate, whoever it names.
  assert.equal(await actorFrom(await cookie(rae, { ...gate, client: 'bravo' }), review, gate, S), null);
  assert.equal((await actorFrom(await cookie(rae), review, gate, S))?.id, rae.id);
  // A Client of another client, however they got here, is answered as for an unknown id.
  const edit = await call(post({ op: 'comment.edit', prototype: 'p', id: 'nope', body: 'x' }), bee);
  assert.deepEqual([edit.status, edit.body], [404, { error: 'No such comment.', problems: [] }]);
  assert.equal((await call(get('people'), bee)).status, 404);
  // Naming a scope in the request changes nothing: the op runs in the one it was given.
  await review.setAudience(B, studio, 'p', 'client');
  const asked = await call(get('prototypes', '&client=bravo&project=launch'));
  assert.deepEqual(asked.body.clientFacing, []);
  await call(
    post({ op: 'prototype.audience', prototype: 'q', audience: 'client', client: 'bravo', scope: B }),
  );
  assert.deepEqual((await review.visiblePrototypes(B, studio)).clientFacing, ['p']);
  assert.deepEqual((await review.visiblePrototypes(S, studio)).clientFacing, ['q']);
});

test('every command runs through the same handler', async () => {
  const anchor = {
    prototype: 'p',
    feature: '',
    url: '/p/',
    dials: {},
    target: null,
    offset: null,
    viewport: { width: 1, height: 1 },
  };
  const added = (await call(post({ op: 'comment.add', body: 'First', anchor }))).body.comment;
  const at = { prototype: 'p', id: added.id };
  assert.equal(
    (await call(post({ op: 'comment.reply', prototype: 'p', thread: added.id, body: 'Re' }))).body.comment
      .thread,
    added.id,
  );
  assert.equal((await call(post({ op: 'comment.edit', ...at, body: 'Edited' }))).body.comment.body, 'Edited');
  assert.equal(
    (await call(post({ op: 'comment.resolve', ...at, resolved: true }))).body.comment.status,
    'resolved',
  );
  const triaged = await call(post({ op: 'comment.triage', ...at, triage: { kind: 'copy', state: null } }));
  assert.equal(triaged.body.comment.triage.kind, 'copy');
  assert.equal((await call(get('comments', '&prototype=p'))).body.comments.length, 2);
  assert.equal((await call(post({ op: 'comment.remove', ...at }))).body.removed.length, 2);

  const person = (await call(post({ op: 'people.add', name: 'Rae', team: 'Acme', access: '6m' }))).body
    .person;
  const another = (await call(post({ op: 'people.link', id: person.id }))).body;
  assert.match(another.link, /^\/invite\//);
  assert.equal(another.person.id, person.id);
  const out = (await call(post({ op: 'people.signOut', id: person.id }))).body;
  assert.match(out.link, /^\/invite\//);
  assert.notEqual(out.link, another.link);
  const opened = (await call(post({ op: 'people.access', id: person.id, access: 'open' }))).body.person;
  assert.equal(opened.accessEndsAt, null);
  assert.equal('epoch' in opened, false);
  assert.ok((await call(post({ op: 'people.revoke', id: person.id }))).body.person.revokedAt);
  assert.equal((await call(get('people'))).body.people.length, 2);
  assert.equal((await call(post({ op: 'people.invite', name: 'X', team: 'Y' }))).status, 400);
  assert.equal((await call(post({ op: 'people.reissue', id: person.id }))).status, 400);
  assert.equal((await call(post({ op: 'nope' }))).status, 400);
});

test('a studio’s review function answers JSON 503 when the store is down or missing, never a bare 500', async () => {
  const site = 'https://kv-down.test';
  const env = { GATE_SECRET: gate.secret, KV_REST_API_URL: site, KV_REST_API_TOKEN: 't' };
  const realFetch = globalThis.fetch;
  const quiet = console.error;
  Object.assign(process.env, env);
  try {
    globalThis.fetch = fakeUpstash();
    console.error = () => {};
    const deployed = createReview(upstashKV({ url: site, token: 't' }));
    const acme = await deployed.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
    const signed = { ...gate, site, client: 'acme', since: acme.createdAt };
    const token = await issuePersonToken(signed, { id: 'abc123', epoch: 0, kind: 'client' }, null);
    const signedIn = new Request('https://acme.studio.test/api/review?op=me', {
      headers: { cookie: `${PERSON_COOKIE}=${token}` },
    });
    // A fresh instance each time, so the host is asked of the store, as on a cold start.
    const answer = () => studioHandler(signedIn.clone(), null, hostCache());
    // Working store, a token for a person the store does not have: signed out, in JSON.
    const nobody = await answer();
    assert.equal(nobody.status, 401);
    assert.match(nobody.headers.get('content-type') ?? '', /application\/json/);
    globalThis.fetch = (async () =>
      new Response('{"error":"down"}', { status: 500 })) as unknown as typeof fetch;
    const down = await answer();
    assert.equal(down.status, 503);
    assert.match(down.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(down.headers.get('retry-after'), '30');
    assert.deepEqual(await down.json(), { error: 'The review store did not answer. Try again.' });
    delete process.env.KV_REST_API_URL;
    const missing = await answer();
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: 'This site is not set up yet.' });
    assert.equal(missing.headers.get('retry-after'), null);
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    globalThis.fetch = realFetch;
    console.error = quiet;
  }
});

test('a store that fails during an op is a JSON 503 that says to retry', async () => {
  const broken: KV = {
    ...memoryKV(),
    hgetall: async () => {
      throw new Error('down');
    },
  };
  const res = await handleReview(get('comments', '&prototype=p'), {
    review: createReview(broken),
    actor: studio,
    scope: S,
  });
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '30');
  assert.match((await res.json()).error, /did not answer/);
});

test('comments: a Client never receives an internal comment, and Studio’s Client view matches theirs', async () => {
  const anchor = {
    prototype: 'p',
    feature: '',
    url: '/p/',
    dials: {},
    target: null,
    offset: null,
    viewport: { width: 1, height: 1 },
  };
  const client = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  // The prototype is client-facing, so a Client reaches its comments.
  await review.setAudience(S, studio, 'p', 'client');
  const internal = (await call(post({ op: 'comment.add', body: 'Ours', anchor }))).body.comment;
  assert.equal(internal.audience, 'internal');
  await call(post({ op: 'comment.reply', prototype: 'p', thread: internal.id, body: 'Still ours' }));
  const shared = (await call(post({ op: 'comment.add', body: 'Theirs', anchor, audience: 'client' }))).body
    .comment;
  assert.equal(shared.audience, 'client');
  // A Client asking for an internal thread gets the client-facing one, and their reply follows the thread.
  const theirs = (await call(post({ op: 'comment.add', body: 'Mine', anchor, audience: 'internal' }), client))
    .body.comment;
  assert.equal(theirs.audience, 'client');

  // Sorted: comments made in one millisecond have no set order.
  const ids = (r: { body: Record<string, any> }) => r.body.comments.map((c: { id: string }) => c.id).sort();
  const asClient = await call(get('comments', '&prototype=p'), client);
  assert.deepEqual(ids(asClient), [shared.id, theirs.id].sort());
  assert.equal(JSON.stringify(asClient.body).includes('ours'), false);
  assert.deepEqual(ids(await call(get('comments', '&prototype=p&viewAs=studio'), client)), ids(asClient));
  assert.deepEqual(ids(await call(get('comments', '&prototype=p&viewAs=client'))), ids(asClient));
  assert.equal((await call(get('comments', '&prototype=p'))).body.comments.length, 4);
  assert.equal((await call(get('comments', '&prototype=p&viewAs=studio'))).body.comments.length, 4);

  const bad = await call(get('comments', '&prototype=p&viewAs=editor'));
  assert.equal(bad.status, 422);
  assert.deepEqual(bad.body.problems, ['viewAs: one of studio, client']);
  const badAudience = await call(post({ op: 'comment.add', body: 'x', anchor, audience: 'all' }));
  assert.equal(badAudience.status, 422);
  assert.deepEqual(badAudience.body.problems, ['audience: one of internal, client']);

  // An internal id is not there for a Client, whatever the op.
  const at = { prototype: 'p', id: internal.id };
  for (const body of [
    { op: 'comment.reply', prototype: 'p', thread: internal.id, body: 'x' },
    { op: 'comment.edit', ...at, body: 'x' },
    { op: 'comment.remove', ...at },
    { op: 'comment.resolve', ...at, resolved: true },
  ]) {
    const res = await call(post(body), client);
    assert.equal(res.status, 404, body.op);
    assert.deepEqual(res.body, { error: 'No such comment.', problems: [] });
  }
});

test('prototypes: the index read takes viewAs as comments does, and a Client gets a Client’s view', async () => {
  const client = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  assert.deepEqual((await call(get('prototypes'))).body, { view: 'studio', clientFacing: [] });
  const set = await call(post({ op: 'prototype.audience', prototype: 'sample-list', audience: 'client' }));
  assert.deepEqual(set, { status: 200, body: { prototype: 'sample-list', audience: 'client' } });
  assert.deepEqual((await call(get('prototypes'))).body, { view: 'studio', clientFacing: ['sample-list'] });
  assert.deepEqual((await call(get('prototypes', '&viewAs=client'))).body, {
    view: 'client',
    clientFacing: ['sample-list'],
  });
  assert.deepEqual((await call(get('prototypes', '&viewAs=studio'), client)).body, {
    view: 'client',
    clientFacing: ['sample-list'],
  });
  const bad = await call(get('prototypes', '&viewAs=everyone'));
  assert.equal(bad.status, 422);
  assert.deepEqual(bad.body.problems, ['viewAs: one of studio, client']);
  assert.equal((await call(get('prototypes'), null)).status, 401);
});

test('prototype.audience: Studio only, the slug and value checked, internal unmarks', async () => {
  const client = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  const op = (body: Record<string, unknown>, actor: Person | null = studio) =>
    call(post({ op: 'prototype.audience', ...body }), actor);
  assert.equal((await op({ prototype: 'sample-list', audience: 'client' }, client)).status, 403);
  assert.equal((await op({ prototype: 'sample-list', audience: 'client' }, null)).status, 401);
  const invalid = await op({ prototype: 'guide', audience: 'all' });
  assert.equal(invalid.status, 422);
  assert.deepEqual(invalid.body.problems, [
    'prototype: a prototype slug',
    'audience: one of internal, client',
  ]);
  await op({ prototype: 'sample-list', audience: 'client' });
  assert.equal(await review.audienceOf(S, 'sample-list'), 'client');
  assert.deepEqual((await op({ prototype: 'sample-list', audience: 'internal' })).body, {
    prototype: 'sample-list',
    audience: 'internal',
  });
  assert.equal(await memory.hget(keyOf(S, 'audiences'), 'sample-list'), null);
  // A cross-site POST is refused before the op runs.
  const cross = await handleReview(
    post(
      { op: 'prototype.audience', prototype: 'sample-list', audience: 'client' },
      { 'sec-fetch-site': 'cross-site' },
    ),
    { review, actor: studio, scope: S },
  );
  assert.equal(cross.status, 403);
  assert.equal(await review.audienceOf(S, 'sample-list'), 'internal');
});

test('comments on an internal prototype: a Client gets an empty list and not_found, as for one with none', async () => {
  const anchor = {
    prototype: 'p',
    feature: '',
    url: '/p/',
    dials: {},
    target: null,
    offset: null,
    viewport: { width: 1, height: 1 },
  };
  const client = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  const shared = (await call(post({ op: 'comment.add', body: 'Theirs', anchor, audience: 'client' }))).body
    .comment;
  assert.deepEqual((await call(get('comments', '&prototype=p'), client)).body, { comments: [] });
  assert.deepEqual((await call(get('comments', '&prototype=p&viewAs=client'))).body, { comments: [] });
  assert.equal((await call(get('comments', '&prototype=p'))).body.comments.length, 1);
  const added = await call(post({ op: 'comment.add', body: 'Hi', anchor }), client);
  const unknown = await call(post({ op: 'comment.edit', prototype: 'p', id: 'nope', body: 'x' }), client);
  assert.deepEqual([added.status, added.body], [404, { error: 'No such comment.', problems: [] }]);
  assert.deepEqual([unknown.status, unknown.body], [404, { error: 'No such comment.', problems: [] }]);
  const edited = await call(post({ op: 'comment.edit', prototype: 'p', id: shared.id, body: 'x' }), client);
  assert.deepEqual([edited.status, edited.body], [unknown.status, unknown.body]);
});

test('controls and control.audience: a prototype page reads the marks, and only Studio sets one', async () => {
  const client = (await review.addPerson(S, studio, { name: 'Rae', team: 'Acme' })).person;
  await review.setAudience(S, studio, 'sample-list', 'client');
  const read = (actor: Person | null = studio, prototype = 'sample-list') =>
    call(get('controls', `&prototype=${prototype}`), actor);
  const set = (body: Record<string, unknown>, actor: Person | null = studio) =>
    call(post({ op: 'control.audience', prototype: 'sample-list', ...body }), actor);
  assert.deepEqual((await read()).body, { view: 'studio', dials: {}, variants: [] });
  assert.deepEqual(await set({ kind: 'dial', id: 'Review/density', audience: 'client' }), {
    status: 200,
    body: { prototype: 'sample-list', kind: 'dial', id: 'Review/density', audience: 'client' },
  });
  await set({ kind: 'variant', id: 'Lift', audience: 'client' });
  assert.deepEqual((await read(client)).body, {
    view: 'client',
    dials: { 'Review/density': 'client' },
    variants: ['Lift'],
  });
  assert.equal((await set({ kind: 'dial', id: 'Review/density', audience: 'internal' }, client)).status, 403);
  assert.equal((await set({ kind: 'dial', id: 'Review/density', audience: 'internal' }, null)).status, 401);
  const invalid = await set({ kind: 'dial', id: '', audience: 'client' });
  assert.equal(invalid.status, 422);
  assert.deepEqual(invalid.body.problems, ['id: the control’s name, one line of at most 200 characters']);
  // An internal prototype answers a Client as one that does not exist.
  assert.equal((await read(client, 'secret-plan')).status, 404);
  assert.equal((await read(null)).status, 401);
  assert.equal((await call(get('controls'))).status, 422);
});

test('a client’s hub lists its projects with a build, by slug and name; a project op without a project is 404', async () => {
  const acme = { client: 'acme' };
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await review.addProject(acme, studio, { slug: 'rebrand', name: 'Rebrand' });
  await review.addProject(acme, studio, { slug: 'draft', name: 'Draft' });
  await review.startBuild({ client: 'acme', project: 'rebrand' }, studio, 'a'.repeat(16));
  await review.setBuild({ client: 'acme', project: 'rebrand' }, studio, 'a'.repeat(16));
  const inClient = async (r: Request, actor: Person = studio) => {
    const res = await handleReview(r, { review, actor, scope: acme });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  // Studio also gets the studio's own host, its way back to every client: none until it has one.
  assert.deepEqual((await inClient(get('projects'))).body, {
    projects: [{ slug: 'rebrand', name: 'Rebrand' }],
    studio: null,
  });
  await review.setStudioHost(studio, 'studio.studio.test');
  assert.equal((await inClient(get('projects'))).body.studio, 'studio.studio.test');
  // A Client sees the same projects and never the studio's host.
  const rae = (await review.addPerson(acme, studio, { name: 'Rae', team: 'Acme' })).person;
  assert.deepEqual((await inClient(get('projects'), rae)).body, {
    projects: [{ slug: 'rebrand', name: 'Rebrand' }],
    studio: null,
  });
  assert.equal((await inClient(get('people'))).status, 200);
  for (const r of [
    get('comments', '&prototype=sample-list'),
    get('prototypes'),
    get('controls', '&prototype=sample-list'),
    post({ op: 'comment.add', body: 'x' }),
    post({ op: 'prototype.audience', prototype: 'x', audience: 'client' }),
  ])
    assert.deepEqual(await inClient(r), { status: 404, body: { error: 'No such project.', problems: [] } });
  assert.equal((await inClient(post({ op: 'nope' }))).status, 400);
});

test('on a client’s host the People tab reads and sets one default access, the client’s, and only Studio sets it', async () => {
  const acme = { client: 'acme' };
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await review.setStudioAccess(studio, '6m');
  const rae = (await review.addPerson(acme, studio, { name: 'Rae', team: 'Acme' })).person;
  const inClient = async (r: Request, actor: Person = studio) => {
    const res = await handleReview(r, { review, actor, scope: acme });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  assert.deepEqual((await inClient(get('access'))).body, { access: '6m', mail: 'off' });
  assert.deepEqual((await inClient(post({ op: 'access.set', access: 'open' }))).body, { access: 'open' });
  assert.deepEqual((await inClient(get('access'))).body, { access: 'open', mail: 'off' });
  assert.equal(await review.studioAccess(studio), '6m');
  assert.equal((await inClient(post({ op: 'access.set', access: '3m' }), rae)).status, 403);
  assert.deepEqual((await inClient(get('access'))).body, { access: 'open', mail: 'off' });
});

test('a studio’s review function takes its scope from the host, and the project only when it is the client’s', async () => {
  const site = 'https://kv-s.test';
  const env = { GATE_SECRET: gate.secret, KV_REST_API_URL: site, KV_REST_API_TOKEN: 't' };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, env);
  try {
    globalThis.fetch = fakeUpstash();
    const deployed = createReview(upstashKV({ url: site, token: 't' }));
    const acme = await deployed.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
    await deployed.addProject({ client: 'acme' }, studio, { slug: 'rebrand', name: 'Rebrand' });
    const rae = await deployed.addPerson({ client: 'acme' }, studio, { name: 'Rae', team: 'Acme' });
    const signed = { ...gate, site, client: 'acme', since: acme.createdAt };
    const token = await issuePersonToken(signed, rae.person, null);
    const hosts = hostCache();
    const ask = async (host: string, query: string) => {
      const r = new Request(`https://${host}/api/review?${query}`, {
        headers: { cookie: `${PERSON_COOKIE}=${token}` },
      });
      const res = await studioHandler(r, null, hosts);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    assert.equal((await ask('acme.studio.test', 'op=me')).body.person.client, 'acme');
    // A token signed to the slug alone, without when the client was added, is nobody.
    const unbound = await issuePersonToken({ ...signed, since: '' }, rae.person, null);
    const res = await studioHandler(
      new Request('https://acme.studio.test/api/review?op=me', {
        headers: { cookie: `${PERSON_COOKIE}=${unbound}` },
      }),
      null,
      hosts,
    );
    assert.equal(res.status, 401);
    // A project with no build yet is no project at all, until its pointer is set.
    assert.deepEqual(await ask('acme.studio.test', 'op=me&project=rebrand'), {
      status: 404,
      body: { error: 'Not found.' },
    });
    await deployed.startBuild({ client: 'acme', project: 'rebrand' }, studio, 'acmebuild0000001');
    await deployed.setBuild({ client: 'acme', project: 'rebrand' }, studio, 'acmebuild0000001');
    assert.equal((await ask('acme.studio.test', 'op=prototypes&project=rebrand')).status, 200);
    assert.equal((await ask('acme.studio.test', 'op=prototypes')).status, 404);
    for (const project of ['launch', 'invite', 'a:b', 'Rebrand', ''])
      assert.deepEqual(await ask('acme.studio.test', `op=me&project=${project}`), {
        status: 404,
        body: { error: 'Not found.' },
      });
    // An unknown host is no scope at all, before anything else is read.
    assert.equal((await ask('nobody.studio.test', 'op=me')).status, 404);
    assert.equal((await ask('localhost', 'op=me')).status, 404);
    globalThis.fetch = (async () =>
      new Response('{"error":"down"}', { status: 500 })) as unknown as typeof fetch;
    assert.equal((await ask('bravo.studio.test', 'op=me')).status, 503);
    delete process.env.GATE_SECRET;
    assert.equal((await ask('acme.studio.test', 'op=me')).status, 503);
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    globalThis.fetch = realFetch;
  }
});

test('a People op on a host answer an instance kept from before its client was archived writes nothing, and the slug added again has none of it', async () => {
  const site = 'https://kv-late.test';
  const env = { GATE_SECRET: gate.secret, KV_REST_API_URL: site, KV_REST_API_TOKEN: 't' };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, env);
  try {
    globalThis.fetch = fakeUpstash();
    const clock = { at: Date.now() };
    const kv = upstashKV({ url: site, token: 't' });
    const cli = createReview(kv, { now: () => new Date(clock.at) });
    const host = 'acme.studio.test';
    const ed = await cli.addStudioPerson(studio, { name: 'Ed', team: 'Studio' });
    const old = await cli.addClient(studio, { slug: 'acme', host, name: 'Old Co' });
    const signed = { ...gate, site, client: 'acme', since: old.createdAt };
    const cookie = `${PERSON_COOKIE}=${await issuePersonToken(signed, ed, null)}`;
    // One warm instance: it keeps the host's answer for a minute.
    const hosts = hostCache(() => new Date(clock.at));
    const at = `https://${host}`;
    const send = async (r: Request) => {
      const res = await studioHandler(r, null, hosts);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    const command = (body: unknown) =>
      send(
        new Request(`${at}/api/review`, {
          method: 'POST',
          headers: {
            cookie,
            'content-type': 'application/json',
            origin: at,
            host,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify(body),
        }),
      );
    assert.equal((await send(new Request(`${at}/api/review?op=me`, { headers: { cookie } }))).status, 200);

    // `client archive acme`, both steps; 30 seconds later the same instance still serves the host.
    await cli.archiveClient({ client: 'acme' }, studio);
    await cli.forgetClient({ client: 'acme' }, studio);
    clock.at += 30_000;
    const added = await command({ op: 'people.add', name: 'Bob', team: 'Old Co', kind: 'client' });
    const token = String(added.body.link).split('/invite/')[1];
    assert.deepEqual(added, { status: 404, body: { error: 'No such person.', problems: [] } });
    // Nor does access.set write the gone client's default, or the studio's in its place.
    const set = await command({ op: 'access.set', access: 'open' });
    assert.deepEqual(set, { status: 404, body: { error: 'No such person.', problems: [] } });
    assert.equal(await cli.studioAccess(studio), '3m');
    assert.deepEqual(await kv.hgetall(keyOf({ client: 'acme' }, 'people')), {});
    assert.deepEqual(await kv.hgetall(keyOf({ client: 'acme' }, 'links')), {});

    // After the hold, the slug and host for another company: it holds no Bob, and no link of his signs in.
    clock.at += REUSE_SECONDS * 1000;
    await cli.addClient(studio, { slug: 'acme', host, name: 'New Co' });
    const people = await cli.listPeople({ client: 'acme' }, studio);
    assert.deepEqual(
      people.filter((p) => p.client === 'acme').map((p) => p.name),
      [],
    );
    assert.equal(await cli.peekLink({ client: 'acme' }, token), null);
    assert.equal(await cli.studioAccess(studio), '3m');
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    globalThis.fetch = realFetch;
  }
});

test('people.email: Studio sets, changes and clears an address; people.add takes one; every refusal is named', async () => {
  const added = await call(post({ op: 'people.add', name: 'Rae', team: 'Acme', email: ' Rae@Acme.test ' }));
  assert.equal(added.status, 200);
  assert.equal(added.body.person.email, 'rae@acme.test');
  const id = added.body.person.id;
  const set = (body: Record<string, unknown>, actor: Person | null = studio) =>
    call(post({ op: 'people.email', id, ...body }), actor);
  const changed = await set({ email: 'rae@new.test' });
  assert.deepEqual([changed.status, changed.body.person.email], [200, 'rae@new.test']);
  assert.equal('epoch' in changed.body.person, false);
  assert.equal((await set({ email: null })).body.person.email, null);
  assert.equal((await set({ email: 'rae@new.test' })).body.person.email, 'rae@new.test');
  assert.equal((await set({ email: '' })).body.person.email, null);
  // The list shows it to Studio.
  await set({ email: 'rae@acme.test' });
  const listed = (await call(get('people'))).body.people.find((p: Person) => p.id === id);
  assert.equal(listed.email, 'rae@acme.test');
  // Another person here with that address, by add or by people.email: refused, the field named.
  const dup = await call(post({ op: 'people.add', name: 'Oz', team: 'Acme', email: 'RAE@acme.test' }));
  assert.deepEqual([dup.status, dup.body.problems], [422, ['email: another person’s here']]);
  const kim = (await call(post({ op: 'people.add', name: 'Kim', team: 'Acme' }))).body.person;
  const taken = await call(post({ op: 'people.email', id: kim.id, email: 'rae@acme.test' }));
  assert.deepEqual([taken.status, taken.body.problems], [422, ['email: another person’s here']]);
  // No email sent at all, or one that is no address: 422. An unknown id: 404.
  for (const body of [{}, { email: 'nope' }, { email: 42 }]) {
    const bad = await set(body);
    assert.equal(bad.status, 422, JSON.stringify(body));
    assert.match(bad.body.problems[0], /^email: /);
  }
  assert.equal((await call(post({ op: 'people.email', id: 'nope', email: 'x@acme.test' }))).status, 404);
  // A Client, or someone signed out, sets nothing.
  const client = await review.person(S, kim.id);
  assert.equal((await set({ email: 'x@acme.test' }, client)).status, 403);
  assert.equal((await set({ email: 'x@acme.test' }, null)).status, 401);
  assert.equal((await review.person(S, id))?.email, 'rae@acme.test');
});

test('people.email on the studio’s own host: a client’s person from its section, the studio’s own without one, never another client’s', async () => {
  const site = 'https://kv-mail.test';
  const env = { GATE_SECRET: gate.secret, KV_REST_API_URL: site, KV_REST_API_TOKEN: 't' };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, env);
  try {
    globalThis.fetch = fakeUpstash();
    const deployed = createReview(upstashKV({ url: site, token: 't' }));
    const ed = await deployed.addStudioPerson(studio, { name: 'Ed', team: 'Studio' });
    await deployed.setStudioHost(ed, 'studio.studio.test');
    for (const slug of ['acme', 'bravo']) {
      await deployed.addClient(ed, { slug, host: `${slug}.studio.test`, name: slug });
      await deployed.endProof({ client: slug }, ed);
    }
    const rae = (await deployed.addPerson({ client: 'acme' }, ed, { name: 'Rae', team: 'Acme' })).person;
    const cookie = `${PERSON_COOKIE}=${await issuePersonToken(studioGate({ secret: gate.secret, site }), ed, null)}`;
    const host = 'studio.studio.test';
    const go = async (body: Record<string, unknown>) => {
      const r = new Request(`https://${host}/api/review`, {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
          origin: `https://${host}`,
          host,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify(body),
      });
      const res = await studioHandler(r, null, hostCache());
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    const set = await go({ op: 'people.email', client: 'acme', id: rae.id, email: 'rae@acme.test' });
    assert.deepEqual([set.status, set.body.person.email], [200, 'rae@acme.test']);
    // From bravo's section, or the studio's own, acme's person is no one.
    assert.equal(
      (await go({ op: 'people.email', client: 'bravo', id: rae.id, email: 'x@a.test' })).status,
      404,
    );
    assert.equal((await go({ op: 'people.email', id: rae.id, email: 'x@a.test' })).status, 404);
    // The studio's own people: no client named.
    const own = await go({ op: 'people.email', id: ed.id, email: 'ed@studio.test' });
    assert.deepEqual([own.status, own.body.person.email], [200, 'ed@studio.test']);
    const sam = await go({ op: 'people.add', name: 'Sam', kind: 'studio', email: 'sam@studio.test' });
    assert.equal(sam.body.person.email, 'sam@studio.test');
    assert.equal((await deployed.person({ client: 'acme' }, rae.id))?.email, 'rae@acme.test');
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    globalThis.fetch = realFetch;
  }
});

/** An add on a client's host, as its review function runs it: acme's scope, a mailer, and acme's host from its record. */
const ACME_HOST = 'zebra.studio.test';
const onAcme =
  (mailer: FakeMailer | null, actor: Person | null = studio) =>
  async (body: Record<string, unknown>) => {
    const res = await handleReview(post(body), { review, actor, scope: S, mailer, host: ACME_HOST });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
const tokenOf = (link: string) => link.split('/invite/')[1];

test('people.add with an email mails one invite: to that person, holding their link and their client’s address', async () => {
  const mailer = fakeMailer('Suits & Sandals');
  const added = await onAcme(mailer)({
    op: 'people.add',
    name: 'Rae Chen',
    team: 'Acme',
    email: 'Rae@Acme.test',
  });
  assert.equal(added.status, 200);
  assert.equal(added.body.mailed, 'sent');
  assert.match(added.body.link, /^\/invite\/[\w-]{43}$/);
  assert.equal(mailer.sent.length, 1);
  const [mail] = mailer.sent;
  assert.equal(mail.to, 'rae@acme.test');
  assert.equal(mail.key, `invite-${added.body.person.id}`);
  // The link Studio is shown, whole on the client's own host; the address to sign in at, that host and no other.
  const link = `https://${ACME_HOST}${added.body.link}`;
  for (const part of [mail.text, mail.html]) {
    assert.ok(part.includes(link), 'the link');
    assert.ok(part.includes(`https://${ACME_HOST}`), 'the address');
    assert.equal(
      part.match(/https:\/\/[^/"<\s]+/g)?.every((u) => u === `https://${ACME_HOST}`),
      true,
    );
  }
  assert.match(mail.text, /^Review prototypes for Acme\n/);
  assert.match(mail.text, /Suits & Sandals invited you as Rae Chen\. This link works once, on one device\./);
  assert.match(mail.text, /Next time, sign in with your email at https:\/\/zebra\.studio\.test\n$/);
  assert.match(mail.html, /<a href="https:\/\/zebra\.studio\.test\/invite\/[\w-]{43}"[^>]*>Sign in<\/a>/);
  assert.doesNotMatch(mail.html, /<img|<script/i);
  assert.equal(mail.subject, 'Review prototypes for Acme');
  // The link in the mail is the one that signs them in, once.
  assert.equal((await review.useLink(S, tokenOf(added.body.link)))?.email, 'rae@acme.test');
  const record = await review.mailRecord();
  assert.deepEqual([record.okAt !== null, record.failedAt], [true, null]);
});

test('with mail: false, no email, or no mailer, nothing is sent and the answer is today’s plus mailed: off', async () => {
  const mailer = fakeMailer();
  const off = [
    await onAcme(mailer)({
      op: 'people.add',
      name: 'Rae',
      team: 'Acme',
      email: 'rae@acme.test',
      mail: false,
    }),
    await onAcme(mailer)({ op: 'people.add', name: 'Kim', team: 'Acme' }),
    await onAcme(null)({ op: 'people.add', name: 'Oz', team: 'Acme', email: 'oz@acme.test' }),
    await call(post({ op: 'people.add', name: 'Bo', team: 'Acme', email: 'bo@acme.test' })),
  ];
  for (const { status, body } of off) {
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), ['link', 'mailed', 'person']);
    assert.equal(body.mailed, 'off');
    assert.match(body.link, /^\/invite\/[\w-]{43}$/);
  }
  assert.equal(mailer.sent.length, 0);
  assert.deepEqual(await review.mailRecord(), { okAt: null, failedAt: null });
  // A refused add mails nothing either.
  const bad = await onAcme(mailer)({ op: 'people.add', name: '', team: 'Acme', email: 'x@acme.test' });
  assert.equal(bad.status, 422);
  assert.equal(mailer.sent.length, 0);
});

test('a Studio person added on a client’s host gets no invite: their email sign-in is on the studio’s host, which this one does not know', async () => {
  const mailer = fakeMailer();
  const added = await onAcme(mailer)({
    op: 'people.add',
    name: 'Sam',
    kind: 'studio',
    email: 'sam@studio.test',
  });
  assert.equal(added.status, 200);
  assert.equal(added.body.mailed, 'off');
  assert.equal(mailer.sent.length, 0);
});

test('where how mail stands is not known (pnpm dev with no mail set), access answers mail: null, so no sign-in line shows', async () => {
  const res = await handleReview(get('access'), { review, actor: studio, scope: S, mailUnknown: true });
  assert.deepEqual(await res.json(), { access: '3m', mail: null });
  const mailer = fakeMailer();
  const known = await handleReview(get('access'), { review, actor: studio, scope: S, mailer });
  assert.equal(((await known.json()) as { mail: unknown }).mail, 'on');
});

test('a refused or unreached invite still answers the link, is recorded as a failed code is, and access says failing until a mail goes', async () => {
  const mailer = fakeMailer();
  const add = onAcme(mailer);
  const access = async (actor: Person | null = studio) => {
    const res = await handleReview(get('access'), { review, actor, scope: S, mailer, host: ACME_HOST });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  assert.deepEqual((await access()).body, { access: '3m', mail: 'on' });
  mailer.answer = 'refused';
  const refused = await add({ op: 'people.add', name: 'Rae', team: 'Acme', email: 'rae@acme.test' });
  assert.equal(refused.body.mailed, 'refused');
  assert.match(refused.body.link, /^\/invite\/[\w-]{43}$/);
  assert.equal((await review.useLink(S, tokenOf(refused.body.link)))?.name, 'Rae');
  const failed = await review.mailRecord();
  assert.notEqual(failed.failedAt, null);
  assert.deepEqual((await access()).body, { access: '3m', mail: 'failing' });
  // A mailer that throws is not reached: down, and the person and link stand.
  mailer.answer = 'throw';
  const down = await add({ op: 'people.add', name: 'Kim', team: 'Acme', email: 'kim@acme.test' });
  assert.deepEqual([down.status, down.body.mailed], [200, 'down']);
  assert.equal((await access()).body.mail, 'failing');
  // An add that mails nothing leaves it failing; the next mail that is sent clears it.
  mailer.answer = 'sent';
  await add({ op: 'people.add', name: 'Oz', team: 'Acme', email: 'oz@acme.test', mail: false });
  assert.equal((await access()).body.mail, 'failing');
  assert.equal(
    (await add({ op: 'people.add', name: 'Bo', team: 'Acme', email: 'bo@acme.test' })).body.mailed,
    'sent',
  );
  assert.equal((await access()).body.mail, 'on');
  // A Client never gets the field: access is Studio's alone. Without a mailer it is off.
  const client = await review.person(S, refused.body.person.id);
  const refusedClient = await access(client);
  assert.equal(refusedClient.status, 403);
  assert.equal('mail' in refusedClient.body, false);
  assert.equal('mail' in (await call(get('me'), client)).body, false);
  assert.deepEqual((await call(get('access'))).body, { access: '3m', mail: 'off' });
});

test('the studio hub’s add mails a client’s person their own client’s address, never the studio’s or another client’s; a Studio person the studio’s', async () => {
  const site = 'https://kv-invite.test';
  const env = { GATE_SECRET: gate.secret, KV_REST_API_URL: site, KV_REST_API_TOKEN: 't' };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, env);
  try {
    globalThis.fetch = fakeUpstash();
    const deployed = createReview(upstashKV({ url: site, token: 't' }));
    const ed = await deployed.addStudioPerson(studio, { name: 'Ed', team: 'Studio' });
    await deployed.setStudioHost(ed, 'studio.studio.test');
    // acme on a codename host (S9): the invite names it, not acme.<apex>.
    for (const [slug, host] of [
      ['acme', 'zebra.studio.test'],
      ['bravo', 'bravo.studio.test'],
    ]) {
      await deployed.addClient(ed, { slug, host, name: slug });
      await deployed.endProof({ client: slug }, ed);
    }
    const cookie = `${PERSON_COOKIE}=${await issuePersonToken(studioGate({ secret: gate.secret, site }), ed, null)}`;
    const host = 'studio.studio.test';
    const mailer = fakeMailer();
    const send = async (r: Request) => {
      const res = await studioHandler(r, null, hostCache(), mailer);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    const go = (body: Record<string, unknown>) =>
      send(
        new Request(`https://${host}/api/review`, {
          method: 'POST',
          headers: {
            cookie,
            'content-type': 'application/json',
            origin: `https://${host}`,
            host,
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify(body),
        }),
      );
    const rae = await go({ op: 'people.add', client: 'acme', name: 'Rae', email: 'rae@acme.test' });
    assert.equal(rae.body.mailed, 'sent');
    assert.match(rae.body.link, /^https:\/\/zebra\.studio\.test\/invite\/[\w-]{43}$/);
    const bea = await go({ op: 'people.add', client: 'bravo', name: 'Bea', email: 'bea@bravo.test' });
    const sam = await go({ op: 'people.add', name: 'Sam', kind: 'studio', email: 'sam@studio.test' });
    assert.match(sam.body.link, /^https:\/\/studio\.studio\.test\/invite\//);
    assert.deepEqual(
      mailer.sent.map((m) => [m.to, [...new Set(m.text.match(/https:\/\/[^/\s]+/g))]]),
      [
        ['rae@acme.test', ['https://zebra.studio.test']],
        ['bea@bravo.test', ['https://bravo.studio.test']],
        ['sam@studio.test', ['https://studio.studio.test']],
      ],
    );
    // Each mail holds the link that person's answer holds, and it signs in that person, where they belong.
    const answered = [rae, bea, sam].map((a) => a.body.link);
    assert.deepEqual(
      mailer.sent.map((m, i) => m.text.includes(answered[i])),
      [true, true, true],
    );
    assert.equal((await deployed.peekLink({ client: 'acme' }, tokenOf(rae.body.link)))?.name, 'Rae');
    assert.equal(await deployed.peekLink({ client: 'acme' }, tokenOf(bea.body.link)), null);
    // A client the studio does not have mails no one; access says how mail stands, in every section.
    const nobody = await go({ op: 'people.add', client: 'nope', name: 'Nobody', email: 'no@x.test' });
    assert.equal(nobody.status, 404);
    assert.equal(mailer.sent.length, 3);
    const access = async (query: string) =>
      (await send(new Request(`https://${host}/api/review?op=access${query}`, { headers: { cookie } }))).body;
    assert.deepEqual(await access(''), { access: '3m', mail: 'on' });
    mailer.answer = 'refused';
    const kim = await go({ op: 'people.add', client: 'acme', name: 'Kim', email: 'kim@acme.test' });
    assert.deepEqual([kim.status, kim.body.mailed], [200, 'refused']);
    assert.match(kim.body.link, /^https:\/\/zebra\.studio\.test\/invite\//);
    assert.deepEqual(await access('&client=acme'), { access: '3m', mail: 'failing' });
    assert.equal((await access('')).mail, 'failing');
    // On a client's host, its own record's host; with no mailer in the env, off.
    const acmeCookie = `${PERSON_COOKIE}=${await issuePersonToken(
      {
        ...gate,
        site,
        client: 'acme',
        since: ((await deployed.siteOfHost('zebra.studio.test')) as { createdAt: string }).createdAt,
      },
      ed,
      null,
    )}`;
    const onHost = await studioHandler(
      new Request('https://zebra.studio.test/api/review?op=access', { headers: { cookie: acmeCookie } }),
      null,
      hostCache(),
    );
    assert.deepEqual(await onHost.json(), { access: '3m', mail: 'off' });
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    globalThis.fetch = realFetch;
  }
});

// M13 through /api/review: the owner runs the studio's own people, and a member is told who to ask.

/** Ed owns the studio (beforeEach's Studio person), Mo is a member, Sam another Studio person, Rae a Client here. */
async function owned() {
  const keys = { ...studio, id: KEY_HOLDER };
  const mo = await review.addStudioPerson(keys, { name: 'Mo', team: 'Studio' });
  const sam = await review.addStudioPerson(keys, { name: 'Sam', team: 'Studio' });
  const rae = (await review.addPerson(S, keys, { name: 'Rae', team: 'Acme' })).person;
  await review.setOwner(keys, studio.id);
  return { mo, sam, rae };
}

const onStudio = async (r: Request, actor: Person) => {
  const res = await handleStudioReview(r, { review, actor, host: 'hub.example', mailer: null });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

test('me carries the role, read from the studio’s owner: owner, member, or null for a Client', async () => {
  const { mo, rae } = await owned();
  assert.equal((await call(get('me'))).body.role, 'owner');
  assert.equal((await call(get('me'), mo)).body.role, 'member');
  assert.equal((await call(get('me'), rae)).body.role, null);
  assert.equal((await onStudio(get('me'), mo)).body.role, 'member');
  assert.equal((await onStudio(get('me'), studio)).body.role, 'owner');
});

const NOT_OWNER = 'Only Ed can change the studio’s own people. Ask Ed.';
/** Each owner-only command, on a client's host (`client`) or the studio's own (`studio`), naming Sam where it acts on a person. */
const OWNER_COMMANDS: [string, 'client' | 'studio', (sam: string) => Record<string, unknown>][] = [
  ['people.add studio', 'client', () => ({ op: 'people.add', name: 'Oz', kind: 'studio' })],
  ['people.add', 'studio', () => ({ op: 'people.add', name: 'Oz', kind: 'studio' })],
  ['people.link', 'client', (id) => ({ op: 'people.link', id })],
  ['people.link', 'studio', (id) => ({ op: 'people.link', id })],
  ['people.signOut', 'client', (id) => ({ op: 'people.signOut', id })],
  ['people.signOut', 'studio', (id) => ({ op: 'people.signOut', id })],
  ['people.revoke', 'client', (id) => ({ op: 'people.revoke', id })],
  ['people.revoke', 'studio', (id) => ({ op: 'people.revoke', id })],
  ['people.access', 'client', (id) => ({ op: 'people.access', id, access: '6m' })],
  ['people.access', 'studio', (id) => ({ op: 'people.access', id, access: '6m' })],
  ['people.email', 'client', (id) => ({ op: 'people.email', id, email: 'sam@studio.test' })],
  ['people.email', 'studio', (id) => ({ op: 'people.email', id, email: 'sam@studio.test' })],
  // The dev store's default is the studio's own.
  ['access.set, the studio’s default', 'client', () => ({ op: 'access.set', access: '6m' })],
];

for (const [name, where, body] of OWNER_COMMANDS)
  test(`M13 over /api/review: a member is refused ${name} on the ${where} host with one sentence; the owner is not`, async () => {
    const { mo, sam } = await owned();
    const send = (actor: Person) =>
      where === 'client' ? call(post(body(sam.id)), actor) : onStudio(post(body(sam.id)), actor);
    assert.deepEqual(await send(mo), { status: 403, body: { error: NOT_OWNER, problems: [] } });
    assert.equal((await review.person(S, sam.id))?.revokedAt, null);
    assert.equal((await send(studio)).status, 200);
  });

test('M13 over /api/review: a member adds, links, sets and revokes a client’s people', async () => {
  const { mo, rae } = await owned();
  const kim = await call(post({ op: 'people.add', name: 'Kim', team: 'Acme' }), mo);
  assert.equal(kim.status, 200);
  assert.equal((await call(post({ op: 'people.link', id: kim.body.person.id }), mo)).status, 200);
  assert.equal((await call(post({ op: 'people.access', id: rae.id, access: '6m' }), mo)).status, 200);
  assert.equal((await call(post({ op: 'people.revoke', id: rae.id }), mo)).status, 200);
  assert.equal((await call(get('people'), mo)).status, 200);
});

test('people.add takes a Studio person’s GitHub username on the studio’s host, checked by GitHub’s rule', async () => {
  await owned();
  const max = await onStudio(
    post({ op: 'people.add', name: 'Max', kind: 'studio', github: 'max-example' }),
    studio,
  );
  assert.deepEqual(
    [max.status, max.body.person.github, max.body.person.clients],
    [200, 'max-example', 'all'],
  );
  const bad = await onStudio(post({ op: 'people.add', name: 'Bad', kind: 'studio', github: '-bad' }), studio);
  assert.deepEqual(
    [bad.status, bad.body.problems],
    [422, ['github: Type their username, such as max-example.']],
  );
});

test('a client’s host never sets a GitHub username, the owner’s session included; a Studio person is still added there without one', async () => {
  const { mo } = await owned();
  const ON_STUDIO = { error: 'A GitHub username is set on the studio’s own site.', problems: [] };
  const eve = await call(post({ op: 'people.add', name: 'Eve', kind: 'studio', github: 'eve-example' }));
  assert.deepEqual([eve.status, eve.body], [403, ON_STUDIO]);
  assert.ok(!(await review.listPeople(STUDIO_SITE, studio)).some((p) => p.name === 'Eve'));
  const changed = await call(post({ op: 'people.github', id: mo.id, github: 'other-name' }));
  assert.deepEqual([changed.status, changed.body], [403, ON_STUDIO]);
  assert.equal((await review.person(S, mo.id))?.github, null);
  // What a client's host did before: the owner adds a Studio person there, with no username.
  const oz = await call(post({ op: 'people.add', name: 'Oz', kind: 'studio' }));
  assert.deepEqual([oz.status, oz.body.person.clients], [200, 'all']);
});

test('a people answer carries usernames to the owner on the studio’s host alone: never to a member, never on a client’s host', async () => {
  const { mo } = await owned();
  await review.setGithub(STUDIO_SITE, studio, mo.id, 'mo-example');
  const names = (body: Record<string, any>) =>
    (body.people as { name: string; github?: string | null }[]).map((p) => [p.name, p.github ?? null]);
  const own = await onStudio(get('people'), studio);
  assert.ok(names(own.body).some(([n, g]) => n === 'Mo' && g === 'mo-example'));
  for (const answer of [
    await onStudio(get('people'), mo),
    await call(get('people'), mo),
    await call(get('people')),
  ]) {
    assert.equal(answer.status, 200);
    assert.ok(
      names(answer.body).every(([, g]) => g === null),
      JSON.stringify(answer.body),
    );
  }
  // A person answer on a client's host too: the owner's revoke there names no username.
  const revoked = await call(post({ op: 'people.revoke', id: mo.id }));
  assert.equal(revoked.body.person.github, undefined);
});

test('with no owner set, no session reads or sets a username or the GitHub changes, a Studio person included', async () => {
  const keys = { ...studio, id: KEY_HOLDER };
  const mo = await review.addStudioPerson(keys, { name: 'Mo', team: 'Studio', github: 'mo-example' });
  const NO_OWNER = 'The studio has no owner right now. Ask whoever deploys the studio to set one.';
  assert.deepEqual(await onStudio(get('github.waiting'), mo), {
    status: 403,
    body: { error: NO_OWNER, problems: [] },
  });
  const set = await onStudio(post({ op: 'people.github', id: studio.id, github: 'evil-name' }), mo);
  assert.deepEqual([set.status, set.body.error], [403, NO_OWNER]);
  const add = await onStudio(
    post({ op: 'people.add', name: 'Oz', kind: 'studio', github: 'oz-example' }),
    mo,
  );
  assert.deepEqual([add.status, add.body.error], [403, NO_OWNER]);
  const listed = await onStudio(get('people'), mo);
  assert.ok((listed.body.people as { github?: string }[]).every((p) => p.github === undefined));
  // The key holder still does: the studio folder's commands.
  assert.equal((await review.setGithub(STUDIO_SITE, keys, mo.id, 'mo-other')).github, 'mo-other');
});

test('the studio hub’s clients list each client’s requests (M5): its id, name and who asked, for every studio person', async () => {
  const { mo } = await owned();
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  const asked = await review.fileRequest({ client: 'acme' }, mo, 'Rebrand');
  for (const who of [studio, mo]) {
    const { status, body } = await onStudio(get('clients'), who);
    assert.equal(status, 200);
    const acme = body.clients.find((c: { slug: string }) => c.slug === 'acme');
    assert.deepEqual(acme.requests, [{ id: asked.id, name: 'Rebrand', by: 'Mo' }]);
  }
});

test('the studio hub lists the internal space apart from the clients, with its projects and requests (internal.md)', async () => {
  const { mo } = await owned();
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await review.addClient(studio, { slug: INTERNAL_SPACE, host: 'internal.studio.test', name: 'Internal' });
  await review.endProof({ client: INTERNAL_SPACE }, studio);
  await review.addProject({ client: INTERNAL_SPACE }, studio, { slug: 'site', name: 'Studio site' });
  const asked = await review.fileRequest({ client: INTERNAL_SPACE }, mo, 'Kit');
  const { body } = await onStudio(get('clients'), mo);
  assert.deepEqual(
    body.clients.map((c: { slug: string }) => c.slug),
    ['acme'],
  );
  assert.equal(body.internal.host, 'internal.studio.test');
  assert.equal(body.internal.waiting, false);
  assert.deepEqual(
    body.internal.projects.map((p: { slug: string }) => p.slug),
    ['site'],
  );
  assert.deepEqual(body.internal.requests, [{ id: asked.id, name: 'Kit', by: 'Mo' }]);
});

test('the studio hub has no internal space until the owner adds it', async () => {
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  const { body } = await onStudio(get('clients'), studio);
  assert.equal('internal' in body, false);
});

test('in the internal space Studio’s Client view asks for nothing: the index and the comments are Studio’s', async () => {
  await review.addClient(studio, { slug: INTERNAL_SPACE, host: 'internal.studio.test', name: 'Internal' });
  await review.endProof({ client: INTERNAL_SPACE }, studio);
  await review.addProject({ client: INTERNAL_SPACE }, studio, { slug: 'site', name: 'Studio site' });
  const scope = { client: INTERNAL_SPACE, project: 'site' };
  const at = async (r: Request) => {
    const res = await handleReview(r, { review, actor: studio, scope });
    return (await res.json()) as Record<string, any>;
  };
  const anchor = {
    prototype: 'p',
    feature: '',
    url: '/p/',
    dials: {},
    target: null,
    offset: null,
    viewport: { width: 1, height: 1 },
  };
  await review.add(scope, studio, { body: 'Ours', anchor });
  assert.equal((await at(get('prototypes', '&viewAs=client'))).view, 'studio');
  // An internal comment, which Client view would hide anywhere else.
  assert.equal((await at(get('comments', '&prototype=p&viewAs=client'))).comments.length, 1);
  assert.equal((await at(get('me'))).client, INTERNAL_SPACE);
});

test('the studio page renames a project: any Studio person, the name alone, and never in a client that is not there', async () => {
  const { mo, rae } = await owned();
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await review.endProof({ client: 'acme' }, studio);
  await review.addProject({ client: 'acme' }, studio, { slug: 'product', name: 'Product' });
  const rename = (fields: Record<string, unknown>, who: Person) =>
    onStudio(post({ op: 'project.rename', client: 'acme', project: 'product', ...fields }), who);
  const done = await rename({ name: 'Product design' }, mo);
  assert.deepEqual(
    [done.status, done.body],
    [200, { project: { slug: 'product', name: 'Product design' }, record: 'renamed' }],
  );
  const listed = (await onStudio(get('clients'), studio)).body.clients[0].projects[0];
  assert.deepEqual([listed.slug, listed.name], ['product', 'Product design']);
  assert.equal((await rename({ name: '' }, studio)).status, 422);
  assert.equal((await rename({ project: 'none', name: 'X' }, studio)).status, 404);
  assert.equal((await rename({ client: 'nobody', name: 'X' }, studio)).status, 404);
  assert.equal((await rename({ name: 'Mine' }, rae)).status, 403);
  assert.equal((await review.projectOf({ client: 'acme', project: 'product' }))?.name, 'Product design');
});

test('the studio page reads a shared project’s prototypes from its live build, and none from a build without the list', async () => {
  const acme = { client: 'acme' };
  const at = { client: 'acme', project: 'rebrand' };
  await review.addClient(studio, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
  await review.endProof(acme, studio);
  await review.addProject(acme, studio, { slug: 'rebrand', name: 'Rebrand' });
  await review.addProject(acme, studio, { slug: 'draft', name: 'Draft' });
  const files = memoryFiles();
  const ask = async (project: string, withFiles = files) => {
    const res = await handleStudioReview(get('project.prototypes', `&client=acme&project=${project}`), {
      review,
      actor: studio,
      host: 'hub.example',
      mailer: null,
      files: withFiles,
    });
    return (await res.json()) as Record<string, any>;
  };
  // Not built, or no such project: nothing to list.
  assert.deepEqual(await ask('draft'), { prototypes: null });
  assert.deepEqual(await ask('../x'), { prototypes: null });
  const build = 'a'.repeat(16);
  await review.startBuild(at, studio, build);
  await review.setBuild(at, studio, build);
  // A build from before builds listed their prototypes.
  assert.deepEqual(await ask('rebrand'), { prototypes: null });
  const list = [{ slug: 'checkout', title: 'Checkout', summary: '', status: 'ready', feature: 'pay' }];
  await files.put(
    filePath(at, build, ['_p', 'index.json']),
    new TextEncoder().encode(JSON.stringify(list)),
    'application/json',
  );
  assert.deepEqual(await ask('rebrand'), { prototypes: list });
  // A site with no file store lists nothing.
  assert.deepEqual(await ask('rebrand', null as never), { prototypes: null });
});
