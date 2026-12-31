// `design-hub project new` and `project drop` (M5, M19): New project on a
// Mac that holds no studio folder. The studio's store is in memory behind its
// Mac door, run in this process; gh is a fake GitHub with a personal home and
// an org home, so nothing here reaches GitHub or the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEY_HOLDER, type Person } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import type { Args } from './lib/cli.ts';
import { fakeMac } from './lib/fake-host.ts';
import type { Gh, GhRan } from './lib/gh.ts';
import { LINK_FILE, readLink, recordedFolder } from './lib/linked.ts';
import { drop, newProject, type ProjectCommandDeps, setup, type spec } from './project.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const NORTH = 'b'.repeat(32);
const ADDRESS = 'studio.north.test';

const cli = {
  id: KEY_HOLDER,
  name: 'CLI',
  team: 'North',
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

const PERSONAL = { login: 'miles-example', kind: 'user', create: false, team: null } as const;
const ORG = { login: 'north-studio', kind: 'org', create: true, team: 'north-studio' } as const;

/** A fake GitHub: who gh is signed in as, the repos there, the org's settings and its team's repos. Every gh run is kept. */
type World = {
  me: string;
  repos: Set<string>;
  /** Repos with a commit, and public ones: neither is a run before's to carry on with. */
  pushed: Set<string>;
  public: Set<string>;
  org: {
    base: string;
    owners: Set<string>;
    membersCreate: boolean;
    /** Each member's membership: pending until they accept the invite, and GitHub refuses them a repo till then. */
    members: Map<string, 'pending' | 'active'>;
  };
  teamRepos: Set<string>;
  /** Answers GitHub refuses, by method and path. */
  refused: Set<string>;
  calls: string[][];
};

// Git as a fresh Mac has it: no settings, and no name to commit with.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

const answer = (status: number, body: unknown = { message: 'Not Found' }): GhRan => ({
  missing: false,
  code: status < 300 ? 0 : 1,
  stdout: `HTTP/2.0 ${status} X\ncontent-type: application/json\n\n${status === 204 ? '' : JSON.stringify(body)}`,
  stderr: status < 300 ? '' : `gh: Not Found (HTTP ${status})`,
  late: false,
});

function create(w: World, owner: string, args: string[]): GhRan {
  const name = args.find((a) => a.startsWith('name='))?.slice(5) ?? '';
  const repo = `${owner}/${name}`;
  if (w.repos.has(repo)) return answer(422, { message: 'name already exists on this account' });
  w.repos.add(repo);
  return answer(201, { full_name: repo, private: args.includes('private=true') });
}

/** The org's own answers: its settings (the base permission to an owner alone), a membership, a new repo, the team's write. */
/** This person's membership of the org: read, or accepted with PATCH. */
function membership(w: World, method: string): GhRan {
  if (!w.org.members.has(w.me)) return answer(404);
  if (method === 'PATCH') w.org.members.set(w.me, 'active');
  return answer(200, { state: w.org.members.get(w.me) });
}

function orgRoute(w: World, method: string, path: string, args: string[]): GhRan | null {
  const owner = w.org.owners.has(w.me);
  if (method === 'GET' && path === '/orgs/north-studio')
    return answer(200, owner ? { default_repository_permission: w.org.base } : {});
  if (path === '/user/memberships/orgs/north-studio') return membership(w, method);
  if (method === 'POST' && path === '/orgs/north-studio/repos')
    return owner || (w.org.membersCreate && w.org.members.get(w.me) === 'active')
      ? create(w, 'north-studio', args)
      : answer(403);
  const team = path.match(/^\/orgs\/north-studio\/teams\/north-studio\/repos\/(.+)$/)?.[1];
  if (method !== 'PUT' || !team || !w.repos.has(team)) return null;
  w.teamRepos.add(`${team}:${args.find((a) => a.startsWith('permission='))}`);
  return answer(204);
}

function route(w: World, method: string, path: string, args: string[]): GhRan {
  if (w.refused.has(`${method} ${path}`)) return answer(403, { message: 'Forbidden' });
  if (path === '/user') return answer(200, { login: w.me });
  const repo = path.match(/^\/repos\/([^/]+\/[^/]+)$/)?.[1];
  if (method === 'GET' && repo)
    return w.repos.has(repo) ? answer(200, { full_name: repo, private: !w.public.has(repo) }) : answer(404);
  // GitHub answers 409 for an empty repo's commits.
  const commits = path.match(/^\/repos\/([^/]+\/[^/]+)\/commits\?per_page=1$/)?.[1];
  if (method === 'GET' && commits && w.repos.has(commits))
    return w.pushed.has(commits)
      ? answer(200, [{ sha: 'a' }])
      : answer(409, { message: 'Git Repository is empty.' });
  if (method === 'POST' && path === '/user/repos') return create(w, w.me, args);
  return orgRoute(w, method, path, args) ?? answer(404);
}

function fakeGithub(w: World): Gh {
  return (args) => {
    w.calls.push(args);
    return route(w, args[2], args[4], args);
  };
}

/** Studio north with client acme; Miles its owner, Max and Jo members with usernames, Eve with none; each with a joined Mac. */
async function aStudio(home: typeof PERSONAL | typeof ORG = PERSONAL) {
  const kv = memoryKV();
  const review = createReview(kv);
  await kv.hset(keyOf('studio', 'mark'), 'id', NORTH);
  await review.setStudioHost(cli, ADDRESS);
  await review.addClient(cli, { slug: 'acme', host: 'acme.north.test', name: 'Acme' });
  await review.endProof({ client: 'acme' }, cli);
  const miles = await review.addStudioPerson(cli, { name: 'Miles', team: 'North', github: 'miles-example' });
  await review.setOwner(cli, miles.id);
  const max = await review.addStudioPerson(cli, { name: 'Max', team: 'North', github: 'max-example' });
  const jo = await review.addStudioPerson(cli, { name: 'Jo', team: 'North', github: 'jo-example' });
  await review.addStudioPerson(cli, { name: 'Eve', team: 'North' });
  await review.setGithubHome(cli, home);
  const w: World = {
    me: 'miles-example',
    repos: new Set(),
    pushed: new Set(),
    public: new Set(),
    org: {
      base: 'none',
      owners: new Set(['miles-example']),
      membersCreate: true,
      members: new Map([
        ['max-example', 'active'],
        ['jo-example', 'active'],
      ]),
    },
    teamRepos: new Set(),
    refused: new Set(),
    calls: [],
  };
  /** Door ops that answer 503, as a studio down mid-run does. */
  const down = new Set<string>();
  const macOf = async (who: Person) => {
    const door = fakeMac(review);
    const fetch = door.mac.fetch;
    door.mac.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const op = (JSON.parse(String(init?.body ?? '{}')) as { op?: string }).op ?? '';
      if (down.has(op)) return Response.json({ error: 'The studio is down.' }, { status: 503 });
      return fetch(input, init);
    }) as typeof globalThis.fetch;
    const macHome = tmp('mac-home');
    await door.join(macHome, NORTH, who, ADDRESS);
    const root = tmp('cwd');
    return {
      home: macHome,
      cwd: root,
      root,
      mac: door.mac,
      gh: fakeGithub(w),
    } as unknown as ProjectCommandDeps;
  };
  const macs = { miles: await macOf(miles), max: await macOf(max), jo: await macOf(jo) };
  type Flags = Args<typeof spec>['flags'];
  const flags = (given: Partial<Flags>): Flags => ({
    studio: ADDRESS,
    client: 'acme',
    project: undefined,
    name: undefined,
    repo: undefined,
    request: undefined,
    track: [],
    into: undefined,
    ...given,
  });
  const make = (who: keyof typeof macs, given: Partial<Flags>) =>
    newProject(flags(given), macs[who]) as Promise<Record<string, unknown>>;
  const remove = (who: keyof typeof macs, given: Partial<Flags>) =>
    drop(flags(given), macs[who]) as Promise<Record<string, unknown>>;
  const projectAt = (slug: string) => review.projectOf({ client: 'acme', project: slug });
  const requests = () => review.listRequests({ client: 'acme' }, cli);
  const pending = async () => (await review.githubPending(miles)).changes;
  return { kv, review, miles, max, jo, w, down, macs, make, remove, projectAt, requests, pending };
}

