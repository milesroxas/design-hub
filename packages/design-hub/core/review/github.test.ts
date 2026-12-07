import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { changeId, checkChange, checkHome, waitingOf } from './github.ts';
import { KEY_HOLDER, type Person } from './model.ts';
import { createReview, type Review, ReviewError } from './service.ts';
import { type KV, keyOf, memoryKV } from './store.ts';

// The studio's GitHub changes (M6, M19) through the review service: what is
// queued for each home of section 3 (an org, a personal account, a repo
// anywhere else), on each event that makes a change newly true, and what the
// owner's Mac reads and reports back.

let clock = 0;
let kv: KV;
let review: Review;
let owner: Person;
let max: Person;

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
  clock = Date.parse('2030-01-01T00:00:00Z');
  kv = memoryKV();
  review = createReview(kv, {
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
    codeKey: 'k'.repeat(32),
  });
  await kv.hset(
    keyOf('studio', 'clients'),
    'acme',
    JSON.stringify({
      slug: 'acme',
      host: 'acme.test',
      name: 'Acme',
      access: null,
      createdAt: '',
      archivedAt: null,
      provenAt: null,
    }),
  );
  owner = await review.addStudioPerson(cli, { name: 'Miles', team: 'Studio', github: 'miles-example' });
  await review.setOwner(cli, owner.id);
  max = await review.addStudioPerson(cli, { name: 'Max', team: 'Studio', github: 'max-example' });
});

const project = (slug: string, repo: string | null) =>
  review.addProject(ACME, cli, { slug, name: slug, repo });

const pending = async () => (await review.githubPending(owner)).changes;
const words = async () => (await pending()).map((c) => c.id);

test('a personal home: each member with a username on each repo in it, never the owner, never a repo elsewhere', async () => {
  await project('rebrand', 'miles-example/rebrand');
  await project('site', 'Miles-Example/site');
  await project('theirs', 'acme-corp/site');
  await project('none', null);
  const set = await review.setGithubHome(owner, PERSONAL);
  assert.equal(set.waiting, 2);
  assert.deepEqual(await words(), [
    'collaborator:miles-example/rebrand:max-example',
    'collaborator:miles-example/site:max-example',
  ]);
  for (const c of await pending()) assert.equal('person' in c && c.person, max.id);
  assert.deepEqual(await review.githubWaiting(owner), { [max.id]: 2 });
  // Again changes nothing.
  assert.equal((await review.setGithubHome(owner, PERSONAL)).waiting, 2);
  assert.equal((await pending()).length, 2);
});

test('an org home: each member into the studio’s one team, and the team on each repo in the org', async () => {
  await project('rebrand', 'north-studio/rebrand');
  await project('theirs', 'acme-corp/site');
  await review.setGithubHome(owner, ORG);
  assert.deepEqual(await words(), [
    'member:north-studio/north-studio:max-example',
    'team-repo:north-studio/north-studio:north-studio/rebrand',
  ]);
  assert.deepEqual(await review.githubWaiting(owner), { [max.id]: 1 });
  // Max in the team, the team still waiting on the repo: still one.
  const [join] = await pending();
  await review.githubDone(owner, [join.id]);
  assert.deepEqual(await review.githubWaiting(owner), { [max.id]: 1 });
  await review.githubDone(
    owner,
    (await pending()).map((c) => c.id),
  );
  assert.deepEqual(await review.githubWaiting(owner), {});
  assert.deepEqual(await pending(), []);
  // Done stays done, and the store keeps only the marks.
  assert.deepEqual(Object.keys(await kv.hgetall(keyOf('studio', 'github'))).length, 2);
});

test('an org home: a member waits to join the team with no repo the owner recorded, and counts the repos a member made', async () => {
  await review.setGithubHome(owner, ORG);
  // No repo at all: Max still waits to join, with nothing to count yet.
  assert.deepEqual(await words(), ['member:north-studio/north-studio:max-example']);
  assert.deepEqual(await review.githubWaiting(owner), {});
  // A project Max made in the org: no team change from a member's record, but the team holds it.
  await review.addProject(ACME, max, { slug: 'site', name: 'Site', repo: 'north-studio/acme-site' });
  const jo = await review.addStudioPerson(cli, { name: 'Jo', team: 'Studio', github: 'jo-example' });
  assert.deepEqual(await words(), [
    'member:north-studio/north-studio:jo-example',
    'member:north-studio/north-studio:max-example',
  ]);
  assert.deepEqual(await review.githubWaiting(owner), { [jo.id]: 1, [max.id]: 1 });
});

test('a repo elsewhere never waits, on either home', async () => {
  await project('theirs', 'acme-corp/site');
  for (const home of [PERSONAL, ORG]) {
    await review.setGithubHome(owner, home);
    assert.ok(
      (await words()).every((id) => !id.includes('acme-corp')),
      home.kind,
    );
  }
});

