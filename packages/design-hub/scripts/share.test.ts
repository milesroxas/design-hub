// `share` on a member's Mac that holds no studio folder: every studio step
// goes through the Mac door, run in this process over the studio's store
// (server/mac.ts), and every file straight to the studio's file store with
// its permit (a fake that refuses what a real permit refuses). The studio's
// folder, store, host and .env are never reached: each fails the test if
// asked. Rows of studio-members.md: M10, M17, M18, section 4 on shares.
// The git rules run real git in temp folders, each copy's origin a GitHub
// address that git sends to a local bare repo instead: no network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { getPayloadFromClientToken } from '@vercel/blob/client';
import { memoryFiles } from '../core/files.ts';
import type { DECK_FOR } from '../core/review/decks.ts';
import { KEY_HOLDER, MAC_API, MAC_APIS, type Person, type Scope, UNKNOWN_OP } from '../core/review/model.ts';
import { createReview, type Review } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import { blobPermits } from '../server/blob.ts';
import { hostCache } from '../server/hosts.ts';
import { macDoor } from '../server/mac.ts';
import { run as audience } from './audience.ts';
import { run as comments } from './comments.ts';
import { fakeBlob, fakeMac } from './lib/fake-host.ts';
import { commitOf } from './lib/git.ts';
import { writeLink } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';
import { run as people, spec as peopleSpec } from './people.ts';
import { studioGate } from './preflight.ts';
import { run as project } from './project.ts';
import { run as panel } from './review.ts';
import { type ShareDeps, run as share } from './share.ts';

/** startShare as a Mac sends it: with the build live now, which builds.ready answered. */
const startAt = async (
  r: { startShare: Review['startShare']; readyShare: Review['readyShare'] },
  scope: Scope,
  who: Person,
  files: unknown,
) => r.startShare(scope, who, files, (await r.readyShare(scope, who).catch(() => null))?.build ?? null);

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
const ACME = 'acme.north.test';
const scope = { client: 'acme', project: 'rebrand' };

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
 * Studio north's store and file store, its own host, client acme (added)
 * with project rebrand, Miles its owner and Max a member. Max's Mac joined;
 * its home lists no studio folder. Max's project folder is linked, and its
 * build writes index.html and assets/app.js.
 */
async function aShare() {
  const kv = memoryKV();
  const clock = { at: Date.parse('2030-03-15T12:00:00Z') };
  const review = createReview(kv, { now: () => new Date(clock.at) });
  await kv.hset(keyOf('studio', 'mark'), 'id', NORTH);
  await review.setStudioHost(cli, ADDRESS);
  await review.addClient(cli, { slug: 'acme', host: ACME, name: 'Acme' });
  await review.endProof({ client: 'acme' }, cli);
  await review.addProject({ client: 'acme' }, cli, { slug: 'rebrand', name: 'Rebrand' });
  const miles = await review.addStudioPerson(cli, { name: 'Miles', team: 'North' });
  const max = await review.addStudioPerson(cli, { name: 'Max', team: 'North' });
  await review.setOwner(cli, miles.id);
  const files = memoryFiles();
  const blob = fakeBlob(files, () => clock.at);
  /** One Mac: its door, its home and its project folder, as `who`. */
  const aMac = async (who: Person) => {
    const home = tmp('mac-home');
    const door = fakeMac(review, blob.site);
    const token = await door.join(home, NORTH, who, ADDRESS);
    const root = tmp('project');
    writeLink(root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
    const deps: ShareDeps = {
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
      // The Mac's clock, the file store's: a test moves both.
      now: () => new Date(clock.at),
      async build(_base, out) {
        built++;
        mkdirSync(join(out, 'assets'), { recursive: true });
        writeFileSync(join(out, 'index.html'), '<p>hi</p>');
        writeFileSync(join(out, 'assets', 'app.js'), 'console.log(1)');
      },
      // The project still has every presentation but `gone`.
      buildDeck: async ({ prototype, token }, out) => {
        if (prototype === 'gone') return false;
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'index.html'), token);
        return true;
      },
      preflight: async () => ({ ok: true, steps: [] }),
      opens: () => [],
      upload: blob.upload,
    };
    const send = async (replace?: string): Promise<Record<string, unknown>> =>
      share({ positionals: [], flags: { skip: [], replace } }, deps);
    let built = 0;
    return { home, door, token, root, deps, send, built: () => built };
  };
  const live = async () => (await review.projectOf(scope))?.build ?? null;
  const builds = async () => [...new Set((await files.list('c/acme/rebrand/')).map((p) => p.split('/')[3]))];
  return { kv, clock, review, files, blob, miles, max, aMac, live, builds };
}

const stops = (code: string, message?: RegExp) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, code, e.message);
  if (message) assert.match(e.message, message);
  return true;
};

test('M10’s record: a share records who sent it, from which commit and when, and says so', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  spawnSync('git', ['init', '-q', mac.root]);
  spawnSync('git', ['-C', mac.root, 'commit', '-q', '--allow-empty', '-m', 'one']);
  const head = commitOf(mac.root);
  assert.match(String(head), /^[0-9a-f]{40}$/);
  const shared = await mac.send();
  const at = new Date(s.clock.at).toISOString();
  assert.deepEqual(shared.shared, { by: 'Max', commit: head, at });
  assert.equal(shared.address, `https://${ACME}/rebrand/`);
  const record = await s.review.projectOf(scope);
  assert.equal(record?.build, shared.build);
  assert.deepEqual(record?.shared, { by: { id: s.max.id, name: 'Max', team: 'North' }, commit: head, at });
  // Not a git repo: the commit is null, and the person is still recorded.
  assert.equal(commitOf(tmp('plain')), null);
  const miles = await s.aMac(s.miles);
  await miles.send();
  assert.deepEqual((await s.review.projectOf(scope))?.shared?.by.name, 'Miles');
  assert.equal((await s.review.projectOf(scope))?.shared?.commit, null);
});

test('a presentation is set for a link and built for it in the next share, and only its own person changes its password', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const deck = join(mac.root, 'prototypes', 'pitch');
  mkdirSync(deck, { recursive: true });
  mkdirSync(join(mac.root, 'prototypes', 'live-one'));
  const box = { x: 0, y: 0, width: 400, height: 300 };
  const live = { id: 'live', type: 'prototype', prototype: 'live-one', title: 'Live', ...box };
  const slides = [{ id: 'cover', name: 'Cover', elements: [live] }];
  writeFileSync(join(deck, 'deck.json'), JSON.stringify({ format: 'slide', slides }));
  const ask = (to?: (typeof DECK_FOR)[number], password?: string, by = mac) =>
    audience({ positionals: ['pitch'], flags: { for: to } }, { ...by.deps, root: mac.root, password });

  assert.deepEqual(await ask(), {
    client: 'Acme',
    project: 'Rebrand',
    repo: false,
    shared: null,
    who: {
      prototype: 'pitch',
      for: 'internal',
      by: null,
      mine: false,
      url: `https://${ACME}/rebrand/pitch/`,
    },
    shows: [{ prototype: 'live-one', for: 'internal' }],
  });
  await assert.rejects(ask('password'), /at least 6 characters/);
  const { who } = await ask('password', 'open sesame');
  assert.match(String(who.url), new RegExp(`^https://${ACME}/_deck/[\\w-]{22}/$`));
  assert.deepEqual([who.for, who.by, who.mine], ['password', 'Max', true]);
  await s.review.setWhoSees(scope, s.max, { prototype: 'gone', for: 'public' });

  const shared = await mac.send();
  assert.deepEqual(shared.links, [{ prototype: 'pitch', url: who.url }]);
  const page = await s.files.get(`c/acme/rebrand/${shared.build}/_deck/pitch/index.html`);
  assert.ok(String(who.url).includes(new TextDecoder().decode(page?.body as Uint8Array)));

  const miles = await s.aMac(s.miles);
  await assert.rejects(ask('password', 'my own one', miles), stops('not_yours', /Only Max/));
  const now = await ask('client', undefined, miles);
  assert.equal(now.who.url, `https://${ACME}/rebrand/pitch/`);
  assert.deepEqual(now.shared, { by: 'Max', at: new Date(s.clock.at).toISOString(), mine: false });
  assert.equal((await mac.send()).links, undefined);
  await assert.rejects(
    audience({ positionals: ['live-one'], flags: { for: 'public' } }, mac.deps),
    /Only a presentation can have a link/,
  );
  const open = await audience({ positionals: ['live-one'], flags: { for: 'client' } }, mac.deps);
  assert.deepEqual([open.who.for, open.client, open.shows, 'next' in open], ['client', 'Acme', [], false]);
  await assert.rejects(
    audience({ positionals: ['gone'], flags: { for: undefined } }, mac.deps),
    /no prototype/,
  );
});

