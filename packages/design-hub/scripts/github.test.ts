// `design-hub github run` and the session hook's ask on a Mac that holds no
// studio folder, and the two GitHub ops of the Mac door (M6, M15, M19). The
// studio's store is in memory behind its Mac door, run in this process; gh
// is a fake GitHub with an org, a personal account and a client's org, so
// nothing here reaches GitHub or the network.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEY_HOLDER, MAC_API, type Person, STUDIO_SITE } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import { hostCache } from '../server/hosts.ts';
import { localStudio } from '../server/local.ts';
import { macDoor } from '../server/mac.ts';
import { run as github, githubAsk, type spec } from './github.ts';
import type { Args } from './lib/cli.ts';
import { fakeDeps, fakeMac, noMac } from './lib/fake-host.ts';
import type { Gh, GhRan } from './lib/gh.ts';
import { type ProjectDeps, writeLink } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';
import { readStudio } from './lib/studios.ts';
import { run as studio, spec as studioSpec } from './studio.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const NORTH = 'a'.repeat(32);
const ADDRESS = 'studio.north.test';
const ACME = 'acme.north.test';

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

/**
 * A fake GitHub: who gh is signed in as (null: signed out), the accounts
 * there, the orgs (base permission, owners, teams and their members), the
 * repos and their collaborators, and each team's repos. Every gh run is kept.
 */
type World = {
  missing: boolean;
  me: string | null;
  users: Set<string>;
  orgs: Map<string, { base: string; create: boolean; owners: Set<string>; teams: Map<string, Set<string>> }>;
  repos: Map<string, Set<string>>;
  /** Invites sent and not accepted yet, as `<repo>:<user>` or `<org>/<team>:<user>`; `accept` takes one up. */
  invites: Set<string>;
  teamRepos: Set<string>;
  /** The scopes gh's sign-in holds, as GitHub names them in X-OAuth-Scopes; null, a token that names none. */
  scopes: string | null;
  calls: string[][];
};

/** The person accepts an invite: they become a collaborator, or a member of the team. */
function accept(w: World, where: string, user: string) {
  w.invites.delete(`${where}:${user}`);
  const [org, team] = where.split('/');
  const members = w.orgs.get(org)?.teams.get(team);
  if (members) members.add(user);
  else w.repos.get(where)?.add(user);
}

function world(): World {
  return {
    missing: false,
    me: 'miles-example',
    users: new Set(['miles-example', 'max-example', 'jo-example']),
    orgs: new Map([
      [
        'north-studio',
        {
          base: 'none',
          create: false,
          owners: new Set(['miles-example']),
          teams: new Map([['north-studio', new Set()]]),
        },
      ],
      ['acme-corp', { base: 'read', create: true, owners: new Set(['rae-example']), teams: new Map() }],
    ]),
    repos: new Map([
      ['miles-example/rebrand', new Set()],
      ['north-studio/rebrand', new Set()],
      ['acme-corp/site', new Set()],
    ]),
    invites: new Set(),
    teamRepos: new Set(),
    scopes: 'admin:org, gist, read:org, repo',
    calls: [],
  };
}

const ran = (code: number, stdout: string, stderr = ''): GhRan => ({
  missing: false,
  code,
  stdout,
  stderr,
  late: false,
});

/** What `gh api --include` prints for a status and a body. */
const answer = (status: number, body: unknown = { message: 'Not Found' }): GhRan =>
  ran(
    status < 300 ? 0 : 1,
    `HTTP/2.0 ${status} X\ncontent-type: application/json\n\n${status === 204 ? '' : JSON.stringify(body)}`,
    status < 300 ? '' : `gh: Not Found (HTTP ${status})`,
  );

/** One gh api call: its method, its path, and a `-f key=value` field. */
type Call = { me: string; method: string; path: string; field: (k: string) => string | undefined };

function userRoute(w: World, c: Call): GhRan | null {
  if (c.method === 'GET' && c.path === '/user') {
    const signed = answer(200, { login: c.me });
    if (w.scopes === null) return signed;
    return { ...signed, stdout: signed.stdout.replace('\n', `\nX-Oauth-Scopes: ${w.scopes}\n`) };
  }
  const user = c.path.match(/^\/users\/([^/]+)$/);
  if (c.method !== 'GET' || !user) return null;
  if (w.orgs.has(user[1])) return answer(200, { login: user[1], type: 'Organization' });
  return w.users.has(user[1]) ? answer(200, { login: user[1], type: 'User' }) : answer(404);
}

type Org = World['orgs'] extends Map<string, infer O> ? O : never;

function membershipRoute(w: World, c: Call, team: Set<string>, where: string, user: string): GhRan {
  const invite = `${where}:${user}`;
  if (c.method === 'GET') {
    if (team.has(user)) return answer(200, { state: 'active' });
    return w.invites.has(invite) ? answer(200, { state: 'pending' }) : answer(404);
  }
  if (c.method !== 'PUT' || !w.users.has(user)) return answer(404);
  w.invites.add(invite);
  return answer(200, { state: 'pending' });
}

function teamRepoRoute(w: World, c: Call, slug: string, repo: string): GhRan {
  if (c.method !== 'PUT' || !w.repos.has(repo)) return answer(404);
  w.teamRepos.add(`${slug}:${repo}:${c.field('permission')}`);
  return answer(204);
}

