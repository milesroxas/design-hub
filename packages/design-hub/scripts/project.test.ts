// A project linked into a studio, on a fake host, DNS and file store:
// `project link`, `share`, and `people`, `comments` and the pre-flight's gate
// step acting in the linked project's scope.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Files } from '../core/files.ts';
import type { Person, Scope } from '../core/review/model.ts';
import { REUSE_SECONDS, type Review } from '../core/review/service.ts';
import { keyOf } from '../core/review/store.ts';
import { localStudio } from '../server/local.ts';
import { fakeMailer } from '../server/mailers/fake.ts';
import { run as client, spec as clientSpec } from './client.ts';
import { run as comments } from './comments.ts';
import type { Args } from './lib/cli.ts';
import { fakeBlob, fakeDeps, fakeMac } from './lib/fake-host.ts';
import { LINK_FILE, readLink, writeLink } from './lib/linked.ts';
import { readStudio } from './lib/studios.ts';
import { run as people, spec as peopleSpec } from './people.ts';
import { studioGate } from './preflight.ts';
import { run as project, rename as renameProject } from './project.ts';
import { type ShareDeps, run as share } from './share.ts';
import { run as studio, spec as studioSpec } from './studio.ts';

/** startShare as a Mac sends it: with the build live now, which builds.ready answered. */
const startAt = async (
  r: { startShare: Review['startShare']; readyShare: Review['readyShare'] },
  scope: Scope,
  who: Person,
  files: unknown,
) => r.startShare(scope, who, files, (await r.readyShare(scope, who).catch(() => null))?.build ?? null);

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const none = (spec: { flags: object }) =>
  Object.fromEntries(Object.keys(spec.flags).map((k) => [k, undefined]));
const sharp = { title: 'List', path: 'sample-list/', guide: 'guide/sample/' };

/**
 * Studio north on the fakes with clients acme and bravo, and an empty project
 * folder. The project's build writes two files and two dotfiles, and records
 * the base it was given.
 */