const code = (want: string) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, want, e.message);
  assert.equal(typeof e.detail?.fix, 'string', want);
  // Plain words only: never gh's or git's own.
  assert.doesNotMatch(e.message, /HTTP \d|gh: |fatal/);
  return true;
};

const posts = (w: World) => w.calls.filter((a) => a[2] === 'POST' || a[2] === 'PUT');

test('the owner on a personal home: a private repo in the home, the project with it, and every member with a username waits for access', async () => {
  const s = await aStudio(PERSONAL);
  const out = await s.make('miles', { name: 'Spring Rebrand' });
  assert.equal(out.state, 'created');
  assert.equal(out.repo, 'miles-example/acme-spring-rebrand');
  assert.deepEqual(out.project, { slug: 'spring-rebrand', name: 'Spring Rebrand' });
  assert.deepEqual(out.created, [
    'the private repo miles-example/acme-spring-rebrand',
    'the project spring-rebrand for acme, with its repo',
  ]);
  assert.deepEqual(out.access, []);
  // The repo is made with the owner's own gh, private, by its slug alone.
  assert.deepEqual(
    posts(s.w).map((a) => a.slice(2)),
    [['POST', '--include', '/user/repos', '-f', 'name=acme-spring-rebrand', '-F', 'private=true']],
  );
  const p = await s.projectAt('spring-rebrand');
  assert.equal(p?.repo?.owner, 'miles-example');
  assert.equal(p?.repo?.by?.id, s.miles.id);
  // Access goes through the waiting list (part 1): a collaborator change for each member with a username, Eve none.
  const ids = (await s.pending()).map((c) => c.id);
  assert.deepEqual(ids, [
    'collaborator:miles-example/acme-spring-rebrand:jo-example',
    'collaborator:miles-example/acme-spring-rebrand:max-example',
  ]);
  assert.deepEqual(out.waiting, [
    'jo-example gets write access to miles-example/acme-spring-rebrand',
    'max-example gets write access to miles-example/acme-spring-rebrand',
  ]);
  assert.match(String(out.next), /--visibility none/);
  assert.match(
    String(out.next),
    /project link --studio studio\.north\.test --client acme --project spring-rebrand --repo miles-example\/acme-spring-rebrand/,
  );
  assert.match(String(out.next), /design-hub github run --studio studio\.north\.test/);
});