function teamRoute(w: World, c: Call, org: Org, rest: string): GhRan {
  if (c.method === 'POST' && rest === '/teams') {
    const name = String(c.field('name'));
    org.teams.set(name, new Set());
    return answer(201, { slug: name });
  }
  const t = rest.match(/^\/teams\/([^/]+)(\/.*)?$/);
  const team = t ? org.teams.get(t[1]) : undefined;
  if (!t || !team) return answer(404);
  const tail = t[2] ?? '';
  if (c.method === 'GET' && !tail) return answer(200, { slug: t[1] });
  const member = tail.match(/^\/memberships\/([^/]+)$/);
  if (member) return membershipRoute(w, c, team, `${c.path.split('/')[2]}/${t[1]}`, member[1]);
  const repo = tail.match(/^\/repos\/([^/]+\/[^/]+)$/);
  return repo ? teamRepoRoute(w, c, t[1], repo[1]) : answer(404);
}

/** Someone's membership of the org: active in any of its teams, pending while an invite to one is open; DELETE ends either. */
function orgMembershipRoute(w: World, c: Call, org: Org, name: string, user: string): GhRan {
  const invites = [...w.invites].filter((i) => i.startsWith(`${name}/`) && i.endsWith(`:${user}`));
  const active = [...org.teams.values()].some((t) => t.has(user));
  if (c.method === 'GET') {
    if (active) return answer(200, { state: 'active' });
    return invites.length ? answer(200, { state: 'pending' }) : answer(404);
  }
  if (c.method !== 'DELETE') return answer(404);
  for (const t of org.teams.values()) t.delete(user);
  for (const i of invites) w.invites.delete(i);
  return answer(204);
}

function orgRoute(w: World, c: Call): GhRan | null {
  const m = c.path.match(/^\/orgs\/([^/]+)(\/.*)?$/);
  if (!m) return null;
  const org = w.orgs.get(m[1]);
  if (!org) return answer(404);
  const owner = org.owners.has(c.me);
  const rest = m[2] ?? '';
  if (c.method === 'GET' && !rest)
    return answer(200, {
      login: m[1],
      members_can_create_repositories: org.create,
      ...(owner ? { default_repository_permission: org.base } : {}),
    });
  if (!owner) return answer(403, { message: 'Must be an owner' });
  const member = rest.match(/^\/memberships\/([^/]+)$/);
  return member ? orgMembershipRoute(w, c, org, m[1], member[1]) : teamRoute(w, c, org, rest);
}

/** A repo's open invites, each with an id (its place among every invite, plus one), and one cancelled by its id. */
function invitationsRoute(w: World, c: Call): GhRan | null {
  const m = c.path.match(/^\/repos\/([^/]+\/[^/]+)\/invitations(?:\/(\d+))?$/);
  if (!m) return null;
  if (!w.repos.has(m[1])) return answer(404);
  const all = [...w.invites];
  if (c.method === 'DELETE') {
    const invite = all[Number(m[2]) - 1];
    if (!invite?.startsWith(`${m[1]}:`)) return answer(404);
    w.invites.delete(invite);
    return answer(204);
  }
  const open = all.flatMap((i, at) =>
    i.startsWith(`${m[1]}:`) ? [{ id: at + 1, invitee: { login: i.slice(m[1].length + 1) } }] : [],
  );
  return answer(200, open);
}

function collaboratorRoute(w: World, c: Call): GhRan | null {
  const m = c.path.match(/^\/repos\/([^/]+)\/([^/]+)\/collaborators\/([^/]+)$/);
  if (!m) return null;
  const repo = w.repos.get(`${m[1]}/${m[2]}`);
  if (!repo || m[1] !== c.me) return answer(404);
  if (c.method === 'GET') return repo.has(m[3]) ? answer(204) : answer(404);
  if (c.method === 'DELETE') {
    repo.delete(m[3]);
    return answer(204);
  }
  if (!w.users.has(m[3])) return answer(404);
  if (repo.has(m[3])) return answer(204);
  w.invites.add(`${m[1]}/${m[2]}:${m[3]}`);
  return answer(201, { id: 1 });
}

function fakeGithub(w: World): Gh {
  return (args) => {
    w.calls.push(args);
    if (w.missing) return { missing: true, code: null, stdout: '', stderr: '', late: false };
    if (!w.me) return ran(4, '', 'To get started with GitHub CLI, please run:  gh auth login');
    const [, , method, , path] = args;
    const c: Call = {
      me: w.me,
      method,
      path,
      field: (k) => args.find((a) => a.startsWith(`${k}=`))?.split('=')[1],
    };
    return (
      userRoute(w, c) ?? orgRoute(w, c) ?? invitationsRoute(w, c) ?? collaboratorRoute(w, c) ?? answer(404)
    );
  };
}

/**
 * Studio north's store with its own host and client acme; Miles its owner
 * and Max a member with a username, each with a joined Mac of their own,
 * and a project folder linked to the studio. The GitHub home is set by the
 * test, as `github home` would.
 */
