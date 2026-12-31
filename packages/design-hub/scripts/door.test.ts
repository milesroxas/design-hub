// A linked project's commands (`project link`, `comments`, `people`) on a
// Mac that holds no studio folder: every op goes through the studio's Mac
// door, run in this process over the studio's store (server/mac.ts), with
// the token from a Keychain in memory. The studio's folder, store, files and
// host are never reached: each of them fails the test if asked.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEY_HOLDER, type Person } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import { run as comments } from './comments.ts';
import { fakeMac } from './lib/fake-host.ts';
import { writeItem } from './lib/keychain.ts';
import { type ProjectDeps, readLink, writeLink } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';
import { recordJoined } from './lib/studios.ts';
import { run as people, spec as peopleSpec } from './people.ts';
import { run as project } from './project.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const NORTH = 'a'.repeat(32);
const SOUTH = 'b'.repeat(32);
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

/** Anything of the studio's folder a command reaches fails it: a Mac with only a member's access has none. */
const refused = (what: string) => () => {
  throw new Error(`The studio's ${what} was reached.`);
};

/**
 * Studio north's store with its own host, client acme (added) and Miles its
 * owner; Max, a member, joined from this Mac, whose home lists no studio
 * folder, only the studio it joined. A project folder with nothing in it.
 */
async function aMac() {
  const kv = memoryKV();
  const review = createReview(kv);
  await kv.hset(keyOf('studio', 'mark'), 'id', NORTH);
  await review.setStudioHost(cli, ADDRESS);
  await review.addClient(cli, { slug: 'acme', host: ACME, name: 'Acme' });
  await review.endProof({ client: 'acme' }, cli);
  const miles = await review.addStudioPerson(cli, { name: 'Miles', team: 'North' });
  const max = await review.addStudioPerson(cli, { name: 'Max', team: 'North' });
  await review.setOwner(cli, miles.id);
  const home = tmp('mac-home');
  const door = fakeMac(review);
  const token = await door.join(home, NORTH, max, ADDRESS);
  const root = tmp('project');
  const deps: ProjectDeps = {
    home,
    cwd: root,
    root,
    mac: door.mac,
    host: refused('host'),
    dns: refused('DNS'),
    names: { served: refused('DNS'), seen: refused('DNS') },
    store: refused('store'),
    prepareStore: refused('store'),
    files: refused('file store'),
    pnpm: refused('folder'),
    mailer: refused('.env'),
    fetcher: refused('network'),
    wait: refused('clock'),
  };
  const link = (flags: Record<string, unknown> = {}) =>
    project(
      {
        positionals: ['link'],
        flags: { studio: ADDRESS, client: 'acme', project: 'rebrand', name: 'Rebrand', ...flags } as never,
      },
      deps,
    );
  return { kv, review, home, door, token, root, deps, link, max, miles };
}

const peopleFlags = (given: Record<string, unknown> = {}) =>
  ({
    ...Object.fromEntries(Object.keys(peopleSpec.flags).map((k) => [k, undefined])),
    clear: false,
    'no-mail': false,
    copy: false,
    local: false,
    ...given,
  }) as Parameters<typeof people>[0]['flags'];
const commentFlags = { all: false, local: false };

const anchor = {
  prototype: 'sample-list',
  feature: 'sample',
  url: '/rebrand/sample-list/',
  dials: {},
  target: 'main',
  offset: null,
  viewport: { width: 1440, height: 900 },
};

const code = (want: string) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, want, e.message);
  return true;
};