test('the panel in the Mac app reads and writes the studio’s comments as its person, at this machine’s addresses', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const ask = async (request: object) =>
    (await panel({ positionals: [], flags: { request: JSON.stringify(request) } }, mac.deps)) as Record<
      string,
      any
    >;
  const at = { prototype: 'list', feature: '', dials: {}, target: null, offset: null };
  const anchor = { ...at, url: '/list/?v=2#/a', viewport: { width: 1, height: 1 } };
  const { person, client } = await ask({ op: 'me' });
  assert.deepEqual([person.id, person.kind, client], [s.max.id, 'studio', 'acme']);

  const added = await ask({ op: 'comment.add', body: 'Too small', anchor, audience: 'client' });
  assert.equal(added.comment.anchor.url, '/list/?v=2#/a');
  const [kept] = await s.review.listComments(scope, s.max, 'list');
  assert.deepEqual([kept.anchor?.url, kept.author.name], ['/rebrand/list/?v=2#/a', 'Max']);
  const thread = kept.id;
  const { comment } = await ask({ op: 'comment.reply', prototype: 'list', thread, body: 'On it' });
  await ask({ op: 'comment.edit', prototype: 'list', id: comment.id, body: 'Done' });
  await ask({ op: 'comment.resolve', prototype: 'list', id: thread, resolved: true });
  await s.review.add(scope, s.max, { body: 'Other', anchor: { ...anchor, prototype: 'other' } });
  const { comments: all } = await ask({ op: 'comments', prototype: 'list' });
  assert.deepEqual(all.map((c: { body: string; status: string }) => [c.body, c.status]).sort(), [
    ['Done', 'open'],
    ['Too small', 'resolved'],
  ]);

  // Client view: nothing while the prototype is internal, then the client-facing threads.
  const asClient = () => ask({ op: 'comments', prototype: 'list', viewAs: 'client' });
  assert.deepEqual((await asClient()).comments, []);
  await s.review.setAudience(scope, s.max, 'list', 'client');
  await ask({ op: 'comment.add', body: 'A note', anchor });
  assert.equal((await asClient()).comments.length, 2);

  assert.deepEqual((await ask({ op: 'comment.remove', prototype: 'list', id: comment.id })).removed, [
    comment.id,
  ]);
  await assert.rejects(ask({ op: 'people.add', name: 'X' }), /not a request/);
});

test('no share path opens the store, reads the studio folder or reaches the host: a home with no studio list', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const shared = await mac.send();
  assert.equal(await s.live(), shared.build);
  // One call before the build (may this Mac share here), then the share's start and finish.
  assert.deepEqual(
    mac.door.seen.map((c) => c.op),
    ['builds.ready', 'builds.start', 'builds.finish'],
  );
  for (const call of mac.door.seen)
    assert.deepEqual([call.host, call.authorization], [ADDRESS, `Bearer ${mac.token}`]);
  // The pre-flight's gate step reads the link and the Keychain, and sends nothing.
  assert.equal((await studioGate(mac.deps))?.ok, true);
  assert.equal(mac.door.seen.length, 3);
});