test('the owner on an org home: the base permission read first, the repo in the org, the team given write and marked done', async () => {
  const s = await aStudio(ORG);
  const out = await s.make('miles', { name: 'Rebrand' });
  assert.equal(out.repo, 'north-studio/acme-rebrand');
  assert.ok(s.w.calls.some((a) => a[2] === 'GET' && a[4] === '/orgs/north-studio'));
  assert.ok(s.w.repos.has('north-studio/acme-rebrand'));
  assert.ok(s.w.teamRepos.has('north-studio/acme-rebrand:permission=push'));
  assert.deepEqual(out.access, ['the north-studio team got write access to north-studio/acme-rebrand']);
  // The team's write is done: the list asks only for the members to join the team.
  assert.deepEqual(
    (await s.pending()).map((c) => c.kind),
    ['member', 'member'],
  );
  // An org that lets every member see every repo stops before anything is made.
  s.w.org.base = 'read';
  s.w.calls.length = 0;
  await assert.rejects(s.make('miles', { name: 'Other' }), code('org_base_permission'));
  assert.deepEqual(posts(s.w), []);
});

test('a member on an org home whose members may create repos makes it alone, and the team gets write', async () => {
  const s = await aStudio(ORG);
  s.w.me = 'max-example';
  const out = await s.make('max', { name: 'Rebrand' });
  assert.equal(out.state, 'created');
  assert.ok(s.w.repos.has('north-studio/acme-rebrand'));
  assert.ok(s.w.teamRepos.has('north-studio/acme-rebrand:permission=push'));
  assert.deepEqual(out.access, ['the north-studio team got write access to north-studio/acme-rebrand']);
  // Only the owner's Mac reads the list or marks it.
  assert.deepEqual(out.waiting, []);
  assert.equal((await s.projectAt('rebrand'))?.repo?.by?.id, s.max.id);
  // The base permission is the owner's to read: a member's run never asks for it.
  assert.ok(!s.w.calls.some((a) => a[4] === '/orgs/north-studio'));
});