test('a member’s Mac with no studio folder links a project, works its comments and people, each change in their name', async () => {
  const m = await aMac();
  const by = { id: m.max.id, name: 'Max', team: 'North' };
  const linked = await m.link();
  assert.equal(linked.record, 'created');
  assert.equal(linked.address, `https://${ACME}/rebrand/`);
  // A slug for people to read: the studio is found by its id, at the address this Mac joined it.
  assert.deepEqual(readLink(m.root), { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  assert.deepEqual((await m.review.projectOf({ client: 'acme', project: 'rebrand' }))?.createdBy, by);
  // Again, with the slug the link now names: kept.
  assert.equal((await m.link({ studio: 'north' })).record, 'kept');
  const thread = await m.review.add({ client: 'acme', project: 'rebrand' }, cli, {
    body: 'Spacing off',
    anchor,
  });
  const summary = await comments({ positionals: ['summary'], flags: commentFlags }, m.deps);
  assert.equal(summary.store, 'studio');
  assert.deepEqual(summary.studio, { address: ADDRESS, client: 'acme', project: 'rebrand' });
  assert.deepEqual(summary.prototypes, { 'sample-list': { open: 1, resolved: 0, internal: 1, client: 0 } });
  const resolved = await comments({ positionals: ['resolve', thread.id], flags: commentFlags }, m.deps);
  assert.deepEqual(resolved.comment, { id: thread.id, status: 'resolved' });
  const scope = { client: 'acme', project: 'rebrand' };
  assert.deepEqual((await m.review.allComments(scope, cli))[0].resolvedBy, by);
  await comments({ positionals: ['reopen', thread.id], flags: commentFlags }, m.deps);
  assert.deepEqual((await m.review.allComments(scope, cli))[0].reopenedBy, by);
  await assert.rejects(
    comments({ positionals: ['resolve', 'nope'], flags: commentFlags }, m.deps),
    /No comment has that id/,
  );
  // A Client added by Max: their link on acme's host, made by the site; Max on the record.
  const added = await people(
    { positionals: ['add'], flags: peopleFlags({ name: 'Rae', team: 'Acme' }) },
    m.deps,
  );
  assert.equal(added.store, 'studio');
  assert.match(String(added.link), new RegExp(`^https://${ACME}/invite/[\\w-]{43}$`));
  assert.equal(added.mailed, 'off');
  const rae = added.person as Person;
  assert.deepEqual(rae.addedBy, by);
  assert.equal('epoch' in rae, false);
  const listed = (await people({ positionals: ['list'], flags: peopleFlags() }, m.deps)).people as Person[];
  assert.deepEqual(listed.map((p) => p.name).sort(), ['Max', 'Miles', 'Rae']);
  const again = await people({ positionals: ['link', rae.id], flags: peopleFlags() }, m.deps);
  assert.match(String(again.link), new RegExp(`^https://${ACME}/invite/`));
  const access = await people({ positionals: ['access'], flags: peopleFlags({ access: '6m' }) }, m.deps);
  assert.equal(access.access, '6m');
  await people({ positionals: ['revoke', rae.id], flags: peopleFlags() }, m.deps);
  assert.deepEqual(
    JSON.parse(String(await m.kv.hget(keyOf({ client: 'acme' }, 'revoked'), `${rae.id}:by`))),
    by,
  );
  // A Studio person is the owner's to add, and never from a Mac.
  await assert.rejects(
    people({ positionals: ['add'], flags: peopleFlags({ name: 'Oz', kind: 'studio' }) }, m.deps),
    /^Error: A Mac cannot add or change the studio’s own people\./,
  );
  // Every call went to the address join recorded, with this Mac's token, and nowhere else.
  assert.ok(m.door.seen.length > 10);
  for (const call of m.door.seen)
    assert.deepEqual([call.host, call.authorization], [ADDRESS, `Bearer ${m.token}`]);
});

test('a token goes only to the address join recorded for the link’s id: never by the link’s slug, never to another studio', async () => {
  const m = await aMac();
  await m.link();
  // This Mac also joined south, elsewhere; a link naming north's id still goes to north's address alone.
  writeItem(m.door.keychain.security, 'token', SOUTH, `t${'s'.repeat(42)}`);
  recordJoined(m.home, SOUTH, { address: 'studio.south.test', owner: null });
  writeLink(m.root, { studio: 'south', id: NORTH, client: 'acme', project: 'rebrand' });
  await comments({ positionals: ['summary'], flags: commentFlags }, m.deps);
  assert.ok(m.door.seen.every((c) => c.host === ADDRESS && c.authorization === `Bearer ${m.token}`));
  // A cloned link naming a studio this Mac never joined stops before anything is sent.
  const sent = m.door.seen.length;
  writeLink(m.root, { studio: 'north', id: 'c'.repeat(32), client: 'acme', project: 'rebrand' });
  await assert.rejects(
    comments({ positionals: ['summary'], flags: commentFlags }, m.deps),
    code('not_joined'),
  );
  await assert.rejects(people({ positionals: ['list'], flags: peopleFlags() }, m.deps), code('not_joined'));
  assert.equal(m.door.seen.length, sent);
  // project link to an address this Mac never joined: nothing sent, nothing written.
  writeLink(m.root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  await assert.rejects(m.link({ studio: 'studio.elsewhere.test' }), code('not_joined'));
  await assert.rejects(m.link({ studio: 'elsewhere' }), /No studio elsewhere on this machine/);
  await assert.rejects(m.link({ client: 'bravo' }), code('linked_elsewhere'));
  assert.equal(m.door.seen.length, sent);
});

test('the owner’s first project command on a Mac that has not joined says to join once, with the address and the step before when the door is not deployed', async () => {
  const m = await aMac();
  // The owner's Mac: the studio's folder listed, never joined.
  const home = tmp('owner-home');
  const dir = tmp('north');
  writeFileSync(join(dir, 'studio.json'), JSON.stringify({ id: NORTH, slug: 'north', apex: 'north.test' }));
  writeFileSync(join(home, 'studios.json'), JSON.stringify({ studios: { north: { dir } } }));
  writeLink(m.root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  const owner = { ...m.deps, home };
  const stop = await comments({ positionals: ['summary'], flags: commentFlags }, owner).catch((e) => e);
  assert.equal(stop.message, 'This Mac needs to join your studio once.');
  assert.equal(stop.detail.code, 'not_joined');
  assert.equal(stop.detail.join, `design-hub join --studio ${ADDRESS}`);
  assert.match(stop.detail.fix, new RegExp(`^Run design-hub join --studio ${ADDRESS}, `));
  assert.match(
    stop.detail.fix,
    /If join says the studio needs updating, the studio’s Mac door is not deployed yet\. The owner first runs pnpm add @milesroxas\/design-hub@latest in the studio folder, then design-hub studio deploy, and joins after that\.$/,
  );
  // A member's Mac has no folder to read the address from: the invite's.
  const member = { ...m.deps, home: tmp('member-home') };
  const theirs = await people({ positionals: ['list'], flags: peopleFlags() }, member).catch((e) => e);
  assert.equal(theirs.detail.join, undefined);
  assert.match(theirs.detail.fix, /^Run design-hub join --studio <the studio’s address, from your invite>, /);
  assert.equal(m.door.seen.length, 0);
});

test('a new op stops cleanly when this Mac is too old for the studio, or the studio too old for it', async () => {
  const m = await aMac();
  await m.link();
  const range = (min: number, max: number) =>
    (async () =>
      new Response(JSON.stringify({ error: 'x', api: { min, max } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
  const stopped = (fetcher: typeof fetch) =>
    comments(
      { positionals: ['summary'], flags: commentFlags },
      { ...m.deps, mac: { ...m.deps.mac, fetch: fetcher } },
    ).catch((e) => e);
  const old = await stopped(range(2, 2));
  assert.equal(old.message, 'Update Design Hub first.');
  const ahead = await stopped(range(0, 0));
  assert.equal(ahead.message, 'The studio needs updating: ask Miles.');
  assert.match(ahead.detail.fix, /design-hub studio deploy/);
  // A studio with no Mac door at all (404, no range): the same, with the owner's steps.
  const none = await stopped(
    (async () => new Response('Not found', { status: 404 })) as unknown as typeof fetch,
  );
  assert.equal(none.message, 'The studio needs updating: ask Miles.');
  // Down: said so, and nothing falls back to the keys.
  const down = await stopped((async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch);
  assert.equal(down.message, `The studio at ${ADDRESS} did not answer.`);
});

test('a studio whose door is older, down, slow or moved stops with what to do', async () => {
  const m = await aMac();
  await m.link();
  const answer = (status: number, body: string, seen: RequestInit[] = []) =>
    (async (_url: string, init: RequestInit) => {
      seen.push(init);
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  const stopped = (fetcher: typeof fetch) =>
    comments(
      { positionals: ['summary'], flags: commentFlags },
      { ...m.deps, mac: { ...m.deps.mac, fetch: fetcher } },
    ).catch((e) => e);
  // A door on the same API number from before this op (slice 2): the studio needs updating, with the owner's steps.
  const older = await stopped(answer(400, JSON.stringify({ error: 'Unknown op.', api: { min: 1, max: 1 } })));
  assert.equal(older.message, 'The studio needs updating: ask Miles.');
  assert.match(older.detail.fix, /design-hub studio deploy/);
  // A platform error page, not the door's JSON: the studio did not answer, try again.
  const down = await stopped(answer(502, '<html>Bad gateway</html>'));
  assert.equal(down.message, `The studio at ${ADDRESS} did not answer.`);
  assert.match(down.detail.fix, /try again/);
  // The joined address is no longer the studio's host: join again with the invite's address.
  const moved = await stopped(answer(404, JSON.stringify({ error: 'Not found.', api: { min: 1, max: 1 } })));
  assert.equal(moved.message, `The studio is no longer at ${ADDRESS}.`);
  assert.match(moved.detail.fix, /design-hub join --studio <the address from the invite>/);
  // Every call waits at most a while: the request carries a timeout, and running out of it is "did not answer".
  const seen: RequestInit[] = [];
  await stopped(answer(200, JSON.stringify({ api: { min: 1, max: 1 } }), seen));
  assert.ok(seen[0]?.signal instanceof AbortSignal);
  const slow = await stopped((async () => {
    throw new DOMException('The operation timed out.', 'TimeoutError');
  }) as unknown as typeof fetch);
  assert.equal(slow.message, `The studio at ${ADDRESS} did not answer.`);
});

test('a client the studio does not have, or a project it lacks, stops with what to do, and nothing is written', async () => {
  const m = await aMac();
  await assert.rejects(m.link({ client: 'bravo' }), code('client_unknown'));
  assert.equal(readLink(m.root), null);
  writeLink(m.root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  const missing = await comments({ positionals: ['summary'], flags: commentFlags }, m.deps).catch((e) => e);
  assert.equal(missing.detail.code, 'project_unknown');
  assert.match(
    missing.detail.fix,
    new RegExp(`project link --studio ${ADDRESS} --client acme --project rebrand`),
  );
  await assert.rejects(
    people({ positionals: ['add'], flags: peopleFlags({ name: 'Rae' }) }, m.deps),
    code('project_unknown'),
  );
  assert.deepEqual(await m.kv.hgetall(keyOf({ client: 'acme' }, 'people')), {});
});

/** Makes `root` a git work tree whose origin is `url`, as a clone of that repo has it: nothing is fetched. */
function origin(root: string, url: string): void {
  const run = (...args: string[]) => {
    const ran = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    if (ran.status !== 0) throw new Error(ran.stderr);
  };
  run('init', '-q');
  spawnSync('git', ['-C', root, 'remote', 'remove', 'origin']);
  run('remote', 'add', 'origin', url);
}

test('project link --repo: from a copy of that repo only; set where none is, kept when the same, changed or cleared by whoever set it or the owner', async () => {
  const m = await aMac();
  const scope = { client: 'acme', project: 'rebrand' };
  // Not a git repo, or a copy of another: refused on the Mac, nothing sent, nothing recorded.
  const sent0 = m.door.seen.length;
  const notGit = await m.link({ repo: 'acme/rebrand' }).catch((e) => e);
  assert.equal(notGit.detail.code, 'repo_not_origin');
  assert.match(
    notGit.message,
    /^This folder is not in a git repo, so it is not a copy of acme\/rebrand\. Nothing was recorded\.$/,
  );
  spawnSync('git', ['-C', m.root, 'init', '-q']);
  spawnSync('git', ['-C', m.root, 'remote', 'add', 'origin', 'git@github.com:max/rebrand.git']);
  const fork = await m.link({ repo: 'acme/rebrand' }).catch((e) => e);
  assert.equal(fork.detail.code, 'repo_not_origin');
  assert.equal(
    fork.message,
    'This folder’s origin is git@github.com:max/rebrand.git, not acme/rebrand. Nothing was recorded.',
  );
  assert.equal(m.door.seen.length, sent0);
  assert.equal(readLink(m.root), null);
  // A copy of acme/rebrand: set, with who set it.
  origin(m.root, 'https://github.com/acme/rebrand.git');
  const made = await m.link({ repo: 'acme/rebrand' });
  assert.equal(made.repo, 'set');
  assert.deepEqual(made.project, { slug: 'rebrand', name: 'Rebrand', repo: 'acme/rebrand' });
  const stored = (await m.review.projectOf(scope))?.repo;
  assert.deepEqual([stored?.owner, stored?.name, stored?.by?.name], ['acme', 'rebrand', 'Max']);
  // What a person pastes: the address, or .git on the end. Kept, and the site is still asked: the owner's link takes over a member's.
  const sent = m.door.seen.length;
  for (const repo of [
    'Acme/Rebrand',
    'acme/rebrand.git',
    'https://github.com/acme/rebrand',
    'https://github.com/acme/rebrand.git',
  ])
    assert.equal((await m.link({ repo })).repo, 'kept', repo);
  assert.deepEqual(
    new Set(m.door.seen.slice(sent).map((c) => c.op)),
    new Set(['projects.create', 'projects.repo']),
  );
  // No --repo: the recorded one stays.
  assert.equal((await m.link()).project.repo, 'acme/rebrand');
  // Anything GitHub would not take is refused before anything is sent.
  const before = m.door.seen.length;
  for (const repo of [
    'acme',
    'acme/re/brand',
    '-acme/rebrand',
    'acme-/x',
    'ac--me/x',
    'acme/..',
    'acme/a..b',
    'acme/-x',
    'ac me/x',
    'acme/x;rm',
    `${'a'.repeat(40)}/x`,
    `acme/${'x'.repeat(101)}`,
  ])
    await assert.rejects(m.link({ repo }), code('repo_invalid'));
  assert.equal(m.door.seen.length, before);
  // The site checks it again: a repo sent past the command is refused with the rule.
  const door = openDoor(m.deps, NORTH, scope);
  for (const repo of ['acme/x;rm', 'acme/-x', 'acme/a..b'])
    await assert.rejects(
      door.call('projects.repo', { repo }),
      (e: Error & { detail?: Record<string, unknown> }) => {
        assert.deepEqual(e.detail?.problems, ['repo: a GitHub repo as <owner>/<name>, such as acme/rebrand']);
        return true;
      },
    );
  await assert.rejects(
    openDoor(m.deps, NORTH, { client: 'acme' }).call('projects.create', { project: 'atlas', repo: '../x' }),
    (e: Error & { detail?: Record<string, unknown> }) => String(e.detail?.problems).includes('GitHub repo'),
  );
  assert.equal(await m.review.projectOf({ client: 'acme', project: 'atlas' }), null);
  // Another member, Mo, neither set it nor owns the studio: refused, naming who can.
  const mo = await m.review.addStudioPerson(cli, { name: 'Mo', team: 'North' });
  const asOther = async (who: Person, repo: string) => {
    const mac = fakeMac(m.review);
    const home = tmp('other-home');
    await mac.join(home, NORTH, who, ADDRESS);
    return project(
      {
        positionals: ['link'],
        flags: {
          studio: ADDRESS,
          client: 'acme',
          project: 'rebrand',
          name: 'Rebrand',
          repo,
          request: undefined,
          track: [],
          into: undefined,
        },
      },
      { ...m.deps, home, mac: mac.mac },
    );
  };
  origin(m.root, 'https://github.com/acme/rebrand-2.git');
  const locked = await asOther(mo, 'acme/rebrand-2').catch((e) => e);
  assert.equal(locked.message, 'Only Max or Miles can change or clear this project’s repo, acme/rebrand.');
  assert.equal(locked.detail.code, 'repo_locked');
  assert.match(locked.detail.fix, /Max or Miles runs design-hub project link with --repo/);
  assert.equal((await m.review.projectOf(scope))?.repo?.name, 'rebrand');
  // Max, who set it, puts it right; the owner clears it.
  assert.equal((await m.link({ repo: 'acme/rebrand-2' })).project.repo, 'acme/rebrand-2');
  const cleared = await asOther(m.miles, 'none');
  assert.deepEqual([cleared.repo, cleared.project.repo], ['set', null]);
  assert.equal((await m.review.projectOf(scope))?.repo, null);
  // A new project takes one at its start, and --repo none on a new project says so.
  const atlasRoot = tmp('atlas');
  origin(atlasRoot, 'git@github.com:acme/atlas.git');
  const newProject = (slug: string, repo: string) =>
    project(
      {
        positionals: ['link'],
        flags: {
          studio: ADDRESS,
          client: 'acme',
          project: slug,
          name: slug,
          repo,
          request: undefined,
          track: [],
          into: undefined,
        },
      },
      { ...m.deps, root: slug === 'atlas' ? atlasRoot : tmp(slug) },
    );
  const atlas = await newProject('atlas', 'acme/atlas');
  assert.deepEqual([atlas.record, atlas.repo, atlas.project.repo], ['created', 'set', 'acme/atlas']);
  const bare = await newProject('beta', 'none');
  assert.deepEqual([bare.record, bare.repo, bare.project.repo], ['created', 'kept', null]);
});

test('project link reads what the site answered: a site that drops the repo needs updating', async () => {
  const m = await aMac();
  origin(m.root, 'https://github.com/acme/rebrand.git');
  const dropping = (async (input: string, init: RequestInit) => {
    const request = new Request(input, init);
    const body = (await request.clone().json()) as { repo?: unknown };
    delete body.repo;
    const answer = await m.door.mac.fetch(input, { ...init, body: JSON.stringify(body) });
    const json = (await answer.json()) as { project?: { repo?: unknown } };
    if (json.project) delete json.project.repo;
    return new Response(JSON.stringify(json), {
      status: answer.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const stop = await project(
    {
      positionals: ['link'],
      flags: {
        studio: ADDRESS,
        client: 'acme',
        project: 'rebrand',
        name: 'Rebrand',
        repo: 'acme/rebrand',
        request: undefined,
        track: [],
        into: undefined,
      },
    },
    { ...m.deps, mac: { ...m.deps.mac, fetch: dropping } },
  ).catch((e) => e);
  assert.equal(stop.detail.code, 'studio_outdated');
  assert.equal(readLink(m.root), null);
});