async function aProject() {
  const f = fakeDeps(tmp('home'));
  const dir = join(tmp('parent'), 'north');
  await studio(
    {
      positionals: ['create'],
      flags: {
        ...none(studioSpec),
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
  for (const [slug, name] of [
    ['acme', 'Acme'],
    ['bravo', 'Bravo'],
  ])
    await client(
      {
        positionals: ['add', slug],
        flags: { ...none(clientSpec), studio: 'north', name, person: 'Rae Example' } as Args<
          typeof clientSpec
        >['flags'],
      },
      f.deps,
    );
  f.fake.calls.length = 0;
  const root = tmp('project');
  const bases: string[] = [];
  // The owner's Mac joined the studio: project link, people, comments and share go through its Mac door.
  // The site's file store is the studio's, with permits; the Mac uploads with them.
  const blob = fakeBlob(f.files, () => f.clock.at);
  const door = fakeMac(f.review, blob.site);
  const id = String(readStudio(dir).id);
  const owner = await f.review.person({ client: 'acme' }, String(readStudio(dir).owner));
  assert.ok(owner);
  await door.join(f.deps.home, id, owner, STUDIO_HOST);
  const deps: ShareDeps = {
    ...f.deps,
    root,
    mac: door.mac,
    async build(base, out) {
      bases.push(base);
      mkdirSync(join(out, 'assets'), { recursive: true });
      mkdirSync(join(out, '.vite'), { recursive: true });
      writeFileSync(join(out, 'index.html'), `<p>${base}</p>`);
      writeFileSync(join(out, 'assets', 'app.js'), 'console.log(1)');
      writeFileSync(join(out, '.DS_Store'), 'x');
      writeFileSync(join(out, '.vite', 'manifest.json'), '{}');
    },
    buildDeck: async () => false,
    preflight: async () => ({ ok: true, steps: [] }),
    opens: () => [sharp],
    upload: blob.upload,
  };
  const link = (given: Record<string, string> = {}) =>
    project(
      {
        positionals: ['link'],
        flags: {
          studio: 'north',
          client: 'acme',
          project: 'rebrand',
          name: 'Rebrand',
          repo: undefined,
          request: undefined,
          track: [],
          into: undefined,
          ...given,
        },
      },
      deps,
    );
  // Any share's answer, the pre-flight's refusal included, read by field.
  const shareNow = async (): Promise<Record<string, unknown>> =>
    share({ positionals: [], flags: { skip: [], replace: undefined } }, deps);
  /** client add of another client, as a person runs it, through the same fakes. */
  const addClient = (slug: string, name: string) =>
    client(
      {
        positionals: ['add', slug],
        flags: { ...none(clientSpec), studio: 'north', name, person: 'Rae Example' } as Args<
          typeof clientSpec
        >['flags'],
      },
      deps,
    );
  const archiveClient = (slug: string) =>
    client(
      {
        positionals: ['archive', slug],
        flags: { ...none(clientSpec), studio: 'north' } as Args<typeof clientSpec>['flags'],
      },
      deps,
    );
  return {
    ...f,
    dir,
    root,
    deps,
    bases,
    link,
    share: shareNow,
    addClient,
    archiveClient,
    id,
    door,
    blob,
    owner,
  };
}

/** The address the owner's Mac joined the fake studio at: its own host. */
const STUDIO_HOST = 'studio.example.com';
/** What the Mac door says to any change to a Studio person (M15). */
const STUDIO_PEOPLE = /^Error: A Mac cannot add or change the studio’s own people\./;

const scope = { client: 'acme', project: 'rebrand' };
const builds = async (files: Files) => [
  ...new Set((await files.list('c/acme/rebrand/')).map((p) => p.split('/')[3])),
];
const code = (want: string) => (e: Error & { detail?: Record<string, unknown> }) => {
  assert.equal(e.detail?.code, want, e.message);
  return true;
};

test('project link makes the project under its client and writes a committed link with no secret', async () => {
  const p = await aProject();
  spawnSync('git', ['init', '-q', p.root]);
  writeFileSync(join(p.root, '.gitignore'), '.design-hub/*\n!.design-hub/checks.json');
  const linked = await p.link();
  assert.equal(linked.record, 'created');
  assert.equal(linked.address, 'https://acme.example.com/rebrand/');
  assert.deepEqual(linked.project, { slug: 'rebrand', name: 'Rebrand', repo: null });
  assert.deepEqual(readLink(p.root), { studio: 'north', id: p.id, client: 'acme', project: 'rebrand' });
  const text = readFileSync(join(p.root, LINK_FILE), 'utf8');
  for (const secret of ['kv-token', 'vercel_blob', 'GATE_SECRET', 'KV_REST'])
    assert.ok(!text.includes(secret));
  const record = await p.review.projectOf(scope);
  assert.equal(record?.build, null);
  assert.equal(record?.name, 'Rebrand');
  // git ignored the link, so the project's .gitignore now names it, and git no longer ignores it.
  assert.equal(linked.gitignore, 'added');
  assert.equal(spawnSync('git', ['-C', p.root, 'check-ignore', '-q', LINK_FILE]).status, 1);
  // Again, from this machine or another that lists the studio, it keeps both.
  const again = await p.link({ name: 'Another name' });
  assert.equal(again.record, 'kept');
  assert.equal(again.gitignore, 'kept');
  assert.equal((await p.review.projectOf(scope))?.name, 'Rebrand');
  // No deployment, domain or DNS change: a project has none of its own.
  assert.deepEqual(p.fake.calls, []);
});

test('project rename changes the name in the studio and nothing else, and sends nothing for a name that cannot be one', async () => {
  const p = await aProject();
  await p.link();
  const before = readFileSync(join(p.root, LINK_FILE), 'utf8');
  const rename = (given: Record<string, string | undefined> = {}) =>
    renameProject(
      {
        studio: 'north',
        client: 'acme',
        project: 'rebrand',
        name: 'Rebrand design',
        repo: undefined,
        request: undefined,
        track: [],
        into: undefined,
        ...given,
      } as never,
      p.deps,
    );
  const done = await rename();
  assert.deepEqual(
    { project: done.project, record: done.record, was: done.was, address: done.address },
    {
      project: { slug: 'rebrand', name: 'Rebrand design' },
      record: 'renamed',
      was: 'Rebrand',
      address: 'https://acme.example.com/rebrand/',
    },
  );
  assert.equal((await p.review.projectOf(scope))?.name, 'Rebrand design');
  assert.equal(readFileSync(join(p.root, LINK_FILE), 'utf8'), before);
  assert.equal((await rename()).record, 'kept');
  for (const bad of [{ name: undefined }, { name: ' ' }, { name: 'x'.repeat(81) }, { project: undefined }])
    await assert.rejects(rename(bad), code('bad_name'));
  await assert.rejects(rename({ project: 'atlas' }), code('project_unknown'));
  assert.equal((await p.review.projectOf(scope))?.name, 'Rebrand design');
});

test('project link refuses a reserved name, an unknown client and a link elsewhere, and changes nothing', async () => {
  const p = await aProject();
  for (const name of ['invite', 'api', 'assets', 'guide', 'Rebrand'])
    await assert.rejects(p.link({ project: name }), /cannot be a project/);
  await assert.rejects(p.link({ client: 'site' }), /cannot be a client/);
  await assert.rejects(p.link({ client: 'delta' }), code('client_unknown'));
  await assert.rejects(p.link({ studio: 'south' }), /No studio south on this machine/);
  assert.equal(existsSync(join(p.root, LINK_FILE)), false);
  assert.equal(await p.review.projectOf({ client: 'delta', project: 'rebrand' }), null);
  await p.link();
  await assert.rejects(p.link({ client: 'bravo' }), code('linked_elsewhere'));
  await assert.rejects(p.link({ project: 'refresh' }), code('linked_elsewhere'));
  assert.equal(await p.review.projectOf({ client: 'bravo', project: 'rebrand' }), null);
  assert.equal(readLink(p.root)?.client, 'acme');
});

test('share needs a link and a Mac that joined the studio, and the studio refuses a client or project it lacks before any upload', async () => {
  const p = await aProject();
  await assert.rejects(p.share(), code('not_linked'));
  const link = { studio: 'north', id: p.id, client: 'acme', project: 'rebrand' };
  // Another studio's id: this Mac never joined it, so nothing is built or sent.
  writeLink(p.root, { ...link, id: 'f'.repeat(32) });
  const sent = p.door.seen.length;
  await assert.rejects(p.share(), code('not_joined'));
  assert.deepEqual(p.bases, []);
  assert.equal(p.door.seen.length, sent);
  // Written by hand: a project the studio does not have, a client it does not have. The site says so at the start.
  writeLink(p.root, link);
  await assert.rejects(p.share(), code('project_unknown'));
  writeLink(p.root, { ...link, client: 'delta' });
  await assert.rejects(p.share(), code('client_unknown'));
  assert.deepEqual(await p.files.list('c/'), []);
  assert.deepEqual(p.blob.asked.size, 0);
  assert.equal(
    await p.kv.hget(keyOf('studio', 'usage'), new Date(p.clock.at).toISOString().slice(0, 10)),
    null,
  );
});

test('a project linked by the studio’s address shares from the owner’s Mac: the studio is found by the link’s id, its slug a label only', async () => {
  const p = await aProject();
  // The apex's first label (example) is not the studio's slug (north).
  await p.link({ studio: STUDIO_HOST });
  assert.equal(readLink(p.root)?.studio, 'north');
  assert.match(String((await p.share()).build), /^[a-f0-9]{32}$/);
  // A link whose slug names no folder here, written elsewhere: the id still finds the studio.
  writeLink(p.root, { studio: 'example', id: p.id, client: 'acme', project: 'rebrand' });
  assert.match(String((await p.share()).build), /^[a-f0-9]{32}$/);
  assert.deepEqual(p.bases, ['/rebrand/', '/rebrand/']);
  // Every share call went to the address this Mac joined, as the owner.
  assert.ok(p.door.seen.filter((c) => c.op.startsWith('builds.')).every((c) => c.host === STUDIO_HOST));
});

test('share uploads the build at /<project>/ without dotfiles, then points the project at it, and prints the client’s address', async () => {
  const p = await aProject();
  await p.link();
  const shared = await p.share();
  assert.deepEqual(p.bases, ['/rebrand/']);
  assert.match(String(shared.build), /^[a-f0-9]{32}$/);
  assert.deepEqual(await p.files.list('c/'), [
    `c/acme/rebrand/${shared.build}/assets/app.js`,
    `c/acme/rebrand/${shared.build}/index.html`,
  ]);
  // Each file was stored with the type the site gave it from its path.
  assert.equal(
    (await p.files.get(`c/acme/rebrand/${shared.build}/index.html`))?.type,
    'text/html; charset=utf-8',
  );
  assert.equal(shared.files, 2);
  assert.equal((await p.review.projectOf(scope))?.build, shared.build);
  assert.equal(shared.address, 'https://acme.example.com/rebrand/');
  assert.deepEqual(shared.open, [
    {
      title: 'List',
      url: 'https://acme.example.com/rebrand/sample-list/',
      guide: 'https://acme.example.com/rebrand/guide/sample/',
    },
  ]);
  // Who shared it: the owner, as their Mac joined, never the CLI.
  assert.deepEqual((shared.shared as Record<string, unknown>).by, p.owner.name);
  assert.doesNotMatch(JSON.stringify(shared), /vercel\.app|vercel_blob|kv-token/);
  // Nothing was deployed: the studio site serves the build from the store.
  assert.deepEqual(p.fake.calls, []);
});

test('share gives each build a new random id and keeps the live one and the two before it', async () => {
  const p = await aProject();
  await p.link();
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const shared = await p.share();
    ids.push(String(shared.build));
    assert.deepEqual(shared.removed, ids.slice(0, Math.max(0, ids.length - 3)).slice(-1));
  }
  assert.equal(new Set(ids).size, 5);
  assert.deepEqual((await builds(p.files)).sort(), ids.slice(-3).sort());
  assert.equal((await p.review.projectOf(scope))?.build, ids[4]);
  // The store forgets each build it removed, so its list stays as short as the builds kept.
  const { builds: started } = await p.review.buildsOf(scope, localStudio('cli', 'CLI'));
  assert.deepEqual(
    started.map((b) => b.build),
    ids.slice(-3),
  );
});

/** A share started by the service as `who`, its files listed, as builds.start answers it. */
const startAs = (p: Awaited<ReturnType<typeof aProject>>, who: Person) =>
  startAt(
    p.review,
    scope,
    who,
    WHOLE.map((path) => ({ path, size: path.length })),
  );

test('pruning keeps a build started after the live one, which then goes live with all its files', async () => {
  const p = await aProject();
  await p.link();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push(String((await p.share()).build));
  const real = p.files;
  const body = (f: string) => new TextEncoder().encode(f);
  let later = '';
  p.blob.site.files = {
    ...real,
    async list(prefix) {
      // As this share's prune begins, another share has started its build and put its first file.
      if (prefix === 'c/acme/rebrand/' && !later) {
        later = (await startAs(p, p.owner)).build;
        await real.put(`c/acme/rebrand/${later}/${WHOLE[0]}`, body(WHOLE[0]), 'text/plain');
      }
      return real.list(prefix);
    },
  };
  const shared = await p.share();
  assert.ok(later);
  assert.deepEqual(shared.removed, [ids[0]]);
  assert.deepEqual(await real.list(`c/acme/rebrand/${later}/`), [`c/acme/rebrand/${later}/${WHOLE[0]}`]);
  // That share started from the build this one put live, so it finishes: live, with all its files.
  p.blob.site.files = real;
  await real.put(`c/acme/rebrand/${later}/${WHOLE[1]}`, body(WHOLE[1]), 'text/plain');
  const files = WHOLE.map((path) => ({ path, size: path.length }));
  const done = await p.review.finishShare(
    scope,
    p.owner,
    { build: later, expected: shared.build, commit: null, files },
    real,
  );
  assert.equal(done.build, later);
  assert.equal((await p.review.projectOf(scope))?.build, later);
  assert.deepEqual((await filesOf(real))[later], WHOLE);
});

test('a failed upload leaves the pointer on the build before it, and the next share removes what it uploaded', async () => {
  const p = await aProject();
  await p.link();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push(String((await p.share()).build));
  const upload = p.deps.upload;
  let puts = 0;
  p.deps.upload = async (permit, body) => {
    if (++puts === 2) throw new Error('network went away');
    return upload(permit, body);
  };
  await assert.rejects(p.share(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.match(e.message, /The upload failed: network went away/);
    assert.equal(e.detail?.stage, 'upload');
    assert.equal(e.detail?.pointer, 'unchanged');
    assert.match(String(e.detail?.fix), /Nothing changed for anyone who opens the project\. Run share again/);
    return true;
  });
  assert.equal((await p.review.projectOf(scope))?.build, ids[2]);
  const partial = Object.keys(await filesOf(p.files)).find((b) => !ids.includes(b)) as string;
  assert.equal((await filesOf(p.files))[partial].length, 1);
  p.deps.upload = upload;
  const next = await p.share();
  assert.deepEqual((next.removed as string[]).sort(), [ids[0], partial].sort());
  const by = await filesOf(p.files);
  assert.deepEqual(Object.keys(by).sort(), [ids[1], ids[2], String(next.build)].sort());
  for (const build of Object.keys(by)) assert.deepEqual(by[build], WHOLE, build);
});

/** Each build's files in the store, by build id. */
const filesOf = async (files: Files) => {
  const by: Record<string, string[]> = {};
  for (const path of await files.list('c/acme/rebrand/')) {
    const [, , , build, ...rest] = path.split('/');
    by[build] = [...(by[build] ?? []), rest.join('/')];
  }
  return by;
};
const WHOLE = ['assets/app.js', 'index.html'];

test('M17: a share overlapped by three newer ones never moves the pointer, stops naming who shared, and its files go', async () => {
  const p = await aProject();
  await p.link();
  const upload = p.deps.upload;
  const newer: string[] = [];
  let overlapped = false;
  p.deps.upload = async (permit, body) => {
    await upload(permit, body);
    if (overlapped) return;
    overlapped = true;
    // While this share uploads, three others start and finish.
    for (let i = 0; i < 3; i++) newer.push(String((await p.share()).build));
  };
  await assert.rejects(p.share(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.equal(e.message, `${p.owner.name} shared while you were sharing.`);
    assert.equal(e.detail?.code, 'shared_meanwhile');
    assert.deepEqual(e.detail?.problems, ['files: removed']);
    return true;
  });
  assert.equal((await p.review.projectOf(scope))?.build, newer[2]);
  const by = await filesOf(p.files);
  assert.deepEqual(Object.keys(by).sort(), [...newer].sort());
  for (const build of newer) assert.deepEqual(by[build], WHOLE, build);
});

test('builds.finish with a missing file: the pointer never moves to a build the store does not hold whole, and its files go', async () => {
  const p = await aProject();
  await p.link();
  const first = await p.share();
  const upload = p.deps.upload;
  // The upload answers every file, and the store keeps all but index.html.
  p.deps.upload = async (permit, body) => {
    if (permit.file !== 'index.html') await upload(permit, body);
  };
  await assert.rejects(p.share(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.equal(
      e.message,
      'Some files of this share are missing from the file store or have the wrong size, so nothing went live.',
    );
    assert.deepEqual(e.detail?.problems, ['index.html: not uploaded', 'files: removed']);
    return true;
  });
  assert.equal((await p.review.projectOf(scope))?.build, first.build);
  assert.deepEqual(Object.keys(await filesOf(p.files)), [first.build]);
});

test('a share that began before its client was archived never points the client added again at its upload', async () => {
  const p = await aProject();
  await p.link();
  const upload = p.deps.upload;
  let once = false;
  p.deps.upload = async (permit, body) => {
    if (!once) {
      once = true;
      // Between the share's start and its first file: acme archived, added again and the project linked again.
      await p.archiveClient('acme');
      p.clock.at += REUSE_SECONDS * 1000;
      await p.addClient('acme', 'Acme');
      await p.link();
    }
    return upload(permit, body);
  };
  // Refused: the build was started for the project before the archive, never for the one linked since.
  await assert.rejects(p.share(), /^Error: No such build\./);
  assert.equal((await p.review.projectOf(scope))?.build, null);
  // What its permits still put there goes with the next share that goes live.
  p.deps.upload = upload;
  const next = await p.share();
  assert.deepEqual(Object.keys(await filesOf(p.files)), [next.build]);
});

test('client add clears the client’s files, and only its own', async () => {
  const p = await aProject();
  const put = (path: string) => p.files.put(path, new TextEncoder().encode('old'), 'text/plain');
  // Left by an archive that raced a share: files of carol with no client, and carol-two's own.
  await put(`c/carol/rebrand/${'a'.repeat(16)}/index.html`);
  await put(`c/carol-two/rebrand/${'b'.repeat(16)}/index.html`);
  await p.addClient('carol', 'Carol');
  assert.deepEqual(await p.files.list('c/carol/'), []);
  assert.deepEqual(await p.files.list('c/carol-two/'), [`c/carol-two/rebrand/${'b'.repeat(16)}/index.html`]);
});

test('a symlink in the build is skipped and never followed out of the folder', async () => {
  const p = await aProject();
  await p.link();
  const outside = tmp('outside');
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  const build = p.deps.build;
  p.deps.build = async (base, out) => {
    await build(base, out);
    symlinkSync(join(outside, 'secret.txt'), join(out, 'secret.txt'));
    symlinkSync(outside, join(out, 'linked'));
  };
  const shared = await p.share();
  assert.deepEqual(
    await p.files.list('c/'),
    WHOLE.map((f) => `c/acme/rebrand/${shared.build}/${f}`),
  );
  assert.equal(shared.files, 2);
});

test('pruning rebrand leaves rebrand-two alone', async () => {
  const p = await aProject();
  await p.link();
  const other = `c/acme/rebrand-two/${'b'.repeat(16)}/index.html`;
  await p.files.put(other, new TextEncoder().encode('two'), 'text/plain');
  for (let i = 0; i < 5; i++) await p.share();
  assert.deepEqual(await p.files.list('c/acme/rebrand-two/'), [other]);
  assert.equal(Object.keys(await filesOf(p.files)).length, 3);
});

test('a client archived while its share builds or uploads gets none of it', async () => {
  const p = await aProject();
  await p.link();
  const cli = localStudio('cli', 'CLI');
  const build = p.deps.build;
  // Archived while the build runs: the studio starts no share, so nothing goes up.
  p.deps.build = async (base, out) => {
    await build(base, out);
    await p.review.archiveClient({ client: 'acme' }, cli);
  };
  await assert.rejects(p.share(), code('client_unknown'));
  assert.deepEqual(await p.files.list('c/'), []);
  assert.equal(p.blob.asked.size, 0);
  // Archived after its first file: the finish is refused, and the pointer never moves.
  const q = await aProject();
  await q.link();
  const upload = q.deps.upload;
  let once = false;
  q.deps.upload = async (permit, body) => {
    await upload(permit, body);
    if (once) return;
    once = true;
    await q.review.archiveClient({ client: 'acme' }, cli);
  };
  await assert.rejects(q.share(), code('client_unknown'));
  assert.equal(await q.review.projectOf(scope), null);
});

test('a failed pre-flight uploads nothing', async () => {
  const p = await aProject();
  await p.link();
  p.deps.preflight = async () => ({ ok: false, steps: [{ ok: true }, { ok: false }] });
  const stopped = await p.share();
  assert.equal(stopped.ok, false);
  assert.equal(stopped.stage, 'preflight');
  assert.deepEqual(p.bases, []);
  assert.deepEqual(await p.files.list('c/'), []);
});

const peopleFlags = (given: Record<string, unknown> = {}) =>
  ({
    name: 'Bo Example',
    team: 'Acme',
    kind: 'client',
    access: undefined,
    studio: undefined,
    local: false,
    ...given,
  }) as Parameters<typeof people>[0]['flags'];

test('people in a linked project are its client’s, and each link is on the client’s host and signs in once', async () => {
  const p = await aProject();
  await p.link();
  const added = await people({ positionals: ['add'], flags: peopleFlags() }, p.deps);
  assert.equal(added.store, 'studio');
  assert.deepEqual(added.studio, { address: STUDIO_HOST, client: 'acme', project: 'rebrand' });
  // Added by the owner, through the door: their name on the record, never the CLI's.
  assert.deepEqual((added.person as Person).addedBy, {
    id: p.owner.id,
    name: p.owner.name,
    team: p.owner.team,
  });
  const link = String(added.link);
  assert.match(link, /^https:\/\/acme\.example\.com\/invite\/[\w-]{43}$/);
  const token = link.split('/invite/')[1];
  // Not on another client's host; on its own, once.
  assert.equal(await p.review.useLink({ client: 'bravo' }, token), null);
  assert.equal((await p.review.useLink({ client: 'acme' }, token))?.name, 'Bo Example');
  assert.equal(await p.review.useLink({ client: 'acme' }, token), null);
  const { id } = added.person as { id: string };
  const listed = await people({ positionals: ['list'], flags: peopleFlags() }, p.deps);
  assert.ok(
    (listed.people as { id: string; client: string }[]).some((x) => x.id === id && x.client === 'acme'),
  );
  // bravo's people are not acme's.
  const bravo = await p.review.listPeople({ client: 'bravo' }, localStudio('cli', 'CLI'));
  assert.ok(!bravo.some((x) => x.id === id));
  const again = await people({ positionals: ['link', id], flags: peopleFlags() }, p.deps);
  assert.match(String(again.link), /^https:\/\/acme\.example\.com\/invite\//);
  // A link is never printed under another address: no flag names one (--studio names a studio, whose host is its own).
  assert.deepEqual(Object.keys(peopleSpec.flags).sort(), [
    'access',
    'clear',
    'copy',
    'email',
    'github',
    'kind',
    'local',
    'name',
    'no-mail',
    'studio',
    'team',
  ]);
});

test('people add mails a person with an address their link and their own client’s address, unless --no-mail or the studio has no mailer', async () => {
  const p = await aProject();
  await p.link();
  const add = (given: Record<string, unknown>) =>
    people({ positionals: ['add'], flags: peopleFlags(given) }, p.deps);
  // The studio site sends no mail: added as today, mailed off.
  const plain = await add({ email: 'bo@acme.example' });
  assert.equal(plain.mailed, 'off');
  // In a linked project the site mails, as the studio hub does; with --studio the studio folder's .env does.
  const mailer = fakeMailer('North Studio');
  p.door.door.mailer = mailer;
  p.deps.mailer = () => mailer;
  const rae = await add({ name: 'Rae Example', email: 'rae@acme.example' });
  assert.equal(rae.mailed, 'sent');
  assert.equal(mailer.sent.length, 1);
  const [mail] = mailer.sent;
  assert.equal(mail.to, 'rae@acme.example');
  assert.ok(mail.text.includes(String(rae.link)));
  assert.deepEqual([...new Set(mail.text.match(/https:\/\/[^/\s]+/g))], ['https://acme.example.com']);
  // --no-mail, or no address: nothing sent.
  assert.equal(
    (await add({ name: 'Kim Example', email: 'kim@acme.example', 'no-mail': true })).mailed,
    'off',
  );
  assert.equal((await add({ name: 'Oz Example' })).mailed, 'off');
  assert.equal(mailer.sent.length, 1);
  // A refused send still prints the link, and is recorded for Studio.
  mailer.answer = 'refused';
  const kim = await add({ name: 'Jo Example', email: 'jo@acme.example' });
  assert.deepEqual([kim.mailed, typeof kim.link], ['refused', 'string']);
  assert.notEqual((await p.review.mailRecord()).failedAt, null);
  // The studio's own people: the invite names studio.<apex>.
  mailer.answer = 'sent';
  const sam = await people(
    {
      positionals: ['add'],
      flags: peopleFlags({
        kind: undefined,
        team: undefined,
        studio: 'north',
        name: 'Sam Example',
        email: 's@north.example',
      }),
    },
    p.deps,
  );
  assert.equal(sam.mailed, 'sent');
  assert.deepEqual(
    [...new Set(mailer.sent.at(-1)?.text.match(/https:\/\/[^/\s]+/g))],
    ['https://studio.example.com'],
  );
  // A Studio person is never added from a project, so never mailed from one.
  await assert.rejects(add({ kind: 'studio', name: 'Al Example', email: 'al@north.example' }), STUDIO_PEOPLE);
  assert.equal(mailer.sent.length, 3);
});

test('people refuse to act when the link and the studio disagree', async () => {
  const p = await aProject();
  writeLink(p.root, { studio: 'north', id: p.id, client: 'acme', project: 'rebrand' });
  await assert.rejects(
    people({ positionals: ['list'], flags: peopleFlags() }, p.deps),
    code('project_unknown'),
  );
  await p.link();
  await p.review.archiveClient({ client: 'acme' }, localStudio('cli', 'CLI'));
  await assert.rejects(
    people({ positionals: ['add'], flags: peopleFlags() }, p.deps),
    code('client_unknown'),
  );
  assert.deepEqual(await p.kv.hgetall(keyOf({ client: 'acme' }, 'people')), {});
});

test('a client still waiting for its host’s proof gets no project, build or sign-in link, until client add finishes it', async () => {
  const p = await aProject();
  const cli = localStudio('cli', 'CLI');
  const addCarol = () =>
    client(
      {
        positionals: ['add', 'carol'],
        flags: { ...none(clientSpec), studio: 'north', name: 'Carol', person: 'Rae Example' } as Args<
          typeof clientSpec
        >['flags'],
      },
      p.deps,
    );
  // Another server answers carol's host, so client add stops before any link.
  p.fake.up = new Set();
  await assert.rejects(addCarol(), /does not answer from the studio site yet; no sign-in link was made/);
  assert.equal((await p.review.clientRecord({ client: 'carol' }, cli)).provenAt, null);
  const links = async () => ({
    carol: Object.keys(await p.kv.hgetall(keyOf({ client: 'carol' }, 'links'))).length,
    studio: Object.keys(await p.kv.hgetall(keyOf('studio', 'links'))).length,
  });
  const before = await links();
  assert.equal(before.carol, 0);
  // Through the Mac door a client still being added is no client to work in.
  const waiting = code('client_unknown');
  await assert.rejects(p.link({ client: 'carol' }), waiting);
  assert.equal(await p.review.projectOf({ client: 'carol', project: 'rebrand' }), null);
  assert.equal(existsSync(join(p.root, LINK_FILE)), false);
  // A link written by hand changes nothing either: every linked command is refused before it acts.
  writeLink(p.root, { studio: 'north', id: p.id, client: 'carol', project: 'rebrand' });
  const owner = String(readStudio(p.dir).owner);
  await assert.rejects(people({ positionals: ['add'], flags: peopleFlags() }, p.deps), waiting);
  await assert.rejects(people({ positionals: ['link', owner], flags: peopleFlags() }, p.deps), waiting);
  await assert.rejects(people({ positionals: ['sign-out', owner], flags: peopleFlags() }, p.deps), waiting);
  await assert.rejects(people({ positionals: ['list'], flags: peopleFlags() }, p.deps), waiting);
  await assert.rejects(
    comments({ positionals: ['summary'], flags: { all: false, local: false } }, p.deps),
    waiting,
  );
  // share too, at its start through the door: no build is started and nothing goes up.
  await assert.rejects(p.share(), waiting);
  assert.equal(p.blob.asked.size, 0);
  assert.deepEqual(await links(), before);
  assert.deepEqual(await p.files.list('c/carol/'), []);
  // Once the host answers, the same client add finishes it, and the same commands work.
  rmSync(join(p.root, LINK_FILE));
  p.fake.up = 'all';
  await addCarol();
  assert.equal((await p.link({ client: 'carol' })).record, 'created');
  const added = await people({ positionals: ['add'], flags: peopleFlags() }, p.deps);
  assert.match(String(added.link), /^https:\/\/carol\.example\.com\/invite\//);
  // The owner is Studio: a new link for them comes from the studio folder (--studio), never a project's door.
  await assert.rejects(people({ positionals: ['link', owner], flags: peopleFlags() }, p.deps), STUDIO_PEOPLE);
  assert.equal((await p.share()).address, 'https://carol.example.com/rebrand/');
  assert.equal((await studioGate(p.deps))?.ok, true);
});

test('a client whose add stopped before its proof began is still being added, and client add with the same flags finishes it', async () => {
  const p = await aProject();
  // The run stopped right after the client's record went in: no proof was ever started.
  await p.review.addClient(localStudio('cli', 'CLI'), {
    slug: 'carol',
    host: 'carol.example.com',
    name: 'Carol',
  });
  await assert.rejects(p.link({ client: 'carol' }), code('client_unknown'));
  assert.equal(existsSync(join(p.root, LINK_FILE)), false);
  writeLink(p.root, { studio: 'north', id: p.id, client: 'carol', project: 'rebrand' });
  await assert.rejects(
    people({ positionals: ['add'], flags: peopleFlags() }, p.deps),
    code('client_unknown'),
  );
  rmSync(join(p.root, LINK_FILE));
  const added = (await p.addClient('carol', 'Carol')) as Record<string, any>;
  assert.match(added.links.client, /^https:\/\/carol\.example\.com\/invite\//);
  assert.equal((await p.link({ client: 'carol' })).record, 'created');
  // Finished, it is a client that exists.
  await assert.rejects(p.addClient('carol', 'Carol'), /Client carol exists/);
});

test('people in a linked project never add or change a Studio person, the owner’s Mac included (M15)', async () => {
  const p = await aProject();
  await p.link();
  const sam = { kind: 'studio', name: 'Sam Example', team: 'North' };
  await assert.rejects(people({ positionals: ['add'], flags: peopleFlags(sam) }, p.deps), STUDIO_PEOPLE);
  const owner = p.owner.id;
  for (const [action, flags] of [
    ['link', {}],
    ['sign-out', {}],
    ['revoke', {}],
    ['access', { access: '6m' }],
    ['email', { email: 'ed@north.example' }],
  ] as const)
    await assert.rejects(
      people({ positionals: [action, owner], flags: peopleFlags(flags) }, p.deps),
      STUDIO_PEOPLE,
      action,
    );
  assert.equal((await p.review.listPeople('studio', p.owner)).length, 1);
  // A Client person is theirs to add, and their link stays on their client's host.
  const rae = await people({ positionals: ['add'], flags: peopleFlags() }, p.deps);
  assert.equal(rae.notice, undefined);
  assert.match(String(rae.link), /^https:\/\/acme\.example\.com\/invite\//);
});

test('people --studio, from anywhere on this machine, are the studio’s own people, each link on the studio’s host', async () => {
  const p = await aProject();
  // No project link: --studio names the studio.
  const flags = (given: Record<string, unknown> = {}) =>
    peopleFlags({ kind: undefined, team: undefined, studio: 'north', ...given });
  const owner = String(readStudio(p.dir).owner);
  const own = await people({ positionals: ['link', owner], flags: flags() }, p.deps);
  assert.equal(own.store, 'studio');
  assert.deepEqual(own.studio, { studio: 'north', host: 'studio.example.com' });
  assert.match(String(own.link), /^https:\/\/studio\.example\.com\/invite\/[\w-]{43}$/);
  const token = String(own.link).split('/invite/')[1];
  assert.equal((await p.review.useLink('studio', token))?.id, owner);
  // add makes a Studio person, the studio's team theirs; list is the studio's people alone.
  const added = await people({ positionals: ['add'], flags: flags({ name: 'Sam Example' }) }, p.deps);
  const sam = added.person as { id: string; kind: string; client: string | null; team: string };
  assert.deepEqual([sam.kind, sam.client, sam.team], ['studio', null, 'North Studio']);
  assert.match(String(added.link), /^https:\/\/studio\.example\.com\/invite\//);
  assert.equal(added.notice, undefined);
  const listed = (await people({ positionals: ['list'], flags: flags() }, p.deps)).people as Person[];
  assert.ok(listed.length >= 2 && listed.every((x) => x.kind === 'studio' && x.client === null));
  const signedOut = await people({ positionals: ['sign-out', sam.id], flags: flags() }, p.deps);
  assert.match(String(signedOut.link), /^https:\/\/studio\.example\.com\/invite\//);
  // The studio's default access: what a client with none of its own gives.
  assert.deepEqual(
    (await people({ positionals: ['access'], flags: flags({ access: '6m' }) }, p.deps)).access,
    '6m',
  );
  assert.equal(await p.review.defaultAccess({ client: 'acme' }, localStudio('cli', 'CLI')), '6m');
  // A Client person is a client's: refused here, before any store is asked; a Client's id is no one here.
  await assert.rejects(
    people({ positionals: ['add'], flags: flags({ kind: 'client' }) }, p.deps),
    code('studio_people'),
  );
  const acmeOne = (await p.review.listPeople({ client: 'acme' }, localStudio('cli', 'CLI'))).find(
    (x) => x.client,
  );
  assert.ok(acmeOne);
  await assert.rejects(
    people({ positionals: ['link', acmeOne.id], flags: flags() }, p.deps),
    /No such person/,
  );
  await assert.rejects(
    people({ positionals: ['list'], flags: flags({ local: true }) }, p.deps),
    /two different stores/,
  );
  // Until the studio's host answers, every action that makes a link is refused before it writes
  // anything: no new person, no link, no sign out. The list still reads.
  await p.kv.hdel(keyOf('studio', 'settings'), 'hostProvenAt');
  const stored = async () => ({
    people: Object.keys(await p.kv.hgetall(keyOf('studio', 'people'))).length,
    links: Object.keys(await p.kv.hgetall(keyOf('studio', 'links'))).length,
    epochs: JSON.stringify(await p.kv.hgetall(keyOf('studio', 'epochs'))),
  });
  const before = await stored();
  for (const [action, ...rest] of [
    ['add'],
    ['add'],
    ['link', owner],
    ['sign-out', owner],
    ['sign-out', sam.id],
  ])
    await assert.rejects(
      people({ positionals: [action, ...rest], flags: flags({ name: 'Pat Example' }) }, p.deps),
      code('studio_host_waiting'),
      action,
    );
  assert.deepEqual(await stored(), before);
  assert.equal((await p.review.sessionPerson('studio', owner, 0))?.id, owner);
  assert.ok((await people({ positionals: ['list'], flags: flags() }, p.deps)).people);
});

test('people add --studio in a project linked to that studio says the Studio person sees every client, as --kind studio does', async () => {
  const p = await aProject();
  await p.link();
  const added = await people(
    {
      positionals: ['add'],
      flags: peopleFlags({ kind: undefined, team: undefined, studio: 'north', name: 'Sam' }),
    },
    p.deps,
  );
  assert.equal((added.person as Person).client, null);
  assert.match(String(added.notice), /A Studio person sees every client of studio north, not only acme/);
  assert.match(String(added.notice), /signs them in on studio\.example\.com\./);
  // Unlinked, there is no client to compare with, so no notice.
  rmSync(join(p.root, LINK_FILE));
  const away = await people(
    {
      positionals: ['add'],
      flags: peopleFlags({ kind: undefined, team: undefined, studio: 'north', name: 'Al' }),
    },
    p.deps,
  );
  assert.equal(away.notice, undefined);
});

test('project link names the link in .gitignore only where git can then include it, once, and says what to change otherwise', async () => {
  const p = await aProject();
  spawnSync('git', ['init', '-q', p.root]);
  const ignore = join(p.root, '.gitignore');
  const ignored = () => spawnSync('git', ['-C', p.root, 'check-ignore', '-q', LINK_FILE]).status === 0;
  // A rule that ignores the whole folder: git never takes a file back from inside an ignored folder.
  writeFileSync(ignore, 'node_modules/\n.design-hub/\n');
  for (let i = 0; i < 2; i++) {
    const linked = await p.link();
    assert.equal(linked.gitignore, 'ignored');
    assert.match(
      String(linked.fix),
      /^\.gitignore line 2 \(\.design-hub\/\) ignores \.design-hub\/studio\.json/,
    );
    assert.match(String(linked.fix), /ignores the whole folder: make it \.design-hub\/\*/);
    assert.equal(readFileSync(ignore, 'utf8'), 'node_modules/\n.design-hub/\n');
  }
  // A later line of the same file, or a .gitignore nearer the link: the rule git reports, by name.
  const blamed = async (rule: RegExp) => {
    const linked = await p.link();
    assert.equal(linked.gitignore, 'ignored');
    assert.match(String(linked.fix), rule);
    assert.doesNotMatch(String(linked.fix), /whole folder/);
  };
  writeFileSync(ignore, `!${LINK_FILE}\n${LINK_FILE}\n`);
  await blamed(/^\.gitignore line 2 \(\.design-hub\/studio\.json\) ignores \.design-hub\/studio\.json/);
  assert.equal(readFileSync(ignore, 'utf8'), `!${LINK_FILE}\n${LINK_FILE}\n`);
  writeFileSync(ignore, 'node_modules/\n');
  mkdirSync(join(p.root, '.design-hub'), { recursive: true });
  writeFileSync(join(p.root, '.design-hub', '.gitignore'), 'studio.json\n');
  await blamed(/^\.design-hub\/\.gitignore line 1 \(studio\.json\) ignores \.design-hub\/studio\.json/);
  assert.equal(readFileSync(ignore, 'utf8'), 'node_modules/\n');
  rmSync(join(p.root, '.design-hub', '.gitignore'));
  // Changed as it says, the next run names the link, once.
  writeFileSync(ignore, 'node_modules/\n.design-hub/*');
  assert.equal((await p.link()).gitignore, 'added');
  assert.equal((await p.link()).gitignore, 'kept');
  assert.equal(readFileSync(ignore, 'utf8'), `node_modules/\n.design-hub/*\n!${LINK_FILE}\n`);
  assert.equal(ignored(), false);
  // Ignored only by this clone's own exclude file: the project's .gitignore is made to name it.
  rmSync(ignore);
  writeFileSync(join(p.root, '.git', 'info', 'exclude'), '.design-hub/*\n');
  assert.equal((await p.link()).gitignore, 'added');
  assert.equal(readFileSync(ignore, 'utf8'), `!${LINK_FILE}\n`);
  assert.equal(ignored(), false);
  // Ignored by nothing: no .gitignore is made.
  rmSync(ignore);
  writeFileSync(join(p.root, '.git', 'info', 'exclude'), '');
  assert.equal((await p.link()).gitignore, 'kept');
  assert.equal(existsSync(ignore), false);
});

const anchor = (prototype: string) => ({
  prototype,
  feature: 'sample',
  url: `/rebrand/${prototype}/`,
  dials: {},
  target: 'main',
  offset: null,
  viewport: { width: 1440, height: 900 },
});

test('comments in a linked project are that project’s, and resolve there', async () => {
  const p = await aProject();
  await p.link();
  const cli = localStudio('cli', 'CLI');
  await p.review.addProject({ client: 'acme' }, cli, { slug: 'refresh', name: 'Refresh' });
  const mine = await p.review.add(scope, cli, { body: 'Spacing off', anchor: anchor('sample-list') });
  await p.review.add({ client: 'acme', project: 'refresh' }, cli, {
    body: 'Not this one',
    anchor: anchor('sample-list'),
  });
  const flags = { all: false, local: false };
  const summary = await comments({ positionals: ['summary'], flags }, p.deps);
  assert.equal(summary.store, 'studio');
  assert.deepEqual(summary.prototypes, {
    'sample-list': { open: 1, resolved: 0, internal: 1, client: 0 },
  });
  const resolved = await comments({ positionals: ['resolve', mine.id], flags }, p.deps);
  assert.deepEqual(resolved.comment, { id: mine.id, status: 'resolved' });
  const after = await p.review.allComments({ client: 'acme', project: 'refresh' }, cli);
  assert.equal(after[0].status, 'open');
});

test('the pre-flight’s gate step checks the link and that this Mac joined its studio, and sends nothing', async () => {
  const p = await aProject();
  assert.equal(await studioGate(p.deps), null);
  await p.link();
  const sent = p.door.seen.length;
  const ok = await studioGate(p.deps);
  assert.equal(ok?.ok, true);
  assert.deepEqual(ok?.detail, { studio: 'north', client: 'acme', project: 'rebrand', door: STUDIO_HOST });
  // A Mac that has not joined: the join step, with the address when this machine holds the studio's folder.
  const away = await studioGate({ ...p.deps, home: tmp('member-home') });
  assert.equal(away?.ok, false);
  assert.equal(away?.detail, 'This Mac needs to join your studio once.');
  assert.match(String(away?.fix), /^Run design-hub join --studio /);
  assert.equal(p.door.seen.length, sent);
  writeFileSync(join(p.root, LINK_FILE), '{"studio":"north"}');
  const bad = await studioGate(p.deps);
  assert.equal(bad?.ok, false);
  assert.match(String(bad?.detail), /is not a studio link/);
});