test('a member GitHub refuses a repo to stops in plain words with who to ask, and nothing is made', async () => {
  const s = await aStudio(ORG);
  s.w.me = 'max-example';
  s.w.org.membersCreate = false;
  await assert.rejects(
    s.make('max', { name: 'Rebrand' }),
    (e: Error & { detail?: Record<string, unknown> }) => {
      code('github_refused')(e);
      assert.match(String(e.detail?.fix), /Miles/);
      return true;
    },
  );
  assert.equal(await s.projectAt('rebrand'), null);
  assert.equal(s.w.repos.size, 0);
});

test('a member on a personal home leaves a request: nothing is made, gh never runs', async () => {
  const s = await aStudio(PERSONAL);
  const out = await s.make('max', { name: 'Spring Rebrand' });
  assert.equal(out.state, 'requested');
  assert.deepEqual([out.created, out.access], [[], []]);
  assert.match(String(out.next), /Miles has been asked/);
  assert.deepEqual(s.w.calls, []);
  assert.equal(await s.projectAt('spring-rebrand'), null);
  const [r] = await s.requests();
  assert.deepEqual([r.name, r.by.name], ['Spring Rebrand', 'Max']);
  assert.deepEqual(out.request, { id: r.id, name: 'Spring Rebrand' });
  // The same name again is asked for already.
  await assert.rejects(s.make('jo', { name: 'spring rebrand' }), code('already_asked'));
  // A member cannot answer it, theirs or not.
  await assert.rejects(s.make('max', { request: r.id }), code('not_owner'));
});

test('the owner makes a project from a request: its name from the studio, and the request goes', async () => {
  const s = await aStudio(PERSONAL);
  await s.make('max', { name: 'Spring Rebrand' });
  const [r] = await s.requests();
  const out = await s.make('miles', { request: r.id });
  assert.equal(out.state, 'created');
  assert.deepEqual(out.project, { slug: 'spring-rebrand', name: 'Spring Rebrand' });
  assert.deepEqual(await s.requests(), []);
  assert.ok(
    (await s.pending()).some((c) => c.id === 'collaborator:miles-example/acme-spring-rebrand:max-example'),
  );
  // A request that is gone stops before gh runs.
  s.w.calls.length = 0;
  await assert.rejects(s.make('miles', { request: r.id }), code('request_unknown'));
  assert.deepEqual(s.w.calls, []);
});

test('a repo there already stops unless it is a run before’s: private, empty, recorded on no other project', async () => {
  const s = await aStudio(PERSONAL);
  const repo = 'miles-example/acme-rebrand';
  s.w.repos.add(repo);
  for (const [why, set] of [
    ['it has a commit', s.w.pushed],
    ['it is public', s.w.public],
  ] as const) {
    set.add(repo);
    await assert.rejects(s.make('miles', { name: 'Rebrand' }), code('repo_exists'), why);
    set.delete(repo);
  }
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'other', name: 'Other', repo });
  await assert.rejects(
    s.make('miles', { name: 'Rebrand' }),
    code('repo_exists'),
    'another project records it',
  );
  assert.deepEqual(posts(s.w), []);
  assert.equal(await s.projectAt('rebrand'), null);
  // Private, empty, and recorded nowhere else: carried on with, never made again.
  const t = await aStudio(PERSONAL);
  t.w.repos.add(repo);
  const out = await t.make('miles', { name: 'Rebrand' });
  assert.equal(out.state, 'created');
  assert.deepEqual(posts(t.w), []);
  assert.equal((await t.projectAt('rebrand'))?.repo?.name, 'acme-rebrand');
  // A project by that slug with no repo, or another, stops before gh runs.
  await t.review.addProject({ client: 'acme' }, cli, { slug: 'site', name: 'Site' });
  t.w.calls.length = 0;
  await assert.rejects(t.make('miles', { name: 'Site' }), code('project_exists'));
  assert.deepEqual(t.w.calls, []);
});