async function aStudio() {
  const kv = memoryKV();
  const review = createReview(kv);
  await kv.hset(keyOf('studio', 'mark'), 'id', NORTH);
  await review.setStudioHost(cli, ADDRESS);
  await review.addClient(cli, { slug: 'acme', host: ACME, name: 'Acme' });
  await review.endProof({ client: 'acme' }, cli);
  const miles = await review.addStudioPerson(cli, { name: 'Miles', team: 'North', github: 'miles-example' });
  await review.setOwner(cli, miles.id);
  const max = await review.addStudioPerson(cli, { name: 'Max', team: 'North', github: 'max-example' });
  const macOf = async (who: Person) => {
    const door = fakeMac(review);
    const home = tmp('mac-home');
    const token = await door.join(home, NORTH, who, ADDRESS);
    const root = tmp('project');
    writeLink(root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
    return { door, home, root, token };
  };
  const owner = await macOf(miles);
  const member = await macOf(max);
  const w = world();
  const deps = (mac = owner, gh: Gh = fakeGithub(w)) =>
    ({ home: mac.home, cwd: mac.root, root: mac.root, mac: mac.door.mac, gh }) as unknown as ProjectDeps & {
      gh: Gh;
    };
  type Ran = {
    studio: string;
    home: string;
    done: { id: string; change: string; state: string }[];
    failed: { id: string; change: string; code: string; fix: string }[];
    left: number;
  };
  const run = (mac = owner, flags: Partial<Args<typeof spec>['flags']> = {}, gh?: Gh) =>
    github(
      { positionals: ['run'], flags: { home: undefined, studio: undefined, ...flags } },
      deps(mac, gh),
    ) as Promise<Ran>;
  const pending = async () => (await review.githubPending(miles)).changes;
  return { kv, review, miles, max, owner, member, w, deps, run, pending };
}

const code = (want: string) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, want, e.message);
  assert.equal(typeof e.detail?.fix, 'string', want);
  return true;
};

/** Every argument a gh run got: fixed words, or names that passed GitHub's rules, and never a bare repo name. */
function argsHold(w: World) {
  for (const args of w.calls) {
    assert.deepEqual(args.slice(0, 4), ['api', '--method', args[2], '--include']);
    for (const a of args) assert.match(a, /^[\w./=-]+$/, a);
    if (args[4].includes('/repos/')) assert.match(args[4], /\/repos\/[\w.-]+\/[\w.-]+(\/|$)/);
  }
}

test('a personal home: run invites each member on each repo; the invite waits until it is accepted, then it is done', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  assert.equal((await s.pending()).length, 1);
  const out = await s.run();
  assert.deepEqual(out, {
    studio: ADDRESS,
    home: 'miles-example',
    done: [
      {
        id: 'collaborator:miles-example/rebrand:max-example',
        change: 'max-example gets write access to miles-example/rebrand',
        state: 'invited',
      },
    ],
    failed: [],
    left: 1,
  });
  assert.ok(s.w.invites.has('miles-example/rebrand:max-example'));
  assert.deepEqual(
    s.w.calls.find((a) => a[2] === 'PUT'),
    [
      'api',
      '--method',
      'PUT',
      '--include',
      '/repos/miles-example/rebrand/collaborators/max-example',
      '-f',
      'permission=push',
    ],
  );
  // The invite stays on the list, marked, and the row still counts it.
  assert.deepEqual(
    (await s.pending()).map((c) => [c.id, c.invited]),
    [['collaborator:miles-example/rebrand:max-example', true]],
  );
  assert.deepEqual((await s.review.githubWaiting(s.miles)).waiting, { [s.max.id]: 1 });
  // Still open: left alone, nothing put again.
  s.w.calls.length = 0;
  assert.deepEqual(
    (await s.run()).done.map((d) => d.state),
    ['open'],
  );
  assert.equal(s.w.calls.filter((a) => a[2] === 'PUT').length, 0);
  // Accepted: done, and off the list.
  accept(s.w, 'miles-example/rebrand', 'max-example');
  assert.deepEqual(
    (await s.run()).done.map((d) => d.state),
    ['already'],
  );
  assert.deepEqual(await s.pending(), []);
  argsHold(s.w);
  // Again: nothing waits, and gh is not run at all.
  s.w.calls.length = 0;
  assert.deepEqual((await s.run()).done, []);
  assert.deepEqual(s.w.calls, []);
});

test('an invite that lapsed is sent again; the hook names only what has not been sent', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const ask = () => githubAsk({ home: s.owner.home, root: s.owner.root, mac: s.owner.door.mac });
  assert.match(String((await ask())?.systemMessage), /max-example gets write access/);
  await s.run();
  // Sent and waiting: the session start says nothing of it again.
  assert.equal(await ask(), null);
  // GitHub drops an invite not accepted in 7 days.
  s.w.invites.clear();
  const out = await s.run();
  assert.deepEqual(
    out.done.map((d) => d.state),
    ['invited'],
  );
  assert.ok(s.w.invites.has('miles-example/rebrand:max-example'));
});

test('already a collaborator counts as done, with nothing put', async () => {
  const s = await aStudio();
  s.w.repos.get('miles-example/rebrand')?.add('max-example');
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const out = await s.run();
  assert.equal(out.done[0].state, 'already');
  assert.ok(!s.w.calls.some((a) => a[2] === 'PUT'));
  assert.deepEqual(await s.pending(), []);
});

test('an org home: the member into the studio’s team, the team on the repo, the base permission read before each', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, ORG);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'north-studio/rebrand',
  });
  const out = await s.run();
  assert.deepEqual(
    out.done.map((d) => [d.change, d.state]),
    [
      ['max-example is invited to north-studio and its north-studio team', 'invited'],
      ['the north-studio team gets write access to north-studio/rebrand', 'added'],
    ],
  );
  assert.ok(s.w.invites.has('north-studio/north-studio:max-example'));
  assert.ok(s.w.teamRepos.has('north-studio:north-studio/rebrand:push'));
  // One read of the org before each of the two changes.
  assert.equal(s.w.calls.filter((a) => a[2] === 'GET' && a[4] === '/orgs/north-studio').length, 2);
  assert.deepEqual(
    (await s.pending()).map((c) => c.kind),
    ['member'],
  );
  // The membership still pending: left alone. Accepted: done.
  assert.deepEqual(
    (await s.run()).done.map((d) => d.state),
    ['open'],
  );
  accept(s.w, 'north-studio/north-studio', 'max-example');
  assert.deepEqual(
    (await s.run()).done.map((d) => d.state),
    ['already'],
  );
  assert.deepEqual(await s.pending(), []);
  argsHold(s.w);
});

