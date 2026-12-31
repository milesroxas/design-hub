// `design-hub work` on a member's Mac that holds no studio folder (M8, M9,
// M19): the studio's store in memory behind its Mac door, run in this
// process; gh a fake GitHub that knows what the member can reach and the
// invites waiting for them, and clones from a local bare repo; git real, in
// temp folders, each copy's origin a GitHub address git sends to the bare
// repo instead. Nothing reaches GitHub or the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEY_HOLDER, MAC_APIS, type Person } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import { fakeMac } from './lib/fake-host.ts';
import type { Gh, GhRan } from './lib/gh.ts';
import { type ProjectDeps, recordedFolder, writeLink } from './lib/linked.ts';
import { run as project } from './project.ts';
import { APP, type WorkDeps, run as work } from './work.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));

// Git as a fresh Mac has it: no global or system settings, a name to commit with.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.test',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.test',
});

const NORTH = 'a'.repeat(32);
const ADDRESS = 'studio.north.test';
const LINK = { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' };
const WANT = { id: NORTH, client: 'acme', project: 'rebrand' };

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
const ORG = { login: 'north-studio', kind: 'org', create: false, team: 'north-studio' } as const;

/** One git run for the test's own steps; a failure fails the test, with git's words. */
function git(cwd: string, ...args: string[]): string {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout.trim();
}

/** A local bare repo standing in for `name` on GitHub, its main holding the project's link, and a copy that points at it. */
function aRepo(name: string) {
  const url = `https://github.com/${name}.git`;
  const bare = tmp('origin');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const point = (copy: string) => {
    git(copy, 'config', `url.${bare}.insteadOf`, url);
    git(copy, 'remote', 'set-url', 'origin', url);
  };
  const seed = tmp('seed');
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'remote', 'add', 'origin', url);
  git(seed, 'config', `url.${bare}.insteadOf`, url);
  writeLink(seed, LINK);
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'link');
  git(seed, 'push', '-q', '-u', 'origin', 'main');
  /** Someone else pushes a new commit to main; answers it. */
  const push = (file: string, text = file) => {
    writeFileSync(join(seed, file), text);
    git(seed, 'add', '-A', '--force');
    git(seed, 'commit', '-q', '-m', file);
    git(seed, 'push', '-q', 'origin', 'main');
    return git(seed, 'rev-parse', 'HEAD');
  };
  return { name, bare, point, push };
}

/**
 * A fake GitHub as the member's gh sees it: who is signed in, the repos they
 * can reach, the repo invitations and org invites waiting for them, and the
 * bare repos a clone copies. Every gh run is kept.
 */
type World = {
  me: string | null;
  reach: Set<string>;
  repoInvites: Map<number, string>;
  orgInvites: Set<string>;
  /** What accepting an org's invite brings: the repos its studio team has. */
  orgRepos: Map<string, string[]>;
  repos: Map<string, ReturnType<typeof aRepo>>;
  calls: string[][];
};

const ran = (code: number, stdout = '', stderr = ''): GhRan => ({
  missing: false,
  code,
  stdout,
  stderr,
  late: false,
});
const answer = (status: number, body: unknown = { message: 'Not Found' }): GhRan =>
  ran(
    status < 300 ? 0 : 1,
    `HTTP/2.0 ${status} X\ncontent-type: application/json\n\n${status === 204 ? '' : JSON.stringify(body)}`,
    status < 300 ? '' : `gh: Not Found (HTTP ${status})`,
  );

function api(w: World, method: string, path: string, args: string[]): GhRan {
  if (path === '/user') return answer(200, { login: w.me });
  const repo = path.match(/^\/repos\/([^/]+\/[^/]+)$/)?.[1];
  if (repo) return w.reach.has(repo) ? answer(200, { full_name: repo }) : answer(404);
  if (path === '/user/repository_invitations?per_page=100')
    return answer(
      200,
      [...w.repoInvites].map(([id, full_name]) => ({ id, repository: { full_name } })),
    );
  const invite = Number(path.match(/^\/user\/repository_invitations\/(\d+)$/)?.[1]);
  if (method === 'PATCH' && w.repoInvites.has(invite)) {
    w.reach.add(String(w.repoInvites.get(invite)));
    w.repoInvites.delete(invite);
    return answer(204);
  }
  const org = path.match(/^\/user\/memberships\/orgs\/([^/]+)$/)?.[1];
  if (!org || !w.orgInvites.has(org)) return answer(404);
  if (method === 'GET') return answer(200, { state: 'pending' });
  if (!args.includes('state=active')) return answer(422);
  w.orgInvites.delete(org);
  for (const r of w.orgRepos.get(org) ?? []) w.reach.add(r);
  return answer(200, { state: 'active' });
}