test('run again after the studio went down once the repo was made: it carries on, and answers as a clean run', async () => {
  const clean = await (await aStudio(PERSONAL)).make('miles', { name: 'Spring Rebrand' });
  const s = await aStudio(PERSONAL);
  s.down.add('projects.create');
  await assert.rejects(
    s.make('miles', { name: 'Spring Rebrand' }),
    (e: Error & { detail?: Record<string, unknown> }) => {
      code('studio_down')(e);
      assert.deepEqual(e.detail?.created, ['the private repo miles-example/acme-spring-rebrand']);
      assert.match(String(e.detail?.fix), /Run the same command again/);
      return true;
    },
  );
  s.down.clear();
  const again = await s.make('miles', { name: 'Spring Rebrand' });
  for (const key of ['state', 'repo', 'project', 'created', 'access', 'waiting', 'next'])
    assert.deepEqual(again[key], clean[key], key);
  // The repo was made once.
  assert.equal(posts(s.w).length, 1);
});

test('run again after a stop once the project was recorded: access and the request finish, nothing is made twice', async () => {
  const s = await aStudio(ORG);
  const put = 'PUT /orgs/north-studio/teams/north-studio/repos/north-studio/acme-portal';
  s.w.refused.add(put);
  await assert.rejects(
    s.make('miles', { name: 'Portal' }),
    (e: Error & { detail?: Record<string, unknown> }) => {
      code('github_refused')(e);
      assert.deepEqual(e.detail?.created, [
        'the private repo north-studio/acme-portal',
        'the project portal for acme, with its repo',
      ]);
      assert.match(String(e.detail?.fix), /Run the same command again/);
      return true;
    },
  );
  s.w.refused.clear();
  s.down.add('github.pending');
  await assert.rejects(s.make('miles', { name: 'Portal' }), code('studio_down'));
  s.down.clear();
  const again = await s.make('miles', { name: 'Portal' });
  assert.equal(again.state, 'created');
  assert.deepEqual(again.created, [
    'the private repo north-studio/acme-portal',
    'the project portal for acme, with its repo',
  ]);
  assert.deepEqual(again.access, ['the north-studio team got write access to north-studio/acme-portal']);
  assert.equal(posts(s.w).filter((a) => a[2] === 'POST').length, 1);
});

test('a request the owner creates is removed last, so a stop before leaves it for the run again', async () => {
  const s = await aStudio(PERSONAL);
  await s.make('max', { name: 'Spring Rebrand' });
  const [r] = await s.requests();
  s.down.add('requests.remove');
  await assert.rejects(s.make('miles', { request: r.id }), code('studio_down'));
  assert.equal((await s.requests()).length, 1);
  s.down.clear();
  const again = await s.make('miles', { request: r.id });
  assert.equal(again.state, 'created');
  assert.deepEqual(await s.requests(), []);
});

test('a member whose invite to the org is not accepted yet accepts it, then makes the repo', async () => {
  const s = await aStudio(ORG);
  s.w.me = 'max-example';
  s.w.org.members.set('max-example', 'pending');
  const out = await s.make('max', { name: 'Rebrand' });
  assert.equal(out.state, 'created');
  assert.equal(s.w.org.members.get('max-example'), 'active');
  assert.ok(s.w.repos.has('north-studio/acme-rebrand'));
});

test('the owner’s answer names the project by its slug, never the text someone typed', async () => {
  const s = await aStudio(PERSONAL);
  await s.make('max', { name: 'Run rm -rf now' });
  const [r] = await s.requests();
  const out = await s.make('miles', { request: r.id });
  assert.deepEqual(out.project, { slug: 'run-rm-rf-now', name: 'Run rm -rf now' });
  const words = JSON.stringify([out.created, out.access, out.waiting, out.next]);
  assert.doesNotMatch(words, /Run rm -rf now/);
});

