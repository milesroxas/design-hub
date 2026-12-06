// `share` on a member's Mac that holds no studio folder: every studio step
// goes through the Mac door, run in this process over the studio's store
// (server/mac.ts), and every file straight to the studio's file store with
// its permit (a fake that refuses what a real permit refuses). The studio's
// folder, store, host and .env are never reached: each fails the test if
// asked. Rows of studio-members.md: M10, M17, section 4 on shares.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { getPayloadFromClientToken } from '@vercel/blob/client';
import { memoryFiles } from '../core/files.ts';
import { KEY_HOLDER, MAC_API, type Person, UNKNOWN_OP } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { keyOf, memoryKV } from '../core/review/store.ts';
import { blobPermits } from '../server/blob.ts';
import { hostCache } from '../server/hosts.ts';
import { macDoor } from '../server/mac.ts';
import { fakeBlob, fakeMac } from './lib/fake-host.ts';
import { writeLink } from './lib/linked.ts';
import { studioGate } from './preflight.ts';
import { headOf, type ShareDeps, run as share } from './share.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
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
      preflight: async () => ({ ok: true, steps: [] }),
      opens: () => [],
      upload: blob.upload,
      commit: () => null,
    };
    const send = async (): Promise<Record<string, unknown>> =>
      share({ positionals: [], flags: { skip: [] } }, deps);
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
  spawnSync('git', [
    '-C',
    mac.root,
    '-c',
    'user.name=Max',
    '-c',
    'user.email=m@x.test',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'one',
  ]);
  const head = headOf(mac.root);
  assert.match(String(head), /^[0-9a-f]{40}$/);
  mac.deps.commit = () => headOf(mac.root);
  const shared = await mac.send();
  const at = new Date(s.clock.at).toISOString();
  assert.deepEqual(shared.shared, { by: 'Max', commit: head, at });
  assert.equal(shared.address, `https://${ACME}/rebrand/`);
  const record = await s.review.projectOf(scope);
  assert.equal(record?.build, shared.build);
  assert.deepEqual(record?.shared, { by: { id: s.max.id, name: 'Max', team: 'North' }, commit: head, at });
  // Not a git repo: the commit is null, and the person is still recorded.
  assert.equal(headOf(tmp('plain')), null);
  const miles = await s.aMac(s.miles);
  await miles.send();
  assert.deepEqual((await s.review.projectOf(scope))?.shared?.by.name, 'Miles');
  assert.equal((await s.review.projectOf(scope))?.shared?.commit, null);
});

test('no share path opens the store, reads the studio folder or reaches the host: a home with no studio list', async () => {
  const s = await aShare();
  const mac = await s.aMac(s.max);
  const shared = await mac.send();
  assert.equal(await s.live(), shared.build);
  // One call before the build (may this Mac share here), then the share's start and finish.
  assert.deepEqual(
    mac.door.seen.map((c) => c.op),
    ['builds.finish', 'builds.start', 'builds.finish'],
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
  const a = await s.review.startShare(scope, s.max, files);
  const b = await s.review.startShare(scope, s.miles, files);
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
  const started = await s.review.startShare(scope, s.max, files);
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
  const next = await s.review.startShare(scope, s.miles, files);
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
  const mine = await s.review.startShare(scope, s.max, files);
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
  await assert.rejects(s.review.startShare(scope, rae, files), /You cannot do that/);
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
      { positionals: [], flags: { skip: [] } },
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
  await assert.rejects(share({ positionals: [], flags: { skip: [] } }, down), stops('studio_down'));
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