function fakeGithub(w: World): Gh {
  return (args) => {
    w.calls.push(args);
    if (!w.me) return ran(4, '', 'To get started with GitHub CLI, please run:  gh auth login');
    if (args[0] === 'repo' && args[1] === 'clone') {
      const repo = w.repos.get(args[2]);
      if (!repo || !w.reach.has(args[2])) return ran(1, '', 'GraphQL: Could not resolve to a Repository');
      spawnSync('git', ['clone', '-q', repo.bare, args[3]]);
      repo.point(args[3]);
      return ran(0);
    }
    return api(w, args[2], args[4], args);
  };
}

/**
 * Studio north with client acme and project rebrand, Miles its owner and
 * Max a member, Max's Mac joined. `repo` is rebrand's repo, recorded by the
 * key holder; `home` the studio's GitHub home.
 */
async function aStudio({
  repo = 'miles-example/rebrand' as string | null,
  home = PERSONAL as typeof PERSONAL | typeof ORG,
} = {}) {
  const kv = memoryKV();
  const review = createReview(kv);
  await kv.hset(keyOf('studio', 'mark'), 'id', NORTH);
  await review.setStudioHost(cli, ADDRESS);
  await review.addClient(cli, { slug: 'acme', host: 'acme.north.test', name: 'Acme' });
  await review.endProof({ client: 'acme' }, cli);
  await review.addProject({ client: 'acme' }, cli, { slug: 'rebrand', name: 'Rebrand', repo });
  const miles = await review.addStudioPerson(cli, { name: 'Miles', team: 'North', github: 'miles-example' });
  await review.setOwner(cli, miles.id);
  const max = await review.addStudioPerson(cli, { name: 'Max', team: 'North', github: 'max-example' });
  await review.setGithubHome(cli, home);
  const door = fakeMac(review);
  const macHome = tmp('mac-home');
  await door.join(macHome, NORTH, max, ADDRESS);
  const into = tmp('developer');
  const w: World = {
    me: 'max-example',
    reach: new Set(),
    repoInvites: new Map(),
    orgInvites: new Set(),
    orgRepos: new Map(),
    repos: new Map(),
    calls: [],
  };
  const gh = fakeGithub(w);
  // The person's home folder: --into defaults to its Developer folder, and Design is looked in too.
  const userHome = tmp('user');
  const deps = { home: macHome, cwd: into, root: into, mac: door.mac, gh, userHome } as unknown as WorkDeps;
  const run = (
    flags: Partial<{ studio: string; client: string; project: string; into: string | undefined }> = {},
  ) =>
    work(
      { positionals: [], flags: { studio: ADDRESS, client: 'acme', project: 'rebrand', into, ...flags } },
      deps,
    ) as Promise<Record<string, unknown>>;
  /** A repo on the fake GitHub, by its bare stand-in. */
  const onGithub = (name: string) => {
    const r = aRepo(name);
    w.repos.set(name, r);
    return r;
  };
  return { review, door, macHome, into, userHome, w, deps, run, onGithub };
}

const code = (want: string, message?: RegExp) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, want, e.message);
  assert.equal(typeof e.detail?.fix, 'string', want);
  if (message) assert.match(e.message, message);
  // Plain words only: never git's or gh's own.
  assert.doesNotMatch(e.message, /fatal|GraphQL|HTTP \d|gh auth login/);
  return true;
};

const projects = (home: string) => JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8'));

test('cloned: a Mac with no copy clones the repo into --into with gh, records the folder, and says what is next', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  const out = await s.run();
  const folder = join(s.into, 'rebrand');
  assert.deepEqual(
    { ...out, session: undefined, next: undefined },
    {
      studio: ADDRESS,
      client: 'acme',
      project: 'rebrand',
      folder,
      state: 'cloned',
      linked: true,
      session: undefined,
      next: undefined,
    },
  );
  assert.match(String(out.next), /pnpm install in .*rebrand, then start it there with pnpm dev --open/);
  // No app named: started here, and the user is told to open the folder as a new session.
  assert.equal((out.session as { how: string }).how, 'by_hand');
  assert.match(String(out.next), /open .*rebrand as a new Claude session/);
  assert.deepEqual(
    s.w.calls.find((a) => a[0] === 'repo'),
    ['repo', 'clone', 'miles-example/rebrand', folder],
  );
  assert.equal(recordedFolder(s.macHome, WANT), folder);
  assert.deepEqual(projects(s.macHome), { [`${NORTH}/acme/rebrand`]: folder });
});