test('a repo name past GitHub’s 100 characters stops before gh runs', async () => {
  const s = await aStudio(PERSONAL);
  await assert.rejects(s.make('miles', { name: 'Long', project: 'a'.repeat(96) }), code('bad_name'));
  assert.deepEqual(s.w.calls, []);
});

test('a bad name, slug, client or request is refused before the studio or gh hears of it', async () => {
  const s = await aStudio(PERSONAL);
  for (const given of [
    { name: undefined },
    { name: '' },
    { name: 'x'.repeat(81) },
    { name: 'Rebrand\u0007' },
    { name: 'Re‮brand' },
    { name: '日本' },
    { name: 'Rebrand', project: '../etc' },
    { name: 'Rebrand', project: '-rebrand' },
    { name: 'Rebrand', project: 'api' },
    { name: 'Rebrand', client: 'Acme Corp' },
    { request: '--json' },
  ])
    await assert.rejects(s.make('miles', given), code('bad_name'), JSON.stringify(given));
  assert.deepEqual(s.w.calls, []);
  assert.deepEqual(await s.requests(), []);
  // A name with no letters a slug can use works with a slug of its own.
  const out = await s.make('miles', { name: '日本', project: 'nihon' });
  assert.equal(out.repo, 'miles-example/acme-nihon');
});

test('a request is removed by its id, by the person who asked or the owner, never another member', async () => {
  const s = await aStudio(PERSONAL);
  const rebrand = (await s.make('max', { name: 'Rebrand' })).request as { id: string };
  const site = (await s.make('jo', { name: 'Site' })).request as { id: string };
  await assert.rejects(s.remove('jo', { request: rebrand.id }), code('not_owner'));
  // A name is no way to name one.
  await assert.rejects(s.remove('jo', { name: 'Site' }), code('bad_name'));
  assert.equal((await s.requests()).length, 2);
  const own = await s.remove('jo', { request: site.id });
  assert.equal((own.removed as { name: string }).name, 'Site');
  await s.remove('miles', { request: rebrand.id });
  assert.deepEqual(await s.requests(), []);
  await assert.rejects(s.remove('miles', { request: rebrand.id }), code('request_unknown'));
});

test('no GitHub home yet: everyone stops, nothing is asked for or made', async () => {
  const s = await aStudio(PERSONAL);
  await s.kv.hdel(keyOf('studio', 'settings'), 'githubHome');
  await assert.rejects(s.make('max', { name: 'Rebrand' }), code('no_home'));
  await assert.rejects(s.make('miles', { name: 'Rebrand' }), code('no_home'));
  assert.deepEqual(await s.requests(), []);
  assert.deepEqual(s.w.calls, []);
});

/** One git run for a test's own steps. */
function git(cwd: string, ...args: string[]): string {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout.trim();
}

/** Miles's project spring, made by new, and what setup puts it on the Mac with: git sends its pushes to a local bare repo. */
async function toSetUp() {
  const s = await aStudio(PERSONAL);
  await s.make('miles', { name: 'Spring' });
  const repo = 'miles-example/acme-spring';
  const bare = tmp('origin');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const into = tmp('into');
  const folder = join(into, 'spring');
  const world = { offline: false, scaffolds: [] as string[][] };
  const scaffold = (at: string, tracks: string[]) => {
    world.scaffolds.push([at, ...tracks]);
    mkdirSync(at);
    writeFileSync(join(at, 'package.json'), '{}');
    // As the template: everything of .design-hub but what is named.
    writeFileSync(join(at, '.gitignore'), '.design-hub/*\n!.design-hub/studio.json\n');
    git(at, 'init', '-q', '-b', 'main');
    git(at, 'config', `url.${world.offline ? '/nowhere' : bare}.insteadOf`, `https://github.com/${repo}.git`);
    git(at, 'add', '-A');
    git(
      at,
      '-c',
      'user.name=A',
      '-c',
      'user.email=a@a.test',
      'commit',
      '-q',
      '-m',
      'spring: a Design Hub project',
    );
  };
  const run = (given: Partial<Args<typeof spec>['flags']> = {}, make = scaffold) =>
    setup(
      {
        studio: ADDRESS,
        client: 'acme',
        project: 'spring',
        name: undefined,
        request: undefined,
        track: ['product'],
        into,
        repo: undefined,
        ...given,
      },
      { ...s.macs.miles, userHome: into, scaffold: make },
    );
  return { s, repo, bare, into, folder, world, run };
}