test('whatever makes a pair newly true puts it on the list: a repo set, a person added, a username from join', async () => {
  await review.setGithubHome(owner, PERSONAL);
  assert.deepEqual(await pending(), []);
  // A project's repo set in the home.
  await project('rebrand', null);
  await review.setRepo({ client: 'acme', project: 'rebrand' }, cli, 'miles-example/rebrand');
  assert.deepEqual(await words(), ['collaborator:miles-example/rebrand:max-example']);
  // A studio person added with a username.
  const jo = await review.addStudioPerson(owner, { name: 'Jo', team: 'Studio', github: 'jo-example' });
  assert.ok((await words()).includes('collaborator:miles-example/rebrand:jo-example'));
  // A member gains a username when their Mac joins, only when they have none, and only by GitHub's rule.
  const pat = await review.addStudioPerson(owner, { name: 'Pat', team: 'Studio' });
  const joinAs = async (who: Person, name: unknown) => {
    const { code, secret } = await review.startDevice('A Mac');
    await review.approveDevice(who, code);
    return review.collectDevice(secret, undefined, name);
  };
  await joinAs(pat, '-bad-');
  assert.equal((await review.listPeople('studio', cli)).find((p) => p.id === pat.id)?.github, null);
  await joinAs(pat, 'pat-example');
  assert.ok((await words()).includes('collaborator:miles-example/rebrand:pat-example'));
  await joinAs(jo, 'someone-else');
  assert.equal((await review.listPeople('studio', cli)).find((p) => p.id === jo.id)?.github, 'jo-example');
  // A Client never gets a username, so nothing waits for one.
  await rejects(review.addPerson(ACME, cli, { name: 'Rae', team: 'Acme', github: 'rae-example' }), 'invalid');
});

test('a change with a name GitHub would not take is never a change, and listing writes nothing', async () => {
  const bad = [
    { kind: 'collaborator', repo: 'miles-example/rebrand', user: '-max', person: max.id },
    { kind: 'collaborator', repo: 'rebrand', user: 'max-example', person: max.id },
    { kind: 'collaborator', repo: 'miles-example/rebrand; rm -rf', user: 'max-example', person: max.id },
    { kind: 'member', org: 'north-studio', team: 'North Studio', user: 'max-example', person: max.id },
    { kind: 'member', org: 'north studio', team: 'north-studio', user: 'max-example', person: max.id },
    { kind: 'team-repo', org: 'north-studio', team: 'north-studio', repo: 'acme-corp/site' },
    { kind: 'merge', repo: 'miles-example/rebrand' },
    null,
  ];
  for (const c of bad) assert.equal(checkChange(c), null, JSON.stringify(c));
  // The list is worked out, never stored: reading it leaves the store as it was.
  await project('rebrand', 'miles-example/rebrand');
  await review.setGithubHome(owner, PERSONAL);
  assert.equal((await pending()).length, 1);
  assert.deepEqual(await kv.hgetall(keyOf('studio', 'github')), {});
});

test('a home is refused unless every name holds; a changed home leaves the old one’s changes out of the list', async () => {
  for (const home of [
    { ...PERSONAL, login: 'not a name' },
    { ...PERSONAL, team: 'north' },
    { ...ORG, team: null },
    { ...ORG, team: 'Bad Team' },
    { ...ORG, kind: 'enterprise' },
  ]) {
    assert.equal(checkHome(home), null, JSON.stringify(home));
    await rejects(review.setGithubHome(owner, home), 'invalid');
  }
  await project('rebrand', 'miles-example/rebrand');
  await review.setGithubHome(owner, PERSONAL);
  assert.equal((await pending()).length, 1);
  await review.setGithubHome(owner, ORG);
  // Nothing of the personal home is run against the org; its repo moves nowhere. Max still waits to join the team.
  assert.deepEqual(await words(), ['member:north-studio/north-studio:max-example']);
});

test('only the owner sets the home, reads the changes, marks them done, or sees who waits', async () => {
  await project('rebrand', 'miles-example/rebrand');
  await review.setGithubHome(owner, PERSONAL);
  await rejects(review.setGithubHome(max, ORG), 'forbidden');
  await rejects(review.githubPending(max), 'forbidden');
  await rejects(review.githubDone(max, await words()), 'forbidden');
  await rejects(review.githubWaiting(max), 'forbidden');
  assert.equal((await pending()).length, 1);
  // An id that is not pending is left as it is.
  assert.deepEqual(await review.githubDone(owner, ['nope', 7]), []);
});

test('waitingOf counts each member’s repos, and nobody with nothing waiting', () => {
  const repos = [
    { host: 'github', owner: 'north-studio', name: 'a' },
    { host: 'github', owner: 'north-studio', name: 'b' },
  ] as const;
  const at = { invited: false };
  const member = {
    kind: 'member',
    org: 'north-studio',
    team: 'north-studio',
    user: 'max-example',
    person: 'max',
  } as const;
  const teamRepo = {
    kind: 'team-repo',
    org: 'north-studio',
    team: 'north-studio',
    repo: 'north-studio/b',
  } as const;
  const people = [
    { id: 'max', github: 'max-example' },
    { id: 'jo', github: 'jo-example' },
  ];
  assert.deepEqual(waitingOf([{ ...member, ...at, id: changeId(member) }], people, [...repos]), { max: 2 });
  assert.deepEqual(waitingOf([{ ...teamRepo, ...at, id: changeId(teamRepo) }], people, [...repos]), {
    max: 1,
    jo: 1,
  });
  assert.deepEqual(waitingOf([], people, [...repos]), {});
});