test('an org whose members see every repo stops before anything changes, and the changes wait', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, ORG);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'north-studio/rebrand',
  });
  const org = s.w.orgs.get('north-studio');
  if (org) org.base = 'read';
  await assert.rejects(s.run(), code('org_base_permission'));
  assert.ok(!s.w.calls.some((a) => a[2] !== 'GET'));
  assert.equal((await s.pending()).length, 2);
});

test('a repo elsewhere is never run: nothing waits, gh is never called', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, ORG);
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'site', name: 'Site', repo: 'acme-corp/site' });
  // Max waits to join the team alone: no change names the repo elsewhere.
  assert.deepEqual(
    (await s.pending()).map((c) => c.id),
    ['member:north-studio/north-studio:max-example'],
  );
  assert.ok(!s.w.calls.some((a) => a.join(' ').includes('acme-corp')));
});

test('plain stops: gh missing, signed out, signed in as someone else, an unknown username, the studio down', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  s.w.missing = true;
  await assert.rejects(s.run(), code('gh_missing'));
  s.w.missing = false;
  s.w.me = null;
  await assert.rejects(s.run(), code('gh_signed_out'));
  s.w.me = 'jo-example';
  await assert.rejects(s.run(), code('gh_wrong_account'));
  s.w.me = 'miles-example';
  s.w.users.delete('max-example');
  // An unknown username stops that change alone: the run reports it, with its fix, and the change waits.
  const out = await s.run();
  assert.deepEqual(
    out.failed.map((f) => [f.change, f.code, typeof f.fix]),
    [['max-example gets write access to miles-example/rebrand', 'unknown_user', 'string']],
  );
  assert.equal(out.left, 1);
  assert.equal((await s.pending()).length, 1);
  const down = {
    ...s.owner,
    door: {
      ...s.owner.door,
      mac: {
        ...s.owner.door.mac,
        fetch: (async () => {
          throw new Error('offline');
        }) as typeof fetch,
      },
    },
  };
  await assert.rejects(s.run(down), code('studio_down'));
});

test('a member’s Mac is refused the changes, and its run changes nothing', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  await assert.rejects(s.run(s.member), code('not_owner'));
  assert.deepEqual(s.w.calls, []);
  assert.equal((await s.pending()).length, 1);
});

test('a waiting change with a bad name is refused at the run, before gh runs at all', async () => {
  const s = await aStudio();
  const answer = (changes: unknown[], home: unknown = PERSONAL) =>
    ({
      ...s.owner,
      door: {
        ...s.owner.door,
        mac: {
          ...s.owner.door.mac,
          fetch: (async () =>
            new Response(
              JSON.stringify({
                home: { ...(home as object), at: '' },
                changes,
                api: { min: MAC_API, max: MAC_API },
              }),
              {
                status: 200,
              },
            )) as typeof fetch,
        },
      },
    }) as typeof s.owner;
  const change = (c: Record<string, unknown>, id: string) => ({ ...c, id });
  for (const bad of [
    change(
      { kind: 'collaborator', repo: 'miles-example/rebrand', user: '-max', person: 'x' },
      'collaborator:miles-example/rebrand:-max',
    ),
    change(
      { kind: 'collaborator', repo: 'rebrand', user: 'max-example', person: 'x' },
      'collaborator:rebrand:max-example',
    ),
    change(
      { kind: 'collaborator', repo: 'miles-example/rebrand', user: 'max-example', person: 'x' },
      'collaborator:other',
    ),
    change(
      { kind: 'collaborator', repo: 'acme-corp/site', user: 'max-example', person: 'x' },
      'collaborator:acme-corp/site:max-example',
    ),
    change(
      { kind: 'member', org: 'north-studio', team: 'north studio', user: 'max-example', person: 'x' },
      'member:north-studio/north studio:max-example',
    ),
    change(
      { kind: 'remove-collaborator', repo: 'miles-example/rebrand', user: '-max', person: 'x' },
      'remove-collaborator:miles-example/rebrand:-max',
    ),
    change(
      { kind: 'remove-collaborator', repo: 'acme-corp/site', user: 'max-example', person: 'x' },
      'remove-collaborator:acme-corp/site:max-example',
    ),
    change(
      { kind: 'remove-collaborator', repo: 'miles-example/rebrand', user: 'max-example', person: 'x' },
      'collaborator:miles-example/rebrand:max-example',
    ),
  ])
    await assert.rejects(s.run(answer([bad])), code('bad_name'), JSON.stringify(bad));
  await assert.rejects(
    s.run(answer([], { login: 'not a name', kind: 'user', team: null })),
    code('bad_name'),
  );
  assert.deepEqual(s.w.calls, []);
});

test('the Mac door’s GitHub ops pass only for the owner’s own Mac token', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const hosts = hostCache();
  const ask = (
    op: string,
    headers: Record<string, string>,
    host = ADDRESS,
    body: Record<string, unknown> = {},
  ) =>
    macDoor(
      new Request(`https://${host}/api/mac`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ ...body, op, api: MAC_API }),
      }),
      s.review,
      hosts,
    );
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const [id] = (await s.pending()).map((c) => c.id);
  // The owner's Mac.
  const ok = await ask('github.pending', bearer(s.owner.token));
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { changes: unknown[] }).changes.length, 1);
  // A member's Mac, for either op: refused, nothing marked.
  for (const op of ['github.pending', 'github.done']) {
    const no = await ask(op, bearer(s.member.token), ADDRESS, { ids: [id] });
    assert.equal(no.status, 403, op);
    assert.equal(((await no.json()) as { code: string }).code, 'not_owner');
  }
  assert.equal((await s.pending()).length, 1);
  // A session cookie is not a Mac: no bearer, no way in.
  assert.equal((await ask('github.pending', { cookie: `hub_session=${s.owner.token}` })).status, 401);
  // The owner's token on a client's host: the plain 404 of every other host.
  assert.equal((await ask('github.pending', bearer(s.owner.token), ACME)).status, 404);
  // A removed Mac.
  const [mac] = await s.review.listDevices(s.miles);
  await s.review.revokeDevice(s.miles, mac.id);
  assert.equal((await ask('github.pending', bearer(s.owner.token))).status, 401);
  assert.equal((await ask('github.done', bearer(s.owner.token), ADDRESS, { ids: [id] })).status, 401);
  assert.equal((await s.pending()).length, 1);
});