test('M17: two shares from the same live build, exactly one goes live, the other stops naming who shared and its files go', async () => {
  const s = await aShare();
  const max = await s.aMac(s.max);
  const miles = await s.aMac(s.miles);
  const first = await max.send();
  // Both start from the same live build and upload; Miles's finish lands first, while Max's waits on its last upload.
  const upload = max.deps.upload;
  let held = 0;
  max.deps.upload = async (permit, body) => {
    await upload(permit, body);
    if (++held === 2) await miles.send();
  };
  await assert.rejects(max.send(), stops('shared_meanwhile', /^Miles shared while you were sharing\.$/));
  const live = await s.live();
  assert.notEqual(live, first.build);
  assert.equal((await s.review.projectOf(scope))?.shared?.by.name, 'Miles');
  // Max's files went; Miles's build and the one before it stay whole.
  assert.deepEqual((await s.builds()).sort(), [first.build, live].sort());
  // At the service, both finishing at once: one wins the claim, the other stops; never both.
  const files = ['a.js', 'b.js'].map((path) => ({ path, size: 1 }));
  const a = await startAt(s.review, scope, s.max, files);
  const b = await startAt(s.review, scope, s.miles, files);
  assert.equal(a.expected, live);
  assert.equal(b.expected, live);
  for (const started of [a, b])
    for (const f of files)
      await s.files.put(`c/acme/rebrand/${started.build}/${f.path}`, new Uint8Array(1), 'text/plain');
  const finish = (who: Person, started: typeof a) =>
    s.review.finishShare(scope, who, { build: started.build, expected: live, commit: null, files }, s.files);
  const results = await Promise.allSettled([finish(s.max, a), finish(s.miles, b)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const won = results[0].status === 'fulfilled' ? a.build : b.build;
  const lost = won === a.build ? b.build : a.build;
  assert.equal(await s.live(), won);
  assert.deepEqual(await s.files.list(`c/acme/rebrand/${lost}/`), []);
  const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.match(loser.reason.message, /^(Max|Miles) shared while you were sharing\.$/);
});

test('a share that stops between its claim and the pointer is finished by the next call for the project', async () => {
  const s = await aShare();
  const files = [{ path: 'index.html', size: 2 }];
  const started = await startAt(s.review, scope, s.max, files);
  await s.files.put(`c/acme/rebrand/${started.build}/index.html`, new Uint8Array(2), 'text/html');
  // The store takes the claim, then stops answering before the pointer write lands.
  const flaky = { ...s.kv };
  let down = false;
  flaky.hsetnx = async (key, field, value) => {
    const done = await s.kv.hsetnx(key, field, value);
    if (field.startsWith('after:')) down = true;
    return done;
  };
  flaky.hset = async (key, field, value) => {
    if (down) throw new Error('store went away');
    return s.kv.hset(key, field, value);
  };
  const cut = createReview(flaky, { now: () => new Date(s.clock.at) });
  await assert.rejects(
    cut.finishShare(scope, s.max, { build: started.build, expected: null, commit: null, files }, s.files),
    /store went away/,
  );
  assert.equal(await s.live(), null);
  assert.equal(await s.kv.hget(keyOf(scope, 'builds'), 'after:none'), started.build);
  // The next share's start reads the pointer: it finishes the claim first, and answers that build as live.
  const next = await startAt(s.review, scope, s.miles, files);
  assert.equal(next.expected, started.build);
  assert.equal(await s.live(), started.build);
  assert.equal((await s.review.projectOf(scope))?.shared?.by.name, 'Max');
  // The first Mac's finish, sent again, answers as done.
  const again = await s.review.finishShare(
    scope,
    s.max,
    { build: started.build, expected: null, commit: null, files },
    s.files,
  );
  assert.equal(again.build, started.build);
});

test('a permit is refused outside its path, over a file, over its size, with another type, and once expired', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const call = (op: string, fields: Record<string, unknown>) =>
    mac.deps.mac.fetch(`https://${ADDRESS}/api/mac`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${mac.token}` },
      body: JSON.stringify({ op, api: MAC_API, client: 'acme', project: 'rebrand', ...fields }),
    });
  const started = (await (
    await call('builds.start', {
      expected: null,
      files: [
        { path: 'index.html', size: 4 },
        { path: 'app.js', size: 4 },
      ],
    })
  ).json()) as { build: string; permits: { file: string; path: string; token: string; type: string }[] };
  const [page, js] = started.permits;
  assert.deepEqual(
    [page.file, page.path, page.type],
    ['index.html', `c/acme/rebrand/${started.build}/index.html`, 'text/html; charset=utf-8'],
  );
  assert.equal(js.type, 'text/javascript; charset=utf-8');
  const body = new Uint8Array(4);
  // Outside its path: another file of the build, or another client's folder.
  await assert.rejects(s.blob.upload({ ...page, path: js.path }, body), /BlobPathnameMismatchError/);
  await assert.rejects(
    s.blob.upload({ ...page, path: `c/bravo/rebrand/${started.build}/index.html` }, body),
    /BlobPathnameMismatchError/,
  );
  // Another type than the one the site gave from the path.
  await assert.rejects(s.blob.upload({ ...page, type: 'text/html' }, body), /Content type mismatch/);
  // Over its size.
  await assert.rejects(s.blob.upload(page, new Uint8Array(5)), /BlobFileTooLargeError/);
  // Its own path once; never over the file after.
  await s.blob.upload(page, body);
  await assert.rejects(s.blob.upload(page, body), /already exists/);
  // Past its hour.
  s.clock.at += 60 * 60_000 + 1;
  await assert.rejects(s.blob.upload(js, body), /BlobClientTokenExpiredError/);
  // The real permit: a client token for that one path, never over a file, the size, the one type, until its end.
  const made = await blobPermits('vercel_blob_rw_northstore_secretsecretsecret')({
    pathname: page.path,
    size: 4,
    type: page.type,
    until: 1_900_000_000_000,
  });
  assert.match(made, /^vercel_blob_client_northstore_/);
  const payload = getPayloadFromClientToken(made);
  assert.deepEqual(payload, {
    pathname: page.path,
    allowOverwrite: false,
    addRandomSuffix: false,
    maximumSizeInBytes: 4,
    allowedContentTypes: ['text/html; charset=utf-8'],
    validUntil: 1_900_000_000_000,
  });
  // The site takes a file's type from its path, never from the Mac, and refuses a path outside the build.
  const sent = (await (
    await call('builds.start', {
      expected: null,
      files: [
        { path: '../bravo/index.html', size: 1, type: 'text/html' },
        { path: '/etc/passwd', size: 1 },
        { path: 'a//b.js', size: 1 },
        { path: 'x.js', size: 1 },
        { path: 'x.js', size: 1 },
      ],
    })
  ).json()) as { error: string; problems: string[] };
  assert.equal(sent.error, 'Some fields are not valid.');
  assert.equal(sent.problems.length, 4);
  assert.match(sent.problems.join('\n'), /files\[4\] path: listed twice/);
});

test('builds.finish with a file of the wrong size stops, and its files go', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const upload = mac.deps.upload;
  mac.deps.upload = async (permit, body) =>
    upload(permit, permit.file === 'index.html' ? body.slice(0, 3) : body);
  await assert.rejects(mac.send(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.equal(
      e.message,
      'Some files of this share are missing from the file store or have the wrong size, so nothing went live.',
    );
    assert.deepEqual(e.detail?.problems, ['index.html: 3 bytes, listed as 9', 'files: removed']);
    return true;
  });
  assert.equal(await s.live(), null);
  assert.deepEqual(await s.builds(), []);
});

test('a build id from another project or another person is not found, and a removed Mac between start and finish is refused', async () => {
  const s = await aShare();
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'refresh', name: 'Refresh' });
  const files = [{ path: 'index.html', size: 1 }];
  const mine = await startAt(s.review, scope, s.max, files);
  await s.files.put(`c/acme/rebrand/${mine.build}/index.html`, new Uint8Array(1), 'text/html');
  const input = { build: mine.build, expected: null, commit: null, files };
  // Miles finishing Max's build, or Max finishing it as another project's: no such build either way.
  await assert.rejects(s.review.finishShare(scope, s.miles, input, s.files), /^Error: No such build\.$/);
  await assert.rejects(
    s.review.finishShare({ client: 'acme', project: 'refresh' }, s.max, input, s.files),
    /^Error: No such build\.$/,
  );
  // A Client never starts or finishes one.
  const rae = (
    await s.review.addPerson({ client: 'acme' }, cli, { name: 'Rae', team: 'Acme', kind: 'client' })
  ).person;
  await assert.rejects(startAt(s.review, scope, rae, files), /You cannot do that/);
  assert.equal(await s.live(), null);
  // A Mac removed after it started a share: its finish is refused at the door, and nothing went live.
  const mac = await s.aMac(s.max);
  const upload = mac.deps.upload;
  let once = false;
  mac.deps.upload = async (permit, body) => {
    await upload(permit, body);
    if (once) return;
    once = true;
    const [device] = (await s.review.listDevices(s.max, s.max.id)) as { id: string }[];
    await s.review.revokeDevice(s.max, device.id);
  };
  await assert.rejects(mac.send(), stops('mac_refused', /This Mac cannot reach the studio now/));
  assert.equal(await s.live(), null);
});

test('both API mismatches stop a share before anything is built or sent: this Mac too old, or the studio too old', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const range = (min: number, max: number) =>
    (async () =>
      new Response(JSON.stringify({ error: 'x', api: { min, max } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
  const stopped = (fetcher: typeof fetch) =>
    share(
      { positionals: [], flags: { skip: [], replace: undefined } },
      { ...mac.deps, mac: { ...mac.deps.mac, fetch: fetcher } },
    ).catch((e) => e);
  assert.equal((await stopped(range(2, 2))).message, 'Update Design Hub first.');
  assert.equal((await stopped(range(0, 0))).message, 'The studio needs updating: ask Miles.');
  // A door on this API number from before the share ops: it answers them as unknown, and the studio needs updating.
  const hosts = hostCache();
  const older = (async (input: string, init: RequestInit) => {
    const request = new Request(input, init);
    const { op } = (await request.clone().json()) as { op: string };
    if (op.startsWith('builds.'))
      return new Response(JSON.stringify({ error: UNKNOWN_OP, api: { min: 1, max: 1 } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    return macDoor(request, s.review, hosts);
  }) as unknown as typeof fetch;
  const old = await stopped(older);
  assert.equal(old.message, 'The studio needs updating: ask Miles.');
  assert.equal(old.detail.code, 'studio_outdated');
  assert.equal(mac.built(), 0, 'nothing was built');
  assert.match(old.detail.fix, /design-hub studio deploy/);
  assert.deepEqual(await s.files.list('c/'), []);
  assert.equal(await s.live(), null);
});

test('a site without its file store token says so plainly, before any build is started', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  mac.door.door.share = null;
  const stop = await mac.send().catch((e) => e);
  assert.equal(stop.message, 'The studio cannot take a share: its site has no BLOB_READ_WRITE_TOKEN.');
  assert.equal(stop.detail.code, 'no_file_store');
  assert.match(stop.detail.fix, /^Ask the studio’s owner to connect/);
  assert.equal(mac.built(), 0, 'nothing was built');
  assert.deepEqual(await s.kv.hgetall(keyOf(scope, 'builds')), {});
});

test('the file budget reaches the Mac: a free studio refuses a share past it, with the count and the day it frees', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const today = new Date(s.clock.at).toISOString().slice(0, 10);
  await s.kv.hincrby(keyOf('studio', 'usage'), '2030-02-12', 1_000);
  await s.kv.hincrby(keyOf('studio', 'usage'), today, 799);
  const stop = await mac.send().catch((e) => e);
  assert.equal(
    stop.message,
    'This share needs 2 files, and the studio has shared 1,799 of the 1,800 a free plan allows in 32 days. On 2030-03-16, the files shared on 2030-02-12 stop counting.',
  );
  assert.equal(stop.detail.code, 'file_budget');
  assert.match(stop.detail.fix, /on or after 2030-03-16/);
  assert.equal(s.blob.asked.size, 0);
  assert.equal(await s.kv.hget(keyOf('studio', 'usage'), today), '799');
  // Paid: no budget.
  await s.review.setPlan(cli, 'paid');
  assert.match(String((await mac.send()).build), /^[a-f0-9]{32}$/);
});

test('a share whose upload takes half an hour goes live: a permit lasts an hour', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const upload = mac.deps.upload;
  // A slow uplink: each file takes a quarter of an hour.
  mac.deps.upload = async (permit, body) => {
    s.clock.at += 15 * 60_000;
    await upload(permit, body);
  };
  const shared = await mac.send();
  assert.equal(await s.live(), shared.build);
});

test('an upload past the hour stops naming the cause and what helps, not "run share again"', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const upload = mac.deps.upload;
  mac.deps.upload = async (permit, body) => {
    s.clock.at += 61 * 60_000;
    await upload(permit, body);
  };
  const stop = await mac.send().catch((e) => e);
  assert.equal(
    stop.message,
    'The upload took over an hour, so its upload permits ended before every file went up.',
  );
  assert.equal(stop.detail.code, 'upload_too_slow');
  assert.equal(stop.detail.stage, 'upload');
  assert.match(stop.detail.fix, /Share from a faster connection, or make the build smaller/);
  assert.doesNotMatch(stop.detail.fix, /Run share again/);
  assert.equal(await s.live(), null);
});

test('an upload the SDK sends again after it landed counts as uploaded, and the share goes live', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const upload = mac.deps.upload;
  mac.deps.upload = async (permit, body) => {
    await upload(permit, body);
    await upload(permit, body);
  };
  const shared = await mac.send();
  assert.equal(await s.live(), shared.build);
});

test('share asks the door once before building: a removed Mac or a project the studio lacks stops with nothing built', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const [device] = (await s.review.listDevices(s.max, s.max.id)) as { id: string }[];
  await s.review.revokeDevice(s.max, device.id);
  await assert.rejects(mac.send(), stops('mac_refused'));
  assert.equal(mac.built(), 0);
  const other = await s.aMac(s.miles);
  writeLink(other.root, { studio: 'north', id: NORTH, client: 'acme', project: 'atlas' });
  await assert.rejects(other.send(), stops('project_unknown'));
  assert.equal(other.built(), 0);
  // A studio that does not answer stops the same way, by its code.
  const down = {
    ...other.deps,
    mac: {
      ...other.deps.mac,
      fetch: (async () => new Response('', { status: 502 })) as unknown as typeof fetch,
    },
  };
  writeLink(other.root, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  await assert.rejects(
    share({ positionals: [], flags: { skip: [], replace: undefined } }, down),
    stops('studio_down'),
  );
  assert.equal(other.built(), 0);
  assert.deepEqual(await s.kv.hgetall(keyOf(scope, 'builds')), {});
});

test('a share over a cap reaches the Mac by its code, with what helps', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  mac.deps.build = async (_base, out) => {
    writeFileSync(join(out, 'index.html'), '<p>hi</p>');
    writeFileSync(join(out, 'film.mp4'), new Uint8Array(101 * 1024 * 1024));
  };
  const stop = await mac.send().catch((e) => e);
  assert.equal(stop.detail.code, 'share_too_big');
  assert.deepEqual(stop.detail.problems, ['film.mp4: 101 MB']);
  assert.match(stop.detail.fix, /Make the build smaller/);
});

// The git rules (M18, M10, --replace), for a project whose repo the studio records.

/** The project's repo as every copy names it; git sends it to the local bare repo instead. */
const REPO_URL = 'https://github.com/acme/rebrand.git';

/** One git run in `cwd` for the test's own steps; a failure fails the test, with git's words. */
function git(cwd: string, ...args: string[]): string {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout.trim();
}

/** Writes a file in a copy and commits it. */
function commit(root: string, file: string, text: string): string {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `${file}: ${text}`);
  return git(root, 'rev-parse', 'HEAD');
}

/**
 * aShare with the project's repo recorded, acme/rebrand, and a local bare
 * repo standing in for it on GitHub, its default branch `branch`. `aCopy`
 * is a Mac's share setup whose project folder is a copy of the repo: the
 * first makes its first commit and pushes it, each after clones it.
 */
async function aRepo(branch = 'main') {
  const s = await aShare();
  await s.review.setRepo(scope, cli, 'acme/rebrand');
  const bare = tmp('origin');
  git(bare, 'init', '-q', '--bare', '-b', branch);
  const empty = () => spawnSync('git', ['-C', bare, 'rev-parse', '--verify', '-q', 'HEAD']).status !== 0;
  const aCopy = async (who: Person, { push = true } = {}) => {
    const mac = await s.aMac(who);
    git(mac.root, 'init', '-q', '-b', branch);
    git(mac.root, 'config', `url.${bare}.insteadOf`, REPO_URL);
    git(mac.root, 'remote', 'add', 'origin', REPO_URL);
    writeFileSync(join(mac.root, '.gitignore'), 'debug.log\n');
    if (empty()) {
      commit(mac.root, 'README.md', 'Rebrand');
      if (push) git(mac.root, 'push', '-q', '-u', 'origin', branch);
    } else {
      rmSync(join(mac.root, '.gitignore'));
      rmSync(join(mac.root, '.design-hub'), { recursive: true });
      git(mac.root, 'fetch', '-q', 'origin');
      git(mac.root, 'checkout', '-q', '-B', branch, `origin/${branch}`);
    }
    return mac;
  };
  const shared = async () => (await s.review.projectOf(scope))?.shared ?? null;
  return { ...s, bare, aCopy, shared };
}

test('M18: a copy at the pushed tip of the default branch, nothing uncommitted, shares and records HEAD', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const head = git(max.root, 'rev-parse', 'HEAD');
  // An ignored file does not count.
  writeFileSync(join(max.root, 'debug.log'), 'noise');
  const sent = await max.send();
  assert.deepEqual(sent.shared, { by: 'Max', commit: head, at: new Date(r.clock.at).toISOString() });
  assert.equal((await r.shared())?.commit, head);
  // Before building: the one call, then git, then the share's start and finish.
  assert.deepEqual(
    max.door.seen.map((c) => c.op),
    ['builds.ready', 'builds.start', 'builds.finish'],
  );
});

test('M18: the default branch is read from the repo, never assumed main; a worktree or detached HEAD on its tip shares', async () => {
  const r = await aRepo('trunk');
  const max = await r.aCopy(r.max);
  assert.equal(git(max.root, 'symbolic-ref', '--short', 'HEAD'), 'trunk');
  const first = await max.send();
  assert.equal(first.shared && (first.shared as { by: string }).by, 'Max');
  // Detached on the tip.
  git(max.root, 'checkout', '-q', '--detach', 'HEAD');
  await max.send();
  // A worktree of this copy on the tip, as its own project folder.
  git(max.root, 'checkout', '-q', 'trunk');
  const tree = join(tmp('worktrees'), 'rebrand');
  git(max.root, 'worktree', 'add', '-q', '--detach', tree, 'HEAD');
  max.deps.root = tree;
  max.deps.cwd = tree;
  const fromTree = await max.send();
  assert.equal((await r.shared())?.commit, git(max.root, 'rev-parse', 'HEAD'));
  assert.equal(await r.live(), fromTree.build);
  // A branch called main in a repo whose default is trunk is not the default branch.
  git(tree, 'checkout', '-q', '-b', 'main');
  commit(tree, 'a.txt', 'on main');
  await assert.rejects(
    max.send(),
    stops('not_default_branch', /^This copy is on branch main\. A share comes from the tip of trunk\.$/),
  );
});

test('section 4, a share from a branch, or with work not pushed: refused until the commit is the pushed tip, each saying what Claude offers', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const miles = await r.aCopy(r.miles);
  // A branch.
  git(max.root, 'checkout', '-q', '-b', 'try-blue');
  commit(max.root, 'blue.txt', 'blue');
  const branch = await max.send().catch((e) => e);
  assert.equal(branch.detail.code, 'not_default_branch');
  assert.match(branch.detail.fix, /^Offer to merge try-blue into main and push it/);
  // Back on main, a commit not pushed.
  git(max.root, 'checkout', '-q', 'main');
  commit(max.root, 'copy.txt', 'new words');
  const unpushed = await max.send().catch((e) => e);
  assert.equal(unpushed.message, 'This copy has commits that are not pushed to main.');
  assert.equal(unpushed.detail.code, 'not_pushed');
  assert.match(unpushed.detail.fix, /^Offer to push them: git push origin HEAD:main\./);
  // Uncommitted: a change to a tracked file, then an untracked file alone.
  git(max.root, 'push', '-q', 'origin', 'main');
  writeFileSync(join(max.root, 'copy.txt'), 'newer words');
  const changed = await max.send().catch((e) => e);
  assert.equal(changed.message, 'This copy has changes that are not committed.');
  assert.equal(changed.detail.code, 'uncommitted');
  assert.deepEqual(changed.detail.files, ['copy.txt']);
  git(max.root, 'checkout', '-q', '--', 'copy.txt');
  writeFileSync(join(max.root, 'notes.md'), 'draft');
  assert.deepEqual((await max.send().catch((e) => e)).detail.files, ['notes.md']);
  rmSync(join(max.root, 'notes.md'));
  // Behind: Miles's copy before Max's push.
  const behind = await miles.send().catch((e) => e);
  assert.equal(behind.message, 'This copy is behind main on GitHub.');
  assert.equal(behind.detail.code, 'behind');
  // Each other's work: Max's pushed, Miles's committed on the old tip.
  commit(miles.root, 'miles.txt', 'mine');
  const diverged = await miles.send().catch((e) => e);
  assert.equal(diverged.detail.code, 'diverged');
  assert.match(diverged.detail.fix, /never as conflict markers/);
  // No stop shows git's own words, and nothing was built or sent past the first call.
  for (const stop of [branch, unpushed, changed, behind, diverged])
    assert.doesNotMatch(`${stop.message} ${stop.detail.fix}`, /fatal|error:|hint:|<<<<<<<|>>>>>>>/);
  assert.equal(max.built(), 0);
  assert.equal(miles.built(), 0);
  assert.equal(await r.live(), null);
  assert.ok(max.door.seen.every((c) => c.op === 'builds.ready'));
  // Brought there, it shares.
  assert.equal((await max.send()).files, 2);
});

test('M18: a folder in no git repo, or in one whose origin is not the repo, stops; with no repo recorded it shares, with commit null inside another repo', async () => {
  const r = await aRepo();
  const mac = await r.aMac(r.max);
  const plain = await mac.send().catch((e) => e);
  assert.equal(
    plain.message,
    'This project’s folder is not in a git repo, so it is not a copy of acme/rebrand, recorded by CLI.',
  );
  assert.equal(plain.detail.code, 'not_a_clone');
  assert.doesNotMatch(plain.detail.fix, /set-url|remote add|Offer to clone/);
  // Inside another repo with no origin: not a copy of acme/rebrand.
  const outer = tmp('outer');
  git(outer, 'init', '-q', '-b', 'main');
  commit(outer, 'other.txt', 'not the project');
  const inner = join(outer, 'rebrand');
  writeLink(inner, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  mac.deps.root = inner;
  mac.deps.cwd = inner;
  const nested = await mac.send().catch((e) => e);
  assert.equal(nested.detail.code, 'wrong_origin');
  assert.equal(
    nested.message,
    'This copy has no origin, so share cannot tell whether it is a copy of acme/rebrand, recorded by CLI.',
  );
  assert.equal(mac.built(), 0);
  // Section 4, a project saved to This computer, with no repo: no git rule, and commit null inside another repo.
  await r.review.setRepo(scope, cli, null);
  writeFileSync(join(inner, 'untracked.txt'), 'x');
  await mac.send();
  assert.deepEqual([(await r.shared())?.by.name, (await r.shared())?.commit], ['Max', null]);
  // Its own repo, on a branch with work uncommitted: still no rule, and HEAD recorded.
  const own = await r.aMac(r.max);
  git(own.root, 'init', '-q', '-b', 'main');
  const head = commit(own.root, 'a.txt', 'one');
  git(own.root, 'checkout', '-q', '-b', 'side');
  writeFileSync(join(own.root, 'a.txt'), 'two');
  await own.send();
  assert.equal((await r.shared())?.commit, head);
});

test('M18, a project in a folder of its repo (a monorepo): the work tree that holds it is checked, and its HEAD is the commit', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const site = join(max.root, 'site');
  writeLink(site, { studio: 'north', id: NORTH, client: 'acme', project: 'rebrand' });
  git(max.root, 'add', '-A');
  git(max.root, 'commit', '-q', '-m', 'site');
  git(max.root, 'push', '-q', 'origin', 'main');
  max.deps.root = site;
  max.deps.cwd = site;
  await max.send();
  assert.equal((await r.shared())?.commit, git(max.root, 'rev-parse', 'HEAD'));
  // Every rule runs on the whole work tree: a file left outside the project's folder still stops it.
  writeFileSync(join(max.root, 'notes.txt'), 'draft');
  const stop = await max.send().catch((e) => e);
  assert.equal(stop.detail.code, 'uncommitted');
  assert.deepEqual(stop.detail.files, ['notes.txt']);
});

/**
 * A fake `ssh` first on PATH while `fn` runs: `ssh -G github-work` answers
 * hostname github.com, as an alias in a person's ssh settings would, any
 * other host itself; any other run fails, as a GitHub sign-in this Mac lacks.
 * Each run's arguments and GIT_TERMINAL_PROMPT go to the log it answers.
 */
async function withFakeSsh<T>(fn: (log: () => string, bin: string) => Promise<T>): Promise<T> {
  const bin = tmp('bin');
  const log = join(bin, 'log');
  writeFileSync(log, '');
  writeFileSync(
    join(bin, 'ssh'),
    `#!/bin/sh\necho "$* prompt=$GIT_TERMINAL_PROMPT" >> '${log}'\nif [ "$1" = "-G" ]; then\n  if [ "$2" = "github-work" ]; then echo "hostname github.com"; else echo "hostname $2"; fi\n  exit 0\nfi\nexit 255\n`,
    { mode: 0o755 },
  );
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    return await fn(() => readFileSync(log, 'utf8'), bin);
  } finally {
    process.env.PATH = path;
  }
}

test('M18: origin must be the recorded repo; the stop names both and who recorded it, offers no new remote, and never shows a password', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  git(
    max.root,
    'remote',
    'set-url',
    'origin',
    'https://x-access-token:p@ss@word@github.com/max/rebrand-fork.git',
  );
  const other = await max.send().catch((e) => e);
  assert.equal(
    other.message,
    'This copy’s origin is https://github.com/max/rebrand-fork.git, but the project’s repo is acme/rebrand, recorded by CLI.',
  );
  assert.equal(other.detail.code, 'wrong_origin');
  assert.doesNotMatch(JSON.stringify(other.detail), /p@ss|word|token/);
  // Never offers to repoint origin or add a remote: the two ways out are a corrected record or the right copy.
  assert.match(other.detail.fix, /^Do not change origin or add a remote\./);
  assert.match(other.detail.fix, /CLI or the studio’s owner runs design-hub project link with --repo/);
  assert.match(other.detail.fix, /work from a copy of github\.com\/acme\/rebrand instead\.$/);
  assert.doesNotMatch(other.detail.fix, /set-url|remote add/);
  git(max.root, 'remote', 'remove', 'origin');
  const none = await max.send().catch((e) => e);
  assert.equal(none.detail.code, 'wrong_origin');
  assert.doesNotMatch(none.detail.fix, /set-url|remote add/);
  // The ssh form, in another case: the same repo.
  git(max.root, 'remote', 'add', 'origin', 'git@github.com:Acme/Rebrand.git');
  git(max.root, 'config', `url.${r.bare}.insteadOf`, 'git@github.com:Acme/Rebrand.git');
  assert.equal((await max.send()).files, 2);
});

