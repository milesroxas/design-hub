import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { checkProjectInput, KEY_HOLDER, type Person } from './model.ts';
import { REQUESTS_MAX, slugOf } from './requests.ts';
import { createReview, type Review, ReviewError } from './service.ts';
import { type KV, keyOf, memoryKV } from './store.ts';

// New project through the review service (M1, M5): who may make one alone,
// requests to the owner, and who reads and removes them.

let kv: KV;
let review: Review;
let owner: Person;
let max: Person;
let jo: Person;

const cli = {
  id: KEY_HOLDER,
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

const ACME = { client: 'acme' };
const PERSONAL = { login: 'miles-example', kind: 'user', create: false, team: null } as const;
const ORG = { login: 'north-studio', kind: 'org', create: true, team: 'north-studio' } as const;

const rejects = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (e: unknown) => e instanceof ReviewError && e.code === code);

beforeEach(async () => {
  kv = memoryKV();
  review = createReview(kv);
  await review.addClient(cli, { slug: 'acme', host: 'acme.test', name: 'Acme' });
  owner = await review.addStudioPerson(cli, { name: 'Miles', team: 'Studio' });
  await review.setOwner(cli, owner.id);
  max = await review.addStudioPerson(cli, { name: 'Max', team: 'Studio' });
  jo = await review.addStudioPerson(cli, { name: 'Jo', team: 'Studio' });
});

test('slugOf and a project’s name: a name as typed, its slug its letters and digits', () => {
  assert.equal(slugOf('Spring Rebrand'), 'spring-rebrand');
  assert.equal(slugOf('  Café / Q3 -- launch!  '), 'cafe-q3-launch');
  assert.equal(slugOf('日本'), '');
  assert.equal(slugOf('a'.repeat(70)).length, 60);
  const named = (name: unknown) => checkProjectInput({ name, slug: 'a' });
  assert.ok(named(' Spring Rebrand ').ok);
  for (const bad of ['', '   ', 'x'.repeat(81), 'a\nb', 'a\u0000b', 'a‮b', 3, null])
    assert.equal(named(bad).ok, false, JSON.stringify(bad));
});

test('the plan: the owner makes on any home, a member on an org that lets members create, anyone else asks', async () => {
  const plan = (who: Person) => review.newProjectPlan(ACME, who, { name: 'Spring Rebrand' });
  await review.setGithubHome(cli, PERSONAL);
  assert.deepEqual(
    { ...(await plan(owner)), request: null },
    {
      may: 'create',
      home: { login: 'miles-example', kind: 'user', team: null },
      owns: true,
      name: 'Spring Rebrand',
      slug: 'spring-rebrand',
      taken: null,
      repoHeld: false,
      request: null,
    },
  );
  assert.equal((await plan(max)).may, 'request');
  await review.setGithubHome(cli, ORG);
  assert.equal((await plan(max)).may, 'create');
  await review.setGithubHome(cli, { ...ORG, create: false });
  assert.equal((await plan(max)).may, 'request');
  assert.equal((await plan(owner)).may, 'create');
  // A slug the client has is taken, with its repo; the repo the slug makes, recorded elsewhere, is held.
  await review.addProject(ACME, cli, { slug: 'spring-rebrand', name: 'Spring Rebrand' });
  assert.deepEqual((await plan(owner)).taken, { repo: null });
  assert.equal((await plan(owner)).repoHeld, false);
  await review.addProject(ACME, cli, {
    slug: 'other',
    name: 'Other',
    repo: 'north-studio/acme-spring-rebrand',
  });
  assert.equal((await plan(owner)).repoHeld, true);
  await review.setRepo(
    { client: 'acme', project: 'spring-rebrand' },
    cli,
    'north-studio/acme-spring-rebrand',
  );
  assert.deepEqual((await plan(owner)).taken, { repo: 'north-studio/acme-spring-rebrand' });
  // A name with no slug is refused.
  await rejects(review.newProjectPlan(ACME, owner, { name: '日本' }), 'invalid');
  assert.equal((await review.newProjectPlan(ACME, owner, { name: '日本', project: 'nihon' })).slug, 'nihon');
});

test('a client’s person never files, reads or removes a request, nor reads the plan', async () => {
  await review.setGithubHome(cli, PERSONAL);
  await review.endProof(ACME, cli);
  const dana = (await review.addPerson(ACME, max, { name: 'Dana', team: 'Acme', kind: 'client' })).person;
  const r = await review.fileRequest(ACME, max, 'Rebrand');
  await rejects(review.fileRequest(ACME, dana, 'Site'), 'forbidden');
  await rejects(review.listRequests(ACME, dana), 'forbidden');
  await rejects(review.removeRequest(ACME, dana, r.id), 'forbidden');
  await rejects(review.newProjectPlan(ACME, dana, { name: 'Site' }), 'forbidden');
  await rejects(review.listRequests(ACME, null), 'unauthorized');
  assert.equal((await review.listRequests(ACME, jo)).length, 1);
});

test('requests: one per name, REQUESTS_MAX a client, removed by their asker or the owner, swept with the client', async () => {
  const r = await review.fileRequest(ACME, max, 'Rebrand');
  assert.deepEqual(r.by, { id: max.id, name: 'Max' });
  await rejects(review.fileRequest(ACME, jo, ' rebrand '), 'invalid');
  await rejects(review.fileRequest(ACME, jo, 'Bad\u0007name'), 'invalid');
  await rejects(review.removeRequest(ACME, jo, r.id), 'forbidden');
  await rejects(review.removeRequest(ACME, owner, 'Rebrand'), 'not_found');
  await review.removeRequest(ACME, owner, r.id);
  assert.deepEqual(await review.listRequests(ACME, jo), []);
  for (let i = 0; i < REQUESTS_MAX; i++) await review.fileRequest(ACME, jo, `Project ${i}`);
  await rejects(review.fileRequest(ACME, jo, 'One more'), 'invalid');
  // A member answers no one's request; the owner's plan reads it.
  const [first] = await review.listRequests(ACME, jo);
  await rejects(review.newProjectPlan(ACME, jo, { request: first.id }), 'forbidden');
  assert.equal((await review.newProjectPlan(ACME, owner, { request: first.id })).request?.id, first.id);
  await review.archiveClient(ACME, cli);
  assert.deepEqual(await kv.hgetall(keyOf(ACME, 'requests')), {});
});