test('the owner’s Mac still never adds a studio person (M15)', async () => {
  const s = await aStudio();
  const res = await macDoor(
    new Request(`https://${ADDRESS}/api/mac`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${s.owner.token}` },
      body: JSON.stringify({
        op: 'people.add',
        api: MAC_API,
        client: 'acme',
        project: 'rebrand',
        name: 'Oz',
        team: 'North',
        kind: 'studio',
      }),
    }),
    s.review,
    hostCache(),
  );
  assert.notEqual(res.status, 200);
  assert.equal(
    (await s.review.listPeople('studio', cli)).some((p) => p.name === 'Oz'),
    false,
  );
});

test('the session hook’s ask: one line for the owner naming each username, nothing for anyone else', async () => {
  const s = await aStudio();
  const asked = (mac: typeof s.owner) => githubAsk({ home: mac.home, root: mac.root, mac: mac.door.mac });
  // No home yet, nothing waiting: nothing said.
  assert.equal(await asked(s.owner), null);
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const said = await asked(s.owner);
  assert.equal(
    said?.systemMessage,
    'GitHub changes waiting for you: max-example gets write access to miles-example/rebrand.',
  );
  assert.match(String(said?.additionalContext), /design-hub github run/);
  assert.match(String(said?.additionalContext), /max-example/);
  // A member's Mac, a project not linked, a studio that does not answer: silence.
  assert.equal(await asked(s.member), null);
  assert.equal(await githubAsk({ home: s.owner.home, root: tmp('unlinked'), mac: s.owner.door.mac }), null);
  const down = (async () => {
    throw new Error('offline');
  }) as typeof fetch;
  assert.equal(
    await githubAsk({ home: s.owner.home, root: s.owner.root, mac: { ...s.owner.door.mac, fetch: down } }),
    null,
  );
});

/** A studio folder made with `studio create` on the fakes, and `github home` run in it on a fake GitHub. */
async function aFolder() {
  const f = fakeDeps(tmp('home'));
  const dir = join(tmp('parent'), 'north');
  const all = Object.fromEntries(Object.keys(studioSpec.flags).map((k) => [k, undefined]));
  await studio(
    {
      positionals: ['create'],
      flags: {
        ...all,
        region: 'iad1',
        dir,
        slug: 'north',
        apex: 'example.com',
        name: 'North Studio',
        owner: 'Ed Example',
        team: 'north-team',
        dns: 'vercel',
      } as Args<typeof studioSpec>['flags'],
    },
    f.deps,
  );
  const w = world();
  const home = (login: string | undefined) =>
    github(
      { positionals: ['home'], flags: { home: login, studio: undefined } },
      { ...f.deps, cwd: dir, root: dir, mac: noMac(), gh: fakeGithub(w) },
    );
  return { ...f, dir, w, home };
}

test('github home reads the account on GitHub, records it in studio.json and the store, and makes the org’s team', async () => {
  const f = await aFolder();
  // A personal home, signed in as it.
  assert.deepEqual(await f.home('miles-example'), {
    studio: 'north',
    home: { login: 'miles-example', kind: 'user', create: false, team: null },
    waiting: 0,
  });
  assert.equal(readStudio(f.dir).github, 'miles-example');
  // An org: the team made when it is not there, whether members create repos read from GitHub.
  f.w.orgs.get('north-studio')?.teams.clear();
  const org = (await f.home('north-studio')) as { home: Record<string, unknown> };
  assert.deepEqual(org.home, { login: 'north-studio', kind: 'org', create: false, team: 'north-studio' });
  assert.ok(f.w.orgs.get('north-studio')?.teams.has('north-studio'));
  assert.equal(readStudio(f.dir).github, 'north-studio');
  const stored = await f.review.githubPending(localStudio(KEY_HOLDER, 'CLI'));
  assert.equal(stored.home?.login, 'north-studio');
  // Stops, each leaving the home as it was.
  const org2 = f.w.orgs.get('north-studio');
  if (org2) org2.base = 'write';
  await assert.rejects(f.home('north-studio'), code('org_base_permission'));
  await assert.rejects(f.home('acme-corp'), code('gh_wrong_account'));
  await assert.rejects(f.home('jo-example'), code('gh_wrong_account'));
  await assert.rejects(f.home('nobody-here'), code('unknown_home'));
  await assert.rejects(f.home('not a name'), code('bad_name'));
  await assert.rejects(f.home(undefined), code('bad_name'));
  assert.equal(readStudio(f.dir).github, 'north-studio');
});

test('a repo a member records in the home gives nobody access, on either home; the owner’s does', async () => {
  for (const [home, repo] of [
    [PERSONAL, 'miles-example/private-notes'],
    [ORG, 'north-studio/private-notes'],
  ] as const) {
    const s = await aStudio();
    await s.review.setGithubHome(cli, home);
    // Max's own Mac token, straight to the door.
    const door = openDoor({ home: s.member.home, mac: s.member.door.mac } as never, NORTH, {
      client: 'acme',
      project: 'x1',
    });
    await door.call('projects.create', { name: 'X', repo });
    // On an org a member waits to join the team whatever the repos; no change names this one.
    const names = async () => (await s.pending()).filter((c) => 'repo' in c && c.repo === repo);
    assert.deepEqual(await names(), [], home.kind);
    if (home.kind === 'user') assert.deepEqual((await s.review.githubWaiting(s.miles)).waiting, {});
    // The owner records the same repo on a project of their own: now it asks for access.
    await s.review.addProject({ client: 'acme' }, s.miles, { slug: 'x2', name: 'X2', repo });
    assert.ok((await names()).length > 0, home.kind);
  }
});

test('the list holds only what the studio still asks for: a bad username stops nothing, revoked and cleared leave it', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  s.w.repos.set('miles-example/wrong', new Set());
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const jo = await s.review.addStudioPerson(cli, { name: 'Jo', team: 'North', github: 'jo-exmaple' });
  const dana = await s.review.addStudioPerson(cli, { name: 'Dana', team: 'North', github: 'jo-example' });
  // Jo's typo is refused by GitHub; the run goes on and Dana is invited.
  const out = await s.run();
  assert.deepEqual(
    out.failed.map((f) => f.code),
    ['unknown_user'],
  );
  assert.ok(s.w.invites.has('miles-example/rebrand:jo-example'));
  // The owner puts Jo's name right: the old name's change leaves the list, the new one waits.
  await s.review.setGithub(STUDIO_SITE, s.miles, jo.id, 'max-example2');
  const ids = async () => (await s.pending()).map((c) => c.id).sort();
  assert.ok(!(await ids()).some((id) => id.endsWith(':jo-exmaple')));
  assert.ok((await ids()).includes('collaborator:miles-example/rebrand:max-example2'));
  // Revoked: their changes leave the list and the count.
  await s.review.revoke('studio', s.miles, jo.id);
  assert.ok(!(await ids()).some((id) => id.endsWith(':max-example2')));
  // A repo recorded by mistake and cleared: its changes leave the list.
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'oops',
    name: 'Oops',
    repo: 'miles-example/wrong',
  });
  assert.ok((await ids()).some((id) => id.includes('miles-example/wrong')));
  await s.review.setRepo({ client: 'acme', project: 'oops' }, cli, null);
  assert.ok(!(await ids()).some((id) => id.includes('miles-example/wrong')));
  void dana;
});

test('only the owner changes a GitHub username, and never to the home’s own account or another person’s', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  // A member changes nobody's, their own included.
  await assert.rejects(s.review.setGithub(STUDIO_SITE, s.max, s.max.id, 'max-other'), /Only Miles/);
  await assert.rejects(s.review.setGithub(STUDIO_SITE, s.max, s.miles.id, 'max-other'), /Only Miles/);
  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as { problems?: string[] }).problems?.[0];
    }
    return 'not refused';
  };
  assert.equal(
    await problem(s.review.setGithub(STUDIO_SITE, s.miles, s.max.id, 'miles-example')),
    'github: That is the studio’s account. Type theirs.',
  );
  const jo = await s.review.addStudioPerson(cli, { name: 'Jo', team: 'North', github: 'jo-example' });
  assert.equal(
    await problem(s.review.setGithub(STUDIO_SITE, s.miles, s.max.id, 'JO-example')),
    'github: Someone here already has that username.',
  );
  assert.equal(
    await problem(s.review.addStudioPerson(cli, { name: 'Ann', team: 'North', github: 'jo-example' })),
    'github: Someone here already has that username.',
  );
  // Cleared by the owner: their changes leave the list.
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  await s.review.setGithub(STUDIO_SITE, s.miles, jo.id, '');
  assert.ok(!(await s.pending()).some((c) => 'user' in c && c.user === 'jo-example'));
});

test('join never fills the home’s own account or another person’s username', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  const eve = await s.review.addStudioPerson(cli, { name: 'Eve', team: 'North' });
  const joinAs = async (name: string) => {
    const started = await s.review.startDevice('Eve Mac');
    await s.review.approveDevice(eve, started.code);
    await s.review.collectDevice(started.secret, undefined, name);
    return (await s.review.listPeople('studio', cli)).find((p) => p.id === eve.id)?.github;
  };
  assert.equal(await joinAs('miles-example'), null);
  assert.equal(await joinAs('max-example'), null);
  assert.equal(await joinAs('eve-example'), 'eve-example');
});

test('a run that stops part way says what it made and what it did not reach', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, ORG);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'north-studio/rebrand',
  });
  // After the first change, the org opens every repo to every member: the run stops there.
  const real = fakeGithub(s.w);
  const gh: Gh = (args) => {
    const out = real(args);
    if (args[2] === 'PUT') (s.w.orgs.get('north-studio') as { base: string }).base = 'read';
    return out;
  };
  await assert.rejects(s.run(s.owner, {}, gh), (e: Error & { detail?: Record<string, unknown> }) => {
    code('org_base_permission')(e);
    assert.deepEqual(
      (e.detail as { done: { change: string }[] }).done.map((d) => d.change),
      ['max-example is invited to north-studio and its north-studio team'],
    );
    assert.deepEqual(e.detail?.notRun, ['the north-studio team gets write access to north-studio/rebrand']);
    return true;
  });
});

test('the session hook says nothing when the Keychain cannot be read', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const locked = {
    ...s.owner.door.mac,
    security: () => {
      throw new Error('The Keychain did not answer in time.');
    },
  };
  assert.equal(await githubAsk({ home: s.owner.home, root: s.owner.root, mac: locked as never }), null);
});

test('github.done marks only a change pending now, and the list names the live person; an id sent as invited too stays invited', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  const [id] = (await s.pending()).map((c) => c.id);
  // Max is revoked after the Mac read the list: the change is not pending, so it is not marked.
  await s.review.revoke(STUDIO_SITE, s.miles, s.max.id);
  assert.deepEqual(await s.review.githubDone(s.miles, [id]), []);
  // Nor after the home moves, and moving it back finds it still waiting.
  await s.review.setGithubHome(cli, ORG);
  assert.deepEqual(await s.review.githubDone(s.miles, [id], [id]), []);
  await s.review.setGithubHome(cli, PERSONAL);
  // Someone added again with the same username: the change waits for them, by their id, on the list and the row.
  const eve = await s.review.addStudioPerson(cli, { name: 'Eve', team: 'North', github: 'MAX-example' });
  assert.deepEqual(
    (await s.pending()).map((c) => [c.id, 'person' in c ? c.person : null]),
    [[id, eve.id]],
  );
  assert.deepEqual((await s.review.githubWaiting(s.miles)).waiting, { [eve.id]: 1 });
  // Sent as done and invited at once: invited, and still on the list.
  assert.deepEqual(await s.review.githubDone(s.miles, [id], [id]), [id]);
  assert.deepEqual(
    (await s.pending()).map((c) => [c.id, c.invited]),
    [[id, true]],
  );
});

test('the Mac door’s people list carries usernames to the owner’s own Mac alone', async () => {
  const s = await aStudio();
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'rebrand', name: 'Rebrand' });
  const list = async (token: string) => {
    const res = await macDoor(
      new Request(`https://${ADDRESS}/api/mac`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ op: 'people.list', client: 'acme', project: 'rebrand', api: MAC_API }),
      }),
      s.review,
      hostCache(),
    );
    assert.equal(res.status, 200);
    return ((await res.json()) as { people: { name: string; github?: string | null }[] }).people.map((p) => [
      p.name,
      p.github ?? null,
    ]);
  };
  assert.deepEqual(await list(s.owner.token), [
    ['Max', 'max-example'],
    ['Miles', 'miles-example'],
  ]);
  assert.deepEqual(await list(s.member.token), [
    ['Max', null],
    ['Miles', null],
  ]);
});