test('M18: origin through GitHub’s ssh host on 443, an ssh alias for github.com, or an insteadOf rewrite is the repo; another host is not, and no host reads as an option', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const via = async (url: string) => {
    git(max.root, 'remote', 'set-url', 'origin', url);
    git(max.root, 'config', `url.${r.bare}.insteadOf`, url);
    return max.send().catch((e) => e);
  };
  git(max.root, 'config', '--unset-all', `url.${r.bare}.insteadOf`);
  assert.equal((await via('ssh://git@ssh.github.com:443/acme/rebrand.git')).files, 2);
  await withFakeSsh(async (log) => {
    // An alias the person's ssh settings point at github.com (two GitHub accounts on one Mac).
    assert.equal((await via('git@github-work:acme/rebrand.git')).files, 2);
    assert.match(log(), /^-G github-work /m);
    // An alias for another host.
    assert.equal((await via('git@gitlab-work:acme/rebrand.git')).detail.code, 'wrong_origin');
    // A host that would read as an option never reaches ssh.
    assert.equal((await via('git@-oProxyCommand=x:acme/rebrand.git')).detail.code, 'wrong_origin');
    assert.doesNotMatch(log(), /ProxyCommand/);
  });
  // project link reads origin as git uses it: written as a shorthand insteadOf turns into github.com.
  git(max.root, 'config', '--unset-all', `url.${r.bare}.insteadOf`);
  git(max.root, 'remote', 'set-url', 'origin', 'work:acme/rebrand');
  git(max.root, 'config', 'url.https://github.com/.insteadOf', 'work:');
  const linked = await project(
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
    max.deps,
  );
  assert.equal(linked.project.repo, 'acme/rebrand');
});