test('found and updated: the recorded copy gets main’s latest by a fast-forward, with no gh call', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  const { folder } = await s.run();
  const tip = r.push('NEW.md');
  s.w.calls.length = 0;
  const out = await s.run();
  assert.deepEqual([out.folder, out.state], [folder, 'found']);
  assert.equal(git(String(folder), 'rev-parse', 'HEAD'), tip);
  assert.deepEqual(s.w.calls, []);
});

test('uncommitted work: a fast-forward that touches none of it goes ahead, and keeps it', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  const folder = String((await s.run()).folder);
  // The session hook's upgrade leaves package.json changed on every Mac; a draft is not committed yet.
  writeFileSync(join(folder, 'package.json'), '{}');
  writeFileSync(join(folder, 'draft.md'), 'mine');
  const tip = r.push('NEW.md');
  const out = await s.run();
  assert.deepEqual([out.folder, out.state], [folder, 'found']);
  assert.equal(git(folder, 'rev-parse', 'HEAD'), tip);
  assert.equal(readFileSync(join(folder, 'draft.md'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(folder, 'package.json'), 'utf8'), '{}');
});

test('found but not updated: a change git would touch, another branch, or a copy that moved on its own are left as they were', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  r.push('NEW.md');
  const folder = String((await s.run()).folder);
  const before = git(folder, 'rev-parse', 'HEAD');
  // A change here to a file GitHub's latest changes too.
  writeFileSync(join(folder, 'NEW.md'), 'mine');
  r.push('NEW.md', 'theirs');
  const dirty = await s.run();
  assert.deepEqual(
    [dirty.folder, dirty.state, dirty.why],
    [folder, 'not_updated', 'This copy has changes of its own that the latest of main would touch.'],
  );
  assert.match(
    String(dirty.next),
    /^It was left as it was: This copy has changes of its own that the latest of main would touch\. .*offer to commit or set aside those changes with the user, then get the latest of main\. Then: Run pnpm install/,
  );
  assert.equal(git(folder, 'rev-parse', 'HEAD'), before);
  assert.equal(readFileSync(join(folder, 'NEW.md'), 'utf8'), 'mine');
  // Another branch.
  git(folder, 'checkout', '-q', '-b', 'idea');
  assert.match(String((await s.run()).next), /This copy is on branch idea, not main\./);
  // A commit of its own that GitHub does not have, and GitHub's own: never merged here.
  git(folder, 'checkout', '-q', 'main');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'draft');
  const mine = git(folder, 'rev-parse', 'HEAD');
  assert.match(String((await s.run()).next), /This copy and main on GitHub have each moved on\./);
  assert.equal(git(folder, 'rev-parse', 'HEAD'), mine);
});

test('an ignored local file the latest would bring is never overwritten', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  r.push('.gitignore', 'local.env\n');
  const folder = String((await s.run()).folder);
  const before = git(folder, 'rev-parse', 'HEAD');
  writeFileSync(join(folder, 'local.env'), 'SECRET=mine');
  // Someone commits a file by that name anyway.
  r.push('local.env', 'SECRET=theirs');
  const out = await s.run();
  assert.equal(out.state, 'not_updated');
  assert.equal(readFileSync(join(folder, 'local.env'), 'utf8'), 'SECRET=mine');
  assert.equal(git(folder, 'rev-parse', 'HEAD'), before);
});