test('the owner linking a repo a member recorded makes it the owner’s, and its access waits', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  const at = { client: 'acme', project: 'rebrand' };
  await s.review.addProject({ client: 'acme' }, s.max, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  assert.deepEqual(await s.pending(), []);
  const { project, record } = await s.review.setRepo(at, s.miles, 'miles-example/rebrand');
  assert.deepEqual([record, project.repo?.by?.id], ['kept', s.miles.id]);
  assert.deepEqual(
    (await s.pending()).map((c) => c.id),
    ['collaborator:miles-example/rebrand:max-example'],
  );
  // A member linking it again changes nothing of who recorded it.
  await s.review.setRepo(at, s.max, 'miles-example/rebrand');
  assert.equal((await s.review.projectOf(at))?.repo?.by?.id, s.miles.id);
});

test('access given back to someone whose username another live person took meanwhile clears theirs', async () => {
  const s = await aStudio();
  // Max's access ended: he holds his username no more.
  const people = keyOf('studio', 'people');
  const stored = JSON.parse((await s.kv.hget(people, s.max.id)) as string) as Person;
  await s.kv.hset(people, s.max.id, JSON.stringify({ ...stored, accessEndsAt: '2000-01-01T00:00:00.000Z' }));
  const eve = await s.review.addStudioPerson(cli, { name: 'Eve', team: 'North', github: 'max-example' });
  const back = await s.review.setAccess(STUDIO_SITE, s.miles, s.max.id, '3m');
  assert.equal(back.github, null);
  assert.equal((await s.review.person({ client: 'acme' }, eve.id))?.github, 'max-example');
  // Given back with nobody holding it, a username stays.
  const jo = await s.review.addStudioPerson(cli, { name: 'Jo', team: 'North', github: 'jo-example' });
  const joStored = JSON.parse((await s.kv.hget(people, jo.id)) as string) as Person;
  await s.kv.hset(people, jo.id, JSON.stringify({ ...joStored, accessEndsAt: '2000-01-01T00:00:00.000Z' }));
  assert.equal((await s.review.setAccess(STUDIO_SITE, s.miles, jo.id, '3m')).github, 'jo-example');
});