test('git never waits for a person: no terminal prompt, ssh in batch mode unless the person set their own, and a failed sign-in says so', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  git(max.root, 'config', '--unset-all', `url.${r.bare}.insteadOf`);
  git(max.root, 'remote', 'set-url', 'origin', 'git@github.com:acme/rebrand.git');
  await withFakeSsh(async (log, bin) => {
    const stop = await max.send().catch((e) => e);
    assert.equal(stop.detail.code, 'fetch_failed');
    assert.equal(stop.message, 'Could not fetch acme/rebrand from GitHub.');
    assert.match(stop.detail.fix, /signed in to GitHub/);
    assert.match(log(), /^-o BatchMode=yes .*git@github\.com .*prompt=0$/m);
    // The person's own ssh command is left as it is.
    writeFileSync(join(bin, 'log'), '');
    git(max.root, 'config', 'core.sshCommand', 'ssh -o IdentitiesOnly=yes');
    assert.equal((await max.send().catch((e) => e)).detail.code, 'fetch_failed');
    assert.match(log(), /^-o IdentitiesOnly=yes /m);
    assert.doesNotMatch(log(), /BatchMode/);
  });
});

test('a Mac with no git: a project with a repo stops with its own code; one with none shares with commit null', async () => {
  const r = await aRepo();
  const mac = await r.aMac(r.max);
  const path = process.env.PATH;
  process.env.PATH = tmp('no-git');
  try {
    const stop = await mac.send().catch((e) => e);
    assert.equal(stop.detail.code, 'no_git');
    assert.equal(stop.message, 'Git is not installed on this Mac. A project with a repo needs it.');
    await r.review.setRepo(scope, cli, null);
    await mac.send();
  } finally {
    process.env.PATH = path;
  }
  assert.equal((await r.shared())?.commit, null);
});