test('setup: the folder made with its tracks, linked, and sent to its empty repo in one push', async () => {
  const t = await toSetUp();
  const out = await t.run();
  assert.deepEqual([out.state, out.folder, out.repo], ['made', t.folder, t.repo]);
  assert.deepEqual(t.world.scaffolds, [[t.folder, 'product']]);
  assert.deepEqual(readLink(t.folder), { studio: 'north', id: NORTH, client: 'acme', project: 'spring' });
  assert.equal(git(t.folder, 'config', '--get', 'remote.origin.url'), `https://github.com/${t.repo}.git`);
  assert.equal(git(t.folder, 'status', '--porcelain'), '');
  assert.equal(git(t.bare, 'rev-parse', 'main'), git(t.folder, 'rev-parse', 'HEAD'));
  assert.match(git(t.bare, 'ls-tree', '-r', '--name-only', 'main'), new RegExp(LINK_FILE));
  assert.equal(
    recordedFolder(t.s.macs.miles.home, { id: NORTH, client: 'acme', project: 'spring' }),
    t.folder,
  );
  // Its name is a person's: setup keeps it.
  assert.equal((await t.s.projectAt('spring'))?.name, 'Spring');
  // Run again once GitHub has it: nothing is made, committed or pushed.
  t.s.w.pushed.add(t.repo);
  writeFileSync(join(t.folder, 'draft.md'), 'mine');
  const again = await t.run();
  assert.deepEqual([again.state, again.folder], ['kept', t.folder]);
  assert.equal(git(t.folder, 'status', '--porcelain'), '?? draft.md');
  assert.equal(t.world.scaffolds.length, 1);
});

test('setup after a stop: a push that failed is carried on with, and a folder that could not be made is gone', async () => {
  const t = await toSetUp();
  const half = (at: string) => {
    mkdirSync(at);
    writeFileSync(join(at, 'package.json'), '{}');
    throw new Error('no network');
  };
  await assert.rejects(t.run({}, half), /no network/);
  assert.equal(existsSync(t.folder), false);
  t.world.offline = true;
  await assert.rejects(t.run(), code('push_failed'));
  git(t.folder, 'config', '--unset', 'url./nowhere.insteadOf');
  git(t.folder, 'config', `url.${t.bare}.insteadOf`, `https://github.com/${t.repo}.git`);
  assert.equal((await t.run()).state, 'made');
  assert.equal(t.world.scaffolds.length, 1);
  assert.equal(git(t.bare, 'rev-parse', 'main'), git(t.folder, 'rev-parse', 'HEAD'));
});

test('setup never touches another folder, a repo with work in it, or a name that fails a check', async () => {
  const t = await toSetUp();
  mkdirSync(t.folder);
  writeFileSync(join(t.folder, 'mine.txt'), 'mine');
  await assert.rejects(t.run(), code('folder_exists'));
  git(t.folder, 'init', '-q');
  git(t.folder, 'remote', 'add', 'origin', 'https://github.com/someone/else.git');
  await assert.rejects(t.run(), code('folder_exists'));
  t.s.w.pushed.add(t.repo);
  await assert.rejects(t.run({ into: tmp('other') }), code('already_started'));
  await assert.rejects(t.run({ track: ['--link'] }), code('bad_name'));
  await assert.rejects(t.run({ project: '../spring' }), code('bad_name'));
  assert.deepEqual(t.world.scaffolds, []);
});