test('Remove from studio on a personal home: run takes the person off each repo given, cancels an open invite, and leaves the rest', async () => {
  const s = await aStudio();
  for (const name of ['site', 'later']) s.w.repos.set(`miles-example/${name}`, new Set());
  await s.review.setGithubHome(cli, PERSONAL);
  for (const slug of ['rebrand', 'site'])
    await s.review.addProject({ client: 'acme' }, cli, { slug, name: slug, repo: `miles-example/${slug}` });
  await s.run();
  // Max takes up the rebrand invite; the site's stays open. Then a repo nobody gave him.
  accept(s.w, 'miles-example/rebrand', 'max-example');
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'later',
    name: 'later',
    repo: 'miles-example/later',
  });
  s.w.repos.get('miles-example/later')?.add('max-example');
  await s.review.revoke(STUDIO_SITE, s.miles, s.max.id);
  // The hook names each removal, by username.
  const said = await githubAsk({ home: s.owner.home, root: s.owner.root, mac: s.owner.door.mac });
  assert.equal(
    said?.systemMessage,
    'GitHub changes waiting for you: max-example loses access to miles-example/rebrand; max-example loses access to miles-example/site.',
  );
  // Max's own Mac stopped at once, with the rest of his studio access: it runs none of it.
  await assert.rejects(s.run(s.member), code('mac_refused'));
  s.w.calls.length = 0;
  const out = await s.run();
  assert.deepEqual(
    out.done.map((d) => [d.change, d.state]),
    [
      ['max-example loses access to miles-example/rebrand', 'removed'],
      ['max-example loses access to miles-example/site', 'removed'],
    ],
  );
  assert.equal(out.left, 0);
  assert.ok(!s.w.repos.get('miles-example/rebrand')?.has('max-example'));
  assert.ok(!s.w.invites.has('miles-example/site:max-example'));
  // Access the studio never gave stays.
  assert.ok(s.w.repos.get('miles-example/later')?.has('max-example'));
  assert.deepEqual(
    s.w.calls.filter((a) => a[2] === 'DELETE').map((a) => a[4]),
    ['/repos/miles-example/rebrand/collaborators/max-example', '/repos/miles-example/site/invitations/1'],
  );
  argsHold(s.w);
  assert.deepEqual(await s.pending(), []);
  // Added again: given again.
  await s.review.addStudioPerson(cli, { name: 'Max', team: 'North', github: 'max-example' });
  assert.equal((await s.pending()).filter((c) => c.kind === 'collaborator').length, 3);
});