test('M18: a fetch that fails, or a repo with nothing pushed, stops with plain words', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max, { push: false });
  const empty = await max.send().catch((e) => e);
  assert.equal(empty.message, 'acme/rebrand has nothing on GitHub yet.');
  assert.equal(empty.detail.code, 'nothing_pushed');
  git(max.root, 'config', '--unset', `url.${r.bare}.insteadOf`);
  git(max.root, 'config', `url.${join(r.bare, 'gone')}.insteadOf`, REPO_URL);
  const down = await max.send().catch((e) => e);
  assert.equal(down.message, 'Could not fetch acme/rebrand from GitHub.');
  assert.equal(down.detail.code, 'fetch_failed');
  assert.match(down.detail.fix, /gh auth status/);
  assert.doesNotMatch(JSON.stringify(down.detail), /fatal|does not appear|repository/i);
  assert.equal(max.built(), 0);
});

test('M10 and section 4, two people edit on one day: work shared that is not in your copy stops the share, "Max shared newer work. Get it first?", and pulling it lets it go', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const miles = await r.aCopy(r.miles);
  const theirs = commit(max.root, 'hero.txt', 'Max’s hero');
  git(max.root, 'push', '-q', 'origin', 'main');
  await max.send();
  // Miles worked on his own copy that day and has not pulled.
  commit(miles.root, 'footer.txt', 'Miles’s footer');
  const stop = await miles.send().catch((e) => e);
  assert.equal(stop.message, 'Max shared newer work. Get it first?');
  assert.equal(stop.detail.code, 'newer_work');
  assert.deepEqual(stop.detail.shared, { by: 'Max', commit: theirs, at: new Date(r.clock.at).toISOString() });
  assert.match(
    stop.detail.fix,
    /^Offer to get it: git pull origin main, then share again\. A conflict you cannot resolve goes to the user as two choices, never as conflict markers\./,
  );
  assert.equal(miles.built(), 0);
  assert.equal((await r.shared())?.by.name, 'Max');
  // He gets it, pushes, and shares: both people's work is live, his name on it.
  git(miles.root, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main');
  git(miles.root, 'push', '-q', 'origin', 'main');
  await miles.send();
  assert.equal((await r.shared())?.by.name, 'Miles');
  assert.equal((await r.shared())?.commit, git(miles.root, 'rev-parse', 'HEAD'));
  // A live share that records no commit (shared before, or while the project had no repo) stops no one.
  const again = await r.aCopy(r.max);
  await r.review.setRepo(scope, cli, null);
  const open = await startAt(r.review, scope, r.max, [{ path: 'x.txt', size: 1 }]);
  await r.files.put(`c/acme/rebrand/${open.build}/x.txt`, new Uint8Array(1), 'text/plain');
  await r.review.finishShare(
    scope,
    r.max,
    { build: open.build, expected: open.expected, commit: null, files: [{ path: 'x.txt', size: 1 }] },
    r.files,
  );
  assert.equal((await r.shared())?.commit, null);
  await r.review.setRepo(scope, cli, 'acme/rebrand');
  await again.send();
  assert.equal((await r.shared())?.by.name, 'Max');
});