test('the work goes on in a session started in the project’s folder, opened by the app Claude runs in', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  const folder = join(s.into, 'rebrand');
  type Session = { how: string; url?: string; prompt: string };
  const session = async (entrypoint: string | undefined, cwd = s.into) => {
    Object.assign(s.deps, { entrypoint, cwd });
    const out = await s.run();
    return { session: out.session as Session, next: String(out.next) };
  };

  const desktop = await session('claude-desktop');
  assert.equal(desktop.session.how, 'desktop');
  const url = new URL(String(desktop.session.url));
  assert.equal(`${url.protocol}//${url.host}${url.pathname}`, 'claude://code/new');
  assert.equal(url.searchParams.get('folder'), folder);
  assert.equal(url.searchParams.get('q'), desktop.session.prompt);
  assert.match(
    desktop.session.prompt,
    /Start the Design Hub project rebrand for the client acme: run pnpm install/,
  );
  assert.ok(desktop.next.includes(`open '${desktop.session.url}'`));
  // A quoted shell word: the link holds no quote of its own.
  assert.doesNotMatch(String(desktop.session.url), /'/);

  const terminal = await session('cli');
  assert.equal(terminal.session.how, 'terminal');
  const cli = new URL(String(terminal.session.url));
  assert.equal(cli.protocol, 'claude-cli:');
  assert.equal(cli.searchParams.get('cwd'), folder);
  assert.match(terminal.next, /press Enter there/);

  const t3 = await session('t3-code');
  assert.deepEqual([t3.session.how, t3.session.url], ['t3', undefined]);
  assert.match(t3.next, /t3_project_create \(workspaceRoot .*rebrand, title rebrand\)/);
  assert.match(t3.next, /t3_thread_launch/);

  // The desktop app opens a project from its own list: nothing is started or linked.
  const app = await session(APP);
  assert.deepEqual([app.session.how, app.session.url], ['app', undefined]);
  assert.match(app.next, /pick it in the list at the left/);
  assert.doesNotMatch(app.next, /pnpm|open '/);

  // An app with no link: started here, and the user opens the folder.
  assert.equal((await session('claude-vscode')).session.how, 'by_hand');

  // Already in the project's folder, or below it: this session goes on.
  for (const cwd of [folder, join(folder, 'prototypes')]) {
    const here = await session('claude-desktop', cwd);
    assert.equal(here.session.how, 'here');
    assert.match(here.next, /^Run pnpm install in /);
  }
});

test('a copy five folders below ~/Developer, or in ~/Design where the setup app puts projects, is found: never a second copy', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  for (const at of [
    join(s.userHome, 'Developer', 'roxas', 'clients', 'north', 'design-hub', 'rebrand'),
    join(s.userHome, 'Design', 'Rebrand'),
  ]) {
    rmSync(join(s.macHome, 'projects.json'), { force: true });
    mkdirSync(join(at, '..'), { recursive: true });
    spawnSync('git', ['clone', '-q', r.bare, at]);
    r.point(at);
    s.w.calls.length = 0;
    const out = await s.run({ into: undefined });
    assert.deepEqual([out.folder, out.state], [at, 'found']);
    assert.deepEqual(s.w.calls, []);
    rmSync(at, { recursive: true });
  }
});

test('moved and found: a copy moved below --into is found by its link file and recorded again', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  const first = String((await s.run()).folder);
  const moved = join(s.into, 'roxas', 'clients', 'rebrand-copy');
  mkdirSync(join(moved, '..'), { recursive: true });
  renameSync(first, moved);
  s.w.calls.length = 0;
  const out = await s.run();
  assert.deepEqual([out.folder, out.state], [moved, 'found']);
  assert.equal(recordedFolder(s.macHome, WANT), moved);
  // Never a second copy (M9): gh was not asked to clone.
  assert.deepEqual(s.w.calls, []);
});

test('a project in a folder of its repo: the project folder is where its link file is', async () => {
  const s = await aStudio();
  const r = s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  // Move the link into site/ on GitHub.
  const seed = tmp('mover');
  spawnSync('git', ['clone', '-q', r.bare, seed]);
  mkdirSync(join(seed, 'site'));
  renameSync(join(seed, '.design-hub'), join(seed, 'site', '.design-hub'));
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'move');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const out = await s.run();
  assert.deepEqual([out.folder, out.state], [join(s.into, 'rebrand', 'site'), 'cloned']);
  // And found there next time, up to date.
  assert.equal((await s.run()).state, 'found');
});

test('invite accepted, then cloned: a repo invitation for exactly that repo, never another', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  s.w.repoInvites.set(7, 'someone-else/other');
  s.w.repoInvites.set(9, 'miles-example/rebrand');
  const out = await s.run();
  assert.equal(out.state, 'cloned');
  const patches = s.w.calls.filter((a) => a[2] === 'PATCH').map((a) => a[4]);
  assert.deepEqual(patches, ['/user/repository_invitations/9']);
  assert.ok(s.w.repoInvites.has(7));
});

test('on an org home: the org’s invite is accepted, which brings the studio team’s repo', async () => {
  const s = await aStudio({ repo: 'north-studio/rebrand', home: ORG });
  s.onGithub('north-studio/rebrand');
  s.w.orgInvites.add('north-studio');
  s.w.orgRepos.set('north-studio', ['north-studio/rebrand']);
  const out = await s.run();
  assert.equal(out.state, 'cloned');
  assert.deepEqual(
    s.w.calls.find((a) => a[2] === 'PATCH'),
    ['api', '--method', 'PATCH', '--include', '/user/memberships/orgs/north-studio', '-f', 'state=active'],
  );
});