test('Remove from studio on an org home: out of the org, only once gh holds admin:org, and only someone the studio invited', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, ORG);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'north-studio/rebrand',
  });
  await s.run();
  accept(s.w, 'north-studio/north-studio', 'max-example');
  // Jo is added and removed before any run: the studio never invited him.
  const jo = await s.review.addStudioPerson(cli, { name: 'Jo', team: 'North', github: 'jo-example' });
  await s.review.revoke(STUDIO_SITE, s.miles, jo.id);
  await s.review.revoke(STUDIO_SITE, s.miles, s.max.id);
  assert.deepEqual(
    (await s.pending()).map((c) => c.id),
    ['remove-member:north-studio/north-studio:max-example'],
  );
  // Without the scope: a stop with its fix, before anything changes, and the removal waits.
  s.w.scopes = 'gist, read:org, repo';
  s.w.calls.length = 0;
  await assert.rejects(s.run(), (e: Error & { detail?: Record<string, unknown> }) => {
    code('gh_scope')(e);
    assert.match(String(e.detail?.fix), /gh auth refresh -h github\.com -s admin:org/);
    assert.deepEqual(e.detail?.notRun, ['max-example is removed from north-studio']);
    return true;
  });
  assert.ok(!s.w.calls.some((a) => a[2] !== 'GET'));
  assert.equal((await s.pending()).length, 1);
  s.w.scopes = 'admin:org, read:org, repo';
  const out = await s.run();
  assert.deepEqual(
    out.done.map((d) => [d.change, d.state]),
    [['max-example is removed from north-studio', 'removed']],
  );
  assert.ok(!s.w.orgs.get('north-studio')?.teams.get('north-studio')?.has('max-example'));
  assert.deepEqual(
    s.w.calls.filter((a) => a[2] === 'DELETE').map((a) => a[4]),
    ['/orgs/north-studio/memberships/max-example'],
  );
  argsHold(s.w);
  assert.deepEqual(await s.pending(), []);
});

test('a removal whose repo was deleted on GitHub is done, and leaves the list', async () => {
  const s = await aStudio();
  await s.review.setGithubHome(cli, PERSONAL);
  await s.review.addProject({ client: 'acme' }, cli, {
    slug: 'rebrand',
    name: 'Rebrand',
    repo: 'miles-example/rebrand',
  });
  await s.run();
  await s.review.revoke(STUDIO_SITE, s.miles, s.max.id);
  s.w.repos.delete('miles-example/rebrand');
  const out = await s.run();
  assert.deepEqual(
    out.done.map((d) => [d.change, d.state]),
    [['max-example loses access to miles-example/rebrand', 'already']],
  );
  assert.deepEqual(out.failed, []);
  assert.deepEqual(await s.pending(), []);
});

test('the run never takes access from the account gh is signed in as, whatever the list says', async () => {
  const s = await aStudio();
  const removals = [
    { kind: 'remove-collaborator', repo: 'miles-example/rebrand', user: 'Miles-Example' },
    { kind: 'remove-member', org: 'north-studio', team: 'north-studio', user: 'miles-example' },
  ];
  for (const [home, c] of [
    [PERSONAL, removals[0]],
    [ORG, removals[1]],
  ] as const) {
    const answering = {
      ...s.owner,
      door: {
        ...s.owner.door,
        mac: {
          ...s.owner.door.mac,
          fetch: (async () =>
            new Response(
              JSON.stringify({
                home: { ...home, at: '' },
                changes: [
                  {
                    ...c,
                    id: `remove-${c.kind === 'remove-member' ? 'member:north-studio/north-studio' : 'collaborator:miles-example/rebrand'}:miles-example`,
                    invited: false,
                  },
                ],
                api: { min: MAC_API, max: MAC_API },
              }),
              { status: 200 },
            )) as typeof fetch,
        },
      },
    } as typeof s.owner;
    s.w.repos.get('miles-example/rebrand')?.add('miles-example');
    const out = await s.run(answering);
    assert.deepEqual(
      out.failed.map((f) => [f.code, typeof f.fix]),
      [['own_account', 'string']],
      home.kind,
    );
  }
  assert.ok(!s.w.calls.some((a) => a[2] === 'DELETE'));
});