test('M10, --replace: work not on the default branch is replaced only by naming its commit in full; anything else is refused at both ends', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const miles = await r.aCopy(r.miles);
  // Max shares a commit that then leaves main (the branch was put back): pulling cannot bring it.
  const gone = commit(max.root, 'hero.txt', 'Max’s hero');
  git(max.root, 'push', '-q', 'origin', 'main');
  await max.send();
  git(max.root, 'push', '-q', '--force', 'origin', `${gone}~1:main`);
  git(miles.root, 'fetch', '-q', 'origin');
  const stop = await miles.send().catch((e) => e);
  assert.equal(stop.detail.code, 'newer_work');
  assert.match(
    stop.detail.fix,
    new RegExp(
      `^Max’s shared work is not on main\\. .*share --replace ${gone}, and only after the user says yes to losing it\\.$`,
    ),
  );
  // Wrong, short, or on a project with no repo: refused before anything is built.
  const other = git(miles.root, 'rev-parse', 'HEAD');
  assert.equal((await miles.send(other).catch((e) => e)).detail.code, 'replace_mismatch');
  assert.equal((await miles.send(gone.slice(0, 12)).catch((e) => e)).detail.code, 'replace_mismatch');
  await r.review.setRepo(scope, cli, null);
  assert.equal((await miles.send(gone).catch((e) => e)).detail.code, 'replace_not_needed');
  await r.review.setRepo(scope, cli, 'acme/rebrand');
  assert.equal(miles.built(), 0);
  // The other M18 rules still hold under --replace.
  writeFileSync(join(miles.root, 'notes.md'), 'draft');
  assert.equal((await miles.send(gone).catch((e) => e)).detail.code, 'uncommitted');
  rmSync(join(miles.root, 'notes.md'));
  // The site checks it again at the claim: a finish naming another commit is refused, and its files go.
  const files = [{ path: 'a.js', size: 1 }];
  const started = await startAt(r.review, scope, r.miles, files);
  await r.files.put(`c/acme/rebrand/${started.build}/a.js`, new Uint8Array(1), 'text/plain');
  const finish = (replace: string) =>
    r.review.finishShare(
      scope,
      r.miles,
      { build: started.build, expected: started.expected, commit: other, files, replace },
      r.files,
    );
  await assert.rejects(finish(other), (e: Error & { said?: { reason?: string } }) => {
    assert.equal(e.said?.reason, 'replace_mismatch');
    assert.equal(
      e.message,
      `--replace names a commit that is not live. The live share is Max’s, from commit ${gone}.`,
    );
    return true;
  });
  assert.deepEqual(await r.files.list(`c/acme/rebrand/${started.build}/`), []);
  // With the live commit in full: Miles's work goes live in Max's place, his name on it.
  await miles.send(gone);
  assert.deepEqual([(await r.shared())?.by.name, (await r.shared())?.commit], ['Miles', other]);
  // Once his work is live, --replace naming Max's again is refused: it is not the live commit.
  assert.equal((await miles.send(gone).catch((e) => e)).detail.code, 'replace_mismatch');
  // And naming his own, now in his history, is not needed.
  assert.equal((await miles.send(other).catch((e) => e)).detail.code, 'replace_not_needed');
});

test('M10 and M17: a share that went live while this one was building stops it before any upload; one during the upload loses the claim', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const miles = await r.aCopy(r.miles);
  await max.send();
  // Miles's build runs while Max shares: the start is refused, nothing uploaded, nothing counted.
  const build = miles.deps.build;
  miles.deps.build = async (base, out) => {
    await build(base, out);
    await max.send();
  };
  const today = new Date(r.clock.at).toISOString().slice(0, 10);
  const stop = await miles.send().catch((e) => e);
  assert.equal(stop.message, 'Max shared while you were sharing.');
  assert.equal(stop.detail.code, 'shared_meanwhile');
  // Max's two shares of two files each, and none of Miles's.
  assert.equal(await r.kv.hget(keyOf('studio', 'usage'), today), '4');
  assert.equal(r.blob.asked.size, 4);
  assert.equal((await r.shared())?.by.name, 'Max');
  // With --replace, a share during the upload still loses the claim: it replaces only what it named.
  miles.deps.build = build;
  const gone = commit(max.root, 'hero.txt', 'hero');
  git(max.root, 'push', '-q', 'origin', 'main');
  await max.send();
  git(max.root, 'push', '-q', '--force', 'origin', `${gone}~1:main`);
  git(miles.root, 'fetch', '-q', 'origin');
  git(miles.root, 'reset', '-q', '--hard', 'origin/main');
  const upload = miles.deps.upload;
  let once = false;
  miles.deps.upload = async (permit, body) => {
    await upload(permit, body);
    if (once) return;
    once = true;
    git(max.root, 'reset', '-q', '--hard', 'origin/main');
    await max.send(gone);
  };
  const lost = await miles.send(gone).catch((e) => e);
  assert.equal(lost.detail.code, 'shared_meanwhile');
  assert.equal((await r.shared())?.by.name, 'Max');
});

test('M10, a shallow copy: a live commit not in its short history stops with its own code, never as newer work', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  await max.send();
  const live = git(max.root, 'rev-parse', 'HEAD');
  commit(max.root, 'later.txt', 'later');
  git(max.root, 'push', '-q', 'origin', 'main');
  // Miles clones the tip alone, newer than what is live.
  const miles = await r.aMac(r.miles);
  rmSync(miles.root, { recursive: true });
  git(tmpdir(), 'clone', '-q', '--depth', '1', `file://${r.bare}`, miles.root);
  git(miles.root, 'config', `url.file://${r.bare}.insteadOf`, REPO_URL);
  git(miles.root, 'remote', 'set-url', 'origin', REPO_URL);
  assert.equal(spawnSync('git', ['-C', miles.root, 'cat-file', '-e', live]).status === 0, false);
  const stop = await miles.send().catch((e) => e);
  assert.equal(stop.detail.code, 'shallow_copy');
  assert.equal(
    stop.message,
    'This copy holds only recent history, so share cannot tell whether Max’s shared work is in it.',
  );
  assert.match(stop.detail.fix, /git fetch --unshallow origin/);
  assert.equal(miles.built(), 0);
  // With the full history it is not newer work, and it shares.
  git(miles.root, 'fetch', '-q', '--unshallow', 'origin');
  await miles.send();
  assert.equal((await r.shared())?.by.name, 'Miles');
});

test('a default branch whose name is not safe to print is described in words, and no fix command carries it', async () => {
  const r = await aRepo('trunk;x');
  const max = await r.aCopy(r.max);
  const miles = await r.aCopy(r.miles);
  commit(max.root, 'hero.txt', 'hero');
  git(max.root, 'push', '-q', 'origin', 'trunk;x');
  const behind = await miles.send().catch((e) => e);
  assert.equal(behind.detail.code, 'behind');
  assert.equal(behind.message, 'This copy is behind the default branch on GitHub.');
  assert.doesNotMatch(JSON.stringify(behind.detail), /trunk/);
  await max.send();
  const newer = await miles.send().catch((e) => e);
  assert.equal(newer.detail.code, 'newer_work');
  assert.doesNotMatch(newer.detail.fix, /trunk|git pull/);
});