test('no access in the studio’s home: plain words naming the owner, nothing cloned', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  await assert.rejects(
    s.run(),
    (e: Error & { detail?: Record<string, unknown> }) =>
      code('no_repo_access', /^You need access to this project’s repo\. Ask Miles for it\.$/)(e) &&
      // Two GitHub accounts on one Mac: the fix names the one gh uses.
      /gh on this Mac is signed in as max-example\./.test(String(e.detail?.fix)),
  );
  assert.ok(!s.w.calls.some((a) => a[0] === 'repo'));
});

test('no access to a repo elsewhere: it is managed by its owner', async () => {
  const s = await aStudio({ repo: 'acme-corp/site' });
  s.onGithub('acme-corp/site');
  await assert.rejects(
    s.run(),
    code(
      'no_repo_access',
      /^You need access to this project’s repo\. It is managed by acme-corp: ask them for it\.$/,
    ),
  );
  // Not the studio's home: no org invite is looked for.
  assert.ok(!s.w.calls.some((a) => a[4]?.startsWith('/user/memberships')));
});

test('no repo: stops before anything reaches GitHub', async () => {
  const s = await aStudio({ repo: null });
  await assert.rejects(s.run(), code('no_repo', /no GitHub repo yet/));
  assert.deepEqual(s.w.calls, []);
});

test('not joined: a studio this Mac never joined stops before the door or GitHub is asked', async () => {
  const s = await aStudio();
  await assert.rejects(
    s.run({ studio: 'studio.south.test' }),
    (e: Error & { detail?: Record<string, unknown> }) =>
      code('not_joined')(e) && /design-hub join --studio studio\.south\.test/.test(String(e.detail?.fix)),
  );
  assert.deepEqual(s.door.seen, []);
  assert.deepEqual(s.w.calls, []);
});

test('a folder named after the repo already there: it stops and leaves it as it is', async () => {
  const s = await aStudio();
  s.onGithub('miles-example/rebrand');
  s.w.reach.add('miles-example/rebrand');
  mkdirSync(join(s.into, 'rebrand'));
  writeFileSync(join(s.into, 'rebrand', 'notes.md'), 'mine');
  await assert.rejects(s.run(), code('folder_exists'));
  assert.equal(readFileSync(join(s.into, 'rebrand', 'notes.md'), 'utf8'), 'mine');
  assert.deepEqual(s.w.calls, []);
});

test('gh signed out: the member signs in as themselves, never as the studio’s home', async () => {
  const s = await aStudio();
  s.w.me = null;
  await assert.rejects(s.run(), (e: Error & { detail?: Record<string, unknown> }) => {
    code('gh_signed_out')(e);
    assert.match(String(e.detail?.fix), /sign in with their own GitHub account/);
    assert.doesNotMatch(String(e.detail?.fix), /studio’s GitHub home/);
    return true;
  });
});

test('M19: a repo from the studio that fails GitHub’s rules, or a bad slug, never reaches gh or git', async () => {
  const s = await aStudio();
  const real = s.deps.mac.fetch;
  for (const bad of ['-x/rebrand', 'acme/..', 'acme/a b', 'acme', 'a/b/c']) {
    s.deps.mac.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const response = await real(input, init);
      const body = (await response.json()) as Record<string, unknown>;
      const project = { slug: 'rebrand', name: 'Rebrand', repo: bad };
      return new Response(JSON.stringify({ ...body, project, api: MAC_APIS }), { status: 200 });
    }) as typeof fetch;
    await assert.rejects(s.run(), code('bad_name'), bad);
  }
  s.deps.mac.fetch = real;
  await assert.rejects(s.run({ client: '--upload-pack=x' }), code('bad_name'));
  await assert.rejects(s.run({ project: '../rebrand' }), code('bad_name'));
  assert.deepEqual(s.w.calls, []);
});

test('project link records its folder in projects.json too', async () => {
  const s = await aStudio();
  const root = tmp('linked');
  await project(
    {
      positionals: ['link'],
      flags: {
        studio: ADDRESS,
        client: 'acme',
        project: 'rebrand',
        name: undefined,
        repo: undefined,
        request: undefined,
        track: [],
        into: undefined,
      },
    },
    { ...s.deps, root, cwd: root } as ProjectDeps,
  );
  assert.equal(recordedFolder(s.macHome, WANT), root);
});