test('an answer from the door of the wrong shape is a studio that needs updating, never a git argument', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const fetcher = max.deps.mac.fetch;
  const bent = (change: (ready: Record<string, unknown>) => void) =>
    (async (input: string, init: RequestInit) => {
      const answer = await fetcher(input, init);
      const body = JSON.parse(String(init.body)) as { op?: string };
      if (body.op !== 'builds.ready') return answer;
      const json = (await answer.json()) as Record<string, unknown>;
      change(json);
      return new Response(JSON.stringify(json), {
        status: answer.status,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
  for (const change of [
    (j: Record<string, unknown>) => {
      j.shared = { by: { name: 'Max' }, commit: '--upload-pack=x', at: 'now' };
    },
    (j: Record<string, unknown>) => {
      j.shared = { by: {}, commit: null, at: 'now' };
    },
    (j: Record<string, unknown>) => {
      j.repo = '-acme/rebrand';
    },
    (j: Record<string, unknown>) => {
      j.repo = { owner: 'acme' };
    },
    (j: Record<string, unknown>) => {
      j.build = '../x';
    },
  ]) {
    max.deps.mac = { ...max.deps.mac, fetch: bent(change) };
    const stop = await max.send().catch((e) => e);
    assert.equal(stop.detail?.code, 'studio_outdated', String(change));
    max.deps.mac = { ...max.deps.mac, fetch: fetcher };
  }
  assert.equal(max.built(), 0);
});

test('the site holds the share to its checks: builds.start needs the build the Mac saw live, and builds.finish on a project with a repo needs a commit', async () => {
  const r = await aRepo();
  const files = [{ path: 'a.js', size: 1 }];
  await assert.rejects(
    r.review.startShare(scope, r.max, files, undefined),
    (e: Error & { problems?: string[] }) => String(e.problems).startsWith('expected:'),
  );
  const started = await startAt(r.review, scope, r.max, files);
  await r.files.put(`c/acme/rebrand/${started.build}/a.js`, new Uint8Array(1), 'text/plain');
  for (const commit of [null, 'HEAD', 'abc'])
    await assert.rejects(
      r.review.finishShare(
        scope,
        r.max,
        { build: started.build, expected: started.expected, commit, files },
        r.files,
      ),
      (e: Error & { problems?: string[] }) => String(e.problems).startsWith('commit:'),
    );
  assert.equal(await r.live(), null);
});

test('section 4, rolling back: an earlier state goes out as a new commit and a new build; the pointer never returns to a build it left', async () => {
  const r = await aRepo();
  const max = await r.aCopy(r.max);
  const first = await max.send();
  commit(max.root, 'hero.txt', 'v2');
  git(max.root, 'push', '-q', 'origin', 'main');
  const second = await max.send();
  // Back to the first state by a revert, pushed: a new build, never the first one again.
  git(max.root, 'revert', '--no-edit', 'HEAD');
  git(max.root, 'push', '-q', 'origin', 'main');
  const back = await max.send();
  assert.notEqual(back.build, first.build);
  assert.notEqual(back.build, second.build);
  assert.equal(await r.live(), back.build);
  // A copy reset to the first commit cannot share over the newer work.
  const old = await r.aCopy(r.miles);
  git(old.root, 'reset', '-q', '--hard', 'HEAD~2');
  assert.equal((await old.send().catch((e) => e)).detail.code, 'newer_work');
});

// Slice 3's exit checks (studio-members.md, section 6 row 3).

/** Every op a linked project's commands send through the Mac door. */
const CLI_OPS = [
  'comments.list',
  'comments.locate',
  'comment.resolve',
  'comment.triage',
  'comment.add',
  'comment.reply',
  'comment.edit',
  'comment.remove',
  'people.list',
  'people.add',
  'people.link',
  'people.signOut',
  'people.revoke',
  'people.access',
  'people.email',
  'access.get',
  'access.set',
  'projects.create',
  'projects.repo',
  'builds.ready',
  'builds.start',
  'builds.finish',
];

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

/**
 * Max's Mac, which holds no studio folder and whose home lists none, runs
 * every project command once, a share from a copy of the repo included,
 * with a store opener that throws. Answers what the door saw.
 */
async function walk() {
  const r = await aRepo();
  const mac = await r.aCopy(r.max);
  const studios = JSON.parse(readFileSync(join(mac.home, 'studios.json'), 'utf8')) as { studios?: object };
  assert.deepEqual(Object.keys(studios.studios ?? {}), [], 'the home lists no studio folder');
  const thread = await r.review.add(scope, cli, {
    body: 'Spacing off',
    anchor: {
      prototype: 'sample-list',
      feature: 'sample',
      url: '/rebrand/sample-list/',
      dials: {},
      target: 'main',
      offset: null,
      viewport: { width: 1440, height: 900 },
    },
  });
  // project link by address: the repo, none recorded, set through projects.repo.
  await r.review.setRepo(scope, cli, null);
  const linked = await project(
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
    mac.deps,
  );
  assert.equal(linked.repo, 'set');
  await comments({ positionals: ['summary'], flags: commentFlags }, mac.deps);
  await comments({ positionals: ['resolve', thread.id], flags: commentFlags }, mac.deps);
  const added = await people(
    { positionals: ['add'], flags: peopleFlags({ name: 'Rae', team: 'Acme' }) },
    mac.deps,
  );
  const rae = (added.person as Person).id;
  await people({ positionals: ['list'], flags: peopleFlags() }, mac.deps);
  await people({ positionals: ['link', rae], flags: peopleFlags() }, mac.deps);
  await people({ positionals: ['access'], flags: peopleFlags({ access: '6m' }) }, mac.deps);
  await people({ positionals: ['revoke', rae], flags: peopleFlags() }, mac.deps);
  // The pre-flight's one studio step: the link and the Keychain, nothing sent.
  assert.equal((await studioGate(mac.deps))?.ok, true);
  const sent = await mac.send();
  return { ...r, mac, thread, rae, sent };
}

test('exit: no project command opens the store or reads the studio folder, and comments, people, projects and shares record the person', async () => {
  const w = await walk();
  const max = { id: w.max.id, name: 'Max', team: 'North' };
  assert.deepEqual((await w.review.allComments(scope, cli))[0].resolvedBy, max);
  assert.deepEqual((await w.review.person({ client: 'acme' }, w.rae))?.addedBy, max);
  assert.deepEqual((await w.shared())?.by, max);
  assert.equal((await w.shared())?.commit, git(w.mac.root, 'rev-parse', 'HEAD'));
  const repo = (await w.review.projectOf(scope))?.repo;
  assert.deepEqual([repo?.owner, repo?.name, repo?.by], ['acme', 'rebrand', max]);
  // Every call went to the address join recorded, with this Mac's token, and each is an op of the door.
  for (const call of w.mac.door.seen) {
    assert.deepEqual([call.host, call.authorization], [ADDRESS, `Bearer ${w.mac.token}`]);
    assert.ok(CLI_OPS.includes(call.op), call.op);
  }
});

test('exit: both API mismatches stop cleanly on every op the CLI sends, and a studio without the op says it needs updating', async () => {
  const w = await walk();
  const sent = new Set(w.mac.door.seen.map((c) => c.op));
  for (const op of [
    'projects.create',
    'projects.repo',
    'comments.list',
    'comment.resolve',
    'people.add',
    'builds.ready',
    'builds.start',
    'builds.finish',
  ])
    assert.ok(sent.has(op), op);
  const answering = (status: number, body: Record<string, unknown>) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
  const hosts = hostCache();
  for (const op of CLI_OPS) {
    const via = (fetcher: typeof fetch) =>
      openDoor({ ...w.mac.deps, mac: { ...w.mac.deps.mac, fetch: fetcher } }, NORTH, scope)
        .call(op, {})
        .catch((e) => e);
    // The site refuses an API number outside its range; the CLI stops by the range it answers: this Mac too old, or the studio.
    for (const [api, served, message, code] of [
      [MAC_API - 1, MAC_API + 1, 'Update Design Hub first.', 'cli_outdated'],
      [MAC_API + 1, MAC_API - 1, 'The studio needs updating: ask Miles.', 'studio_outdated'],
    ] as const) {
      const ask = new Request(`https://${ADDRESS}/api/mac`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${w.mac.token}` },
        body: JSON.stringify({ op, api, ...scope }),
      });
      const site = await macDoor(ask, w.review, hosts);
      assert.equal(site.status, 409, `${op} ${api}`);
      const stop = await via(answering(409, { error: 'x', api: { min: served, max: served } }));
      assert.equal(stop.message, message, `${op} ${api}`);
      assert.equal(stop.detail.code, code, `${op} ${api}`);
      assert.ok(stop.detail.fix, `${op} ${api}`);
    }
    const older = await via(answering(400, { error: UNKNOWN_OP, api: MAC_APIS }));
    assert.equal(older.detail.code, 'studio_outdated', op);
  }
});
