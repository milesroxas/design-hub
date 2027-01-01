import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEY_HOLDER, STUDIO_SITE } from '../core/review/model.ts';
import { keyOf } from '../core/review/store.ts';
import { readEnv } from '../server/env.ts';
import { localStudio } from '../server/local.ts';
import { FILES_MARK } from '../server/mark.ts';
import { TEMPLATES } from '../server/paths.ts';
import type { Args } from './lib/cli.ts';
import { classify } from './lib/dns.ts';
import { fakeDeps } from './lib/fake-host.ts';
import { openReview, realDeps } from './lib/studio-deps.ts';
import { readStudio } from './lib/studios.ts';
import type { Run } from './lib/vercel.ts';
import { planOf, vercelHost } from './lib/vercel-host.ts';
import { run, spec } from './studio.ts';

type Flags = Args<typeof spec>['flags'];
const flags = (given: Partial<Flags>): Flags =>
  Object.fromEntries([
    ...Object.keys(spec.flags).map((k) => [k, undefined]),
    ['region', 'iad1'],
    ...Object.entries(given),
  ]) as Flags;

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const CREATE = {
  slug: 'north',
  apex: 'example.com',
  name: 'North Studio',
  owner: 'Ed Example',
  team: 'north-team',
  dns: 'vercel',
};

async function created(given: Partial<Flags> = {}) {
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  const out = await run({ positionals: ['create'], flags: flags({ ...CREATE, dir, ...given }) }, f.deps);
  return { ...f, home, dir, out };
}

/** Every value the studio's .env holds, so a test can say none of them was printed. */
const secrets = (dir: string) => Object.values(readEnv(dir)).filter((v) => v.length >= 8);

test('studio create scaffolds the folder, sets it up on its own team, deploys it alone and lists it', async () => {
  const { dir, home, out, fake, review, hosts, kv } = await created();
  // The folder: the template's files, its ignore file named, and studio.json with no secret.
  for (const file of ['proxy.ts', 'api/review.ts', 'api/files.ts', 'vercel.json', '.gitignore', 'build.mjs'])
    assert.ok(existsSync(join(dir, file)), file);
  assert.equal(existsSync(join(dir, '_gitignore')), false);
  const { id, ...config } = readStudio(dir);
  assert.match(String(id), /^[a-f0-9]{32}$/);
  assert.equal(out.mark, 'claimed');
  assert.equal(await kv.hget(keyOf('studio', 'mark'), 'id'), id);
  assert.equal(out.filesMark, 'claimed');
  assert.deepEqual(
    { ...config, owner: null },
    {
      slug: 'north',
      apex: 'example.com',
      name: 'North Studio',
      vercel: { team: 'north-team', project: 'north' },
      dns: { provider: 'vercel', mode: 'wildcard', zone: null },
      owner: null,
      providers: { kv: 'upstash', files: 'vercel-blob', host: 'vercel' },
    },
  );
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
  assert.equal(pkg.dependencies['@milesroxas/design-hub'], version);
  assert.equal(out.package, version);
  // Installed and built here first, so the folder Vercel gets holds a lockfile; then every host
  // call was for this folder, in this order, and the site holds the same secret as .env.
  assert.ok(existsSync(join(dir, 'pnpm-lock.yaml')));
  assert.deepEqual(new Set(hosts), new Set([dir]));
  assert.deepEqual(fake.calls.slice(0, 12), [
    'pnpm install --no-frozen-lockfile',
    'pnpm run build',
    'link true',
    'hasEnv GATE_SECRET',
    'setSecret GATE_SECRET',
    'provisionDatabase',
    'provisionFiles iad1',
    'pullEnv KV_REST_API_URL,KV_REST_API_TOKEN,BLOB_READ_WRITE_TOKEN',
    'prepareStore',
    'addDomain *.example.com',
    'deploy',
    'deployments',
  ]);
  const env = readEnv(dir);
  assert.ok(env.GATE_SECRET.length >= 32);
  assert.equal(fake.env.get('GATE_SECRET'), env.GATE_SECRET);
  assert.equal(env.KV_REST_API_URL, 'https://kv.studio.test');
  assert.equal(env.BLOB_READ_WRITE_TOKEN, 'vercel_blob_rw_xxxxxxxx');
  // The owner is the studio's first Studio person; the deploy left no older deployment.
  const owner = await review.person({ client: 'any' }, String(config.owner));
  assert.equal(owner?.kind, 'studio');
  assert.equal(owner?.team, 'North Studio');
  assert.deepEqual(
    fake.deployments.map((d) => d.id),
    ['dpl_new1'],
  );
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'studios.json'), 'utf8')).studios.north, { dir });
  assert.equal(out.deployment, 'dpl_new1');
  assert.deepEqual((out.removed as string[]).sort(), ['dpl_old1', 'dpl_old2']);
  // The studio's own host is set up last, and the owner's first link is for it alone.
  assert.deepEqual(out.studioHost, { host: 'studio.example.com', state: 'ready' });
  // Asked only once the nameservers and this machine see it, and only then is the proof asked.
  const after = fake.calls.slice(fake.calls.indexOf('deployments'));
  assert.deepEqual(
    after.filter((c) => /^(served|lookup|reaches) /.test(c)),
    ['served studio.example.com', 'lookup studio.example.com', 'reaches studio.example.com'],
  );
  assert.equal(await review.studioHostProven(localStudio('cli', 'CLI')), true);
  assert.equal(await review.siteOfHost('studio.example.com'), 'studio');
  const link = String(out.link);
  assert.match(link, /^https:\/\/studio\.example\.com\/invite\/[\w-]{43}$/);
  const token = link.split('/invite/')[1];
  assert.equal((await review.useLink('studio', token))?.id, config.owner);
  // Nothing printed holds a secret or an address that is not the studio's own.
  const printed = JSON.stringify(out);
  for (const value of secrets(dir)) assert.equal(printed.includes(value), false);
  assert.doesNotMatch(printed.replace(link, ''), /vercel\.app|https:/);
});

test('studio create runs again to finish, keeping what is there; another studio in the folder is refused', async () => {
  const first = await created();
  const owner = readStudio(first.dir).owner;
  const secret = readEnv(first.dir).GATE_SECRET;
  const again = await run(
    { positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir }) },
    first.deps,
  );
  assert.equal(again.folder, 'kept');
  assert.equal(again.list, 'kept');
  assert.equal(again.mark, 'kept');
  assert.deepEqual(again.env, { GATE_SECRET: 'kept', database: 'kept', files: 'kept', pulled: [] });
  assert.equal(readStudio(first.dir).owner, owner);
  assert.equal(readEnv(first.dir).GATE_SECRET, secret);
  // The studio host answered on the first run: no new link, and next says so and names the command for one.
  assert.equal(again.link, undefined);
  assert.deepEqual(again.studioHost, { host: 'studio.example.com', state: 'ready' });
  assert.match(
    String(again.next),
    new RegExp(
      `^studio\\.example\\.com already answers, so no new sign-in link was made\\. For a new one: design-hub people link ${owner} --studio north\\.`,
    ),
  );
  for (const other of [
    { team: 'other-team' },
    { apex: 'example.net' },
    { slug: 'south' },
    { dns: 'manual' },
    { kv: 'postgres' },
  ])
    await assert.rejects(
      run({ positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir, ...other }) }, first.deps),
      /another studio's/,
    );
  // A folder with something else in it, and a slug this machine lists elsewhere.
  const busy = tmp('busy');
  writeFileSync(join(busy, 'notes.md'), 'x');
  await assert.rejects(
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir: busy }) }, first.deps),
    /not empty/,
  );
  await assert.rejects(
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir: join(tmp('p'), 'north') }) }, first.deps),
    /already listed on this machine/,
  );
});

test('studio create run again where .env has no GATE_SECRET and the site has one stops, and changes neither', async () => {
  const first = await created();
  const site = first.fake.env.get('GATE_SECRET');
  const envFile = join(first.dir, '.env');
  const without = readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((line) => !line.startsWith('GATE_SECRET='))
    .join('\n');
  writeFileSync(envFile, without);
  first.fake.calls.length = 0;
  await assert.rejects(
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir }) }, first.deps),
    (e: Error & { detail?: Record<string, string> }) => {
      assert.match(e.message, /site has a GATE_SECRET and this folder's \.env has none; nothing was changed/);
      assert.match(String(e.detail?.fix), /Put the site's GATE_SECRET in the studio's \.env/);
      assert.match(String(e.detail?.fix), /remove GATE_SECRET from the studio project's Production env/);
      return true;
    },
  );
  assert.equal(readEnv(first.dir).GATE_SECRET, undefined);
  assert.equal(first.fake.env.get('GATE_SECRET'), site);
  assert.equal(first.fake.calls.includes('setSecret GATE_SECRET'), false);
  assert.equal(first.fake.calls.includes('deploy'), false);
  // With the site's secret back in the folder, it runs again and keeps it.
  writeFileSync(envFile, `${without}\nGATE_SECRET=${site}\n`);
  const again = await run(
    { positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir }) },
    first.deps,
  );
  assert.equal((again.env as Record<string, string>).GATE_SECRET, 'kept');
  assert.equal(readEnv(first.dir).GATE_SECRET, site);
});

test('studio create --database connects the team’s existing database in place of a new one', async () => {
  const { out, fake } = await created({ database: 'hub-e2e-review' });
  assert.equal((out.env as Record<string, string>).database, 'connected');
  assert.ok(fake.calls.includes('provisionDatabase hub-e2e-review'));
  assert.match(String(spec.flags.database.description), /only ever on the free plan/);
  assert.match(String(spec.flags.database.description), /A database serves one studio only/);
});

test('studio create --kv postgres records it, connects a Postgres database, makes its table before the mark, and prints no secret', async () => {
  const { dir, out, fake } = await created({ kv: 'postgres' });
  assert.equal(readStudio(dir).providers.kv, 'postgres');
  const calls = fake.calls;
  assert.ok(calls.includes('provisionDatabase postgres'));
  assert.ok(calls.includes('pullEnv DATABASE_URL,POSTGRES_URL,BLOB_READ_WRITE_TOKEN'));
  assert.ok(
    calls.indexOf('prepareStore') > calls.indexOf('pullEnv DATABASE_URL,POSTGRES_URL,BLOB_READ_WRITE_TOKEN'),
  );
  assert.equal(out.mark, 'claimed');
  const env = readEnv(dir);
  assert.match(env.DATABASE_URL, /^postgres:\/\//);
  assert.equal(env.KV_REST_API_URL, undefined);
  const printed = JSON.stringify(out);
  assert.equal(printed.includes('pg-secret'), false);
  for (const value of secrets(dir)) assert.equal(printed.includes(value), false);
  assert.match(String(spec.flags.kv.description), /free plan/);
  // On another machine, studio link reads back whichever Postgres name the site has.
  const elsewhere = fakeDeps(tmp('other-home'));
  for (const [k, v] of fake.env) if (k !== 'DATABASE_URL') elsewhere.fake.env.set(k, v);
  writeFileSync(join(dir, '.env'), `GATE_SECRET=${env.GATE_SECRET}\n`);
  const linked = await run({ positionals: ['link'], flags: flags({ dir }) }, elsewhere.deps);
  assert.deepEqual((linked.env as { pulled: string[] }).pulled.sort(), [
    'BLOB_READ_WRITE_TOKEN',
    'POSTGRES_URL',
  ]);
  assert.equal(readEnv(dir).POSTGRES_URL, env.POSTGRES_URL);
  // A database of neither name on the site stops the link, naming both.
  const none = fakeDeps(tmp('third-home'));
  none.fake.env.set('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_xxxxxxxx');
  writeFileSync(join(dir, '.env'), `GATE_SECRET=${env.GATE_SECRET}\n`);
  await assert.rejects(
    run({ positionals: ['link'], flags: flags({ dir }) }, none.deps),
    /Could not read DATABASE_URL, POSTGRES_URL back/,
  );
});

test('studio create refuses a file store another studio marked, before it writes a file or deploys', async () => {
  const f = fakeDeps(tmp('home'));
  await f.files.put(FILES_MARK, new TextEncoder().encode('f'.repeat(32)), 'text/plain');
  const dir = join(tmp('parent'), 'north');
  await assert.rejects(
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir }) }, f.deps),
    (e: Error & { detail?: Record<string, string> }) => {
      assert.match(e.message, /file store in studio north's \.env is another studio's; nothing was changed/);
      assert.equal(e.detail?.code, 'files_not_this_studios');
      assert.match(String(e.detail?.fix), /BLOB_READ_WRITE_TOKEN/);
      return true;
    },
  );
  assert.equal(f.fake.calls.includes('deploy'), false);
  assert.deepEqual(await f.files.list(''), [FILES_MARK]);
});

test('a studio made before ids is refused by every command until studio create run again adopts its own database', async () => {
  const first = await created();
  const owner = readStudio(first.dir).owner;
  // As such a studio is: no id in studio.json, and its database holding its owner and no mark.
  const { id, ...before } = readStudio(first.dir);
  writeFileSync(join(first.dir, 'studio.json'), JSON.stringify(before));
  await first.kv.del(keyOf('studio', 'mark'));
  // Nor a file store mark, nor a host of its own: both came after ids.
  await first.files.remove([FILES_MARK]);
  await first.kv.del(keyOf('studio', 'hosts'));
  await assert.rejects(
    openReview(first.deps, { dir: first.dir, config: readStudio(first.dir) }),
    /no id in its studio\.json/,
  );
  const again = await run(
    { positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir }) },
    first.deps,
  );
  assert.equal(again.mark, 'claimed');
  const after = readStudio(first.dir);
  assert.match(String(after.id), /^[a-f0-9]{32}$/);
  assert.notEqual(after.id, id);
  assert.equal(after.owner, owner);
  assert.equal(await first.kv.hget(keyOf('studio', 'mark'), 'id'), after.id);
  assert.deepEqual(Object.keys(await first.kv.hgetall(keyOf('studio', 'people'))), [owner]);
  await openReview(first.deps, { dir: first.dir, config: after });
  // Its id never changes again.
  await run({ positionals: ['create'], flags: flags({ ...CREATE, dir: first.dir }) }, first.deps);
  assert.equal(readStudio(first.dir).id, after.id);
});

test('studio create takes the team as a required flag, and checks every setting before touching anything', async () => {
  const f = fakeDeps(tmp('home'));
  const create = (given: Partial<Flags>) =>
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir: join(tmp('p'), 'x'), ...given }) }, f.deps);
  await assert.rejects(create({ team: undefined }), /--team is required/);
  await assert.rejects(create({ owner: undefined }), /--owner is required/);
  await assert.rejects(create({ dns: undefined }), /--dns is required/);
  await assert.rejects(create({ slug: 'North Studio' }), /not valid/);
  await assert.rejects(create({ apex: 'localhost' }), /not valid/);
  await assert.rejects(create({ dns: 'cloudflare' }), /--cloudflare-token-file is required/);
  await assert.rejects(create({ zone: 'a'.repeat(32) }), /are for --dns cloudflare/);
  await assert.rejects(create({ package: '/nowhere/pack.tgz' }), /takes a .tgz file that exists/);
  assert.deepEqual(f.fake.calls, []);
});

test('with Cloudflare DNS the token comes from a file into the gitignored .env, and never into the output', async () => {
  const tokenFile = join(tmp('t'), 'cf-token');
  const token = 'cf_0123456789abcdefghijklmn';
  writeFileSync(tokenFile, `${token}\n`);
  const zone = 'c'.repeat(32);
  const { dir, out, fake, ensured } = await created({
    dns: 'cloudflare',
    zone,
    'cloudflare-token-file': tokenFile,
  });
  assert.equal(readEnv(dir).CLOUDFLARE_API_TOKEN, token);
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.env$/m);
  assert.deepEqual(readStudio(dir).dns, { provider: 'cloudflare', mode: 'per-host', zone });
  assert.equal(JSON.stringify(out).includes(token), false);
  // No wildcard: each host gets its own record and domain, the studio's own first.
  assert.deepEqual(
    fake.calls.filter((c) => c.startsWith('addDomain')),
    ['addDomain studio.example.com'],
  );
  assert.deepEqual(ensured, ['studio.example.com']);
  assert.deepEqual(out.studioHost, { host: 'studio.example.com', state: 'ready' });
  writeFileSync(tokenFile, 'two tokens\nhere');
  await assert.rejects(
    created({ dns: 'cloudflare', 'cloudflare-token-file': tokenFile }),
    /does not hold one API token/,
  );
});

test('a wildcard Vercel cannot serve stops studio create with what it asks for, before anything is deployed', async () => {
  const home = tmp('home');
  const f = fakeDeps(home);
  f.fake.verify = [{ type: 'TXT', domain: '_vercel.example.com', value: 'vc-domain-verify=x' }];
  const dir = join(tmp('p'), 'north');
  await assert.rejects(
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir }) }, f.deps),
    (e: Error & { detail?: { records?: string[] } }) => {
      assert.match(e.message, /cannot serve \*\.example\.com/);
      assert.deepEqual(e.detail?.records, ['TXT _vercel.example.com vc-domain-verify=x']);
      return true;
    },
  );
  assert.equal(f.fake.calls.includes('deploy'), false);
});

const hubIn = (dir: string) =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies['@milesroxas/design-hub'];

test('a packed package is copied beside the site and installed from there', async () => {
  const pack = join(tmp('pack'), 'milesroxas-design-hub-0.0.0.tgz');
  writeFileSync(pack, 'tarball');
  const { dir, fake } = await created({ package: pack });
  assert.equal(hubIn(dir), 'file:milesroxas-design-hub-0.0.0.tgz');
  assert.equal(readFileSync(join(dir, 'milesroxas-design-hub-0.0.0.tgz'), 'utf8'), 'tarball');
  assert.deepEqual(fake.calls.slice(0, 3), [
    'pnpm install --no-frozen-lockfile',
    'pnpm update @milesroxas/design-hub',
    'pnpm run build',
  ]);
});

test('studio create on the folder a failed deploy left behind finishes it, making nothing twice', async () => {
  // The first run: linked, secret set, database connected, file store made, owner written; the deploy failed.
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  const deploy = f.fake.host.deploy;
  f.fake.host.deploy = async () => {
    throw new Error('vercel deploy --prod failed.');
  };
  const create = () =>
    run({ positionals: ['create'], flags: flags({ ...CREATE, dir, database: 'hub-e2e-review' }) }, f.deps);
  await assert.rejects(create(), /vercel deploy --prod failed/);
  f.fake.host.deploy = deploy;
  // As that run left it, made before the install step: no lockfile, no node_modules.
  rmSync(join(dir, 'pnpm-lock.yaml'));
  const owner = readStudio(dir).owner;
  const secret = readEnv(dir).GATE_SECRET;
  assert.ok(owner);
  assert.ok(f.fake.linked);
  for (const name of ['GATE_SECRET', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'BLOB_READ_WRITE_TOKEN'])
    assert.ok(f.fake.env.has(name), name);
  assert.equal(existsSync(join(dir, 'pnpm-lock.yaml')), false);
  assert.deepEqual(
    f.fake.deployments.map((d) => d.id),
    ['dpl_old1', 'dpl_old2'],
  );
  // The second run: nothing made again, the folder installed before the deploy, and the studio listed.
  const people = async () => Object.keys(await f.kv.hgetall(keyOf('studio', 'people')));
  assert.deepEqual(await people(), [owner]);
  f.fake.calls.length = 0;
  const out = await create();
  assert.deepEqual(await people(), [owner]);
  assert.equal(out.mark, 'kept');
  assert.equal(out.folder, 'kept');
  assert.equal(out.list, 'kept');
  assert.equal((out.vercel as { link: string }).link, 'kept');
  assert.deepEqual(out.env, { GATE_SECRET: 'kept', database: 'kept', files: 'kept', pulled: [] });
  assert.equal(out.owner, owner);
  assert.equal(readStudio(dir).owner, owner);
  assert.equal(readEnv(dir).GATE_SECRET, secret);
  assert.ok(existsSync(join(dir, 'pnpm-lock.yaml')));
  assert.deepEqual(f.fake.calls.slice(0, 10), [
    'pnpm install --no-frozen-lockfile',
    'pnpm run build',
    'link true',
    'setSecret GATE_SECRET',
    'provisionDatabase hub-e2e-review',
    'provisionFiles iad1',
    'prepareStore',
    'addDomain *.example.com',
    'deploy',
    'deployments',
  ]);
  assert.equal(out.deployment, 'dpl_new1');
  assert.deepEqual(
    f.fake.deployments.map((d) => d.id),
    ['dpl_new1'],
  );
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'studios.json'), 'utf8')).studios.north, { dir });
});

test('an install or build that fails here stops create before the team is touched, and deploy before it deploys', async () => {
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  const create = () => run({ positionals: ['create'], flags: flags({ ...CREATE, dir }) }, f.deps);
  const stops = async (action: Promise<unknown>, message: RegExp) => {
    f.fake.calls.length = 0;
    await assert.rejects(action, (e: Error & { detail?: Record<string, string> }) => {
      assert.match(e.message, message);
      assert.match(e.message, /nothing was deployed/);
      assert.ok(e.detail?.fix, 'a fix line');
      return true;
    });
    assert.equal(
      f.fake.calls.some((c) => !c.startsWith('pnpm ')),
      false,
      `no host call: ${f.fake.calls}`,
    );
  };
  f.pnpmFails.add('install');
  await stops(create(), /pnpm install --no-frozen-lockfile failed in the studio folder/);
  f.pnpmFails.clear();
  f.pnpmFails.add('run');
  await stops(create(), /pnpm run build failed in the studio folder/);
  // An install that writes no lockfile, and no pnpm at all.
  const pnpm = f.deps.pnpm;
  f.deps.pnpm = (d, args) => (args[0] === 'install' ? { status: 0, stdout: '', stderr: '' } : pnpm(d, args));
  f.pnpmFails.clear();
  rmSync(join(dir, 'pnpm-lock.yaml'));
  await stops(create(), /pnpm install wrote no pnpm-lock\.yaml/);
  f.deps.pnpm = () => null;
  await stops(create(), /pnpm is not installed/);
  f.deps.pnpm = pnpm;
  await create();
  f.pnpmFails.add('install');
  await stops(run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps), /pnpm install/);
});

test('studio deploy gives a folder the Mac door only when its installed package has one; otherwise it writes neither file, deploys, and says how to move the folder', async () => {
  const f = await created();
  // A folder made before the Mac door: no api/mac.ts, no vercel.json entry, on a package without it.
  const config = JSON.parse(readFileSync(join(f.dir, 'vercel.json'), 'utf8'));
  const entry = config.functions['api/mac.ts'];
  delete config.functions['api/mac.ts'];
  writeFileSync(join(f.dir, 'vercel.json'), `${JSON.stringify(config, null, 2)}\n`);
  rmSync(join(f.dir, 'api', 'mac.ts'));
  const before = readFileSync(join(f.dir, 'vercel.json'), 'utf8');
  f.installed.macDoor = false;
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps);
  const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
  assert.deepEqual(Object.keys(out.macDoor as object), ['state', 'error', 'fix']);
  const door = out.macDoor as { state: string; error: string; fix: string };
  assert.equal(door.state, 'waiting');
  assert.match(door.error, /has no Mac door/);
  assert.ok(door.fix.includes(`pnpm add @milesroxas/design-hub@${version} in ${f.dir}`), door.fix);
  assert.match(door.fix, /studio deploy --studio north --package <tgz>/);
  assert.match(door.fix, /Then run design-hub studio deploy --studio north again\.$/);
  assert.equal(existsSync(join(f.dir, 'api', 'mac.ts')), false);
  assert.equal(readFileSync(join(f.dir, 'vercel.json'), 'utf8'), before);
  assert.ok(out.deployment, 'the deploy went on');
  // Once the folder's package has it, the next deploy adds both, and the one after keeps them.
  f.installed.macDoor = true;
  const moved = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps);
  assert.equal(moved.macDoor, 'added');
  assert.ok(existsSync(join(f.dir, 'api', 'mac.ts')));
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.dir, 'vercel.json'), 'utf8')).functions['api/mac.ts'],
    entry,
  );
  assert.equal(
    (await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps)).macDoor,
    'kept',
  );
});

test('studio deploy brings an older Mac door entry in vercel.json up to the template’s: 30 seconds, for a share’s finish', async () => {
  const f = await created();
  const template = JSON.parse(readFileSync(join(TEMPLATES, 'studio', 'vercel.json'), 'utf8'));
  assert.deepEqual(template.functions['api/mac.ts'], { maxDuration: 30 });
  // A folder deployed before part 2 of slice 3: the entry it was given then.
  const config = JSON.parse(readFileSync(join(f.dir, 'vercel.json'), 'utf8'));
  config.functions['api/mac.ts'] = { maxDuration: 10 };
  writeFileSync(join(f.dir, 'vercel.json'), `${JSON.stringify(config, null, 2)}\n`);
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps);
  assert.equal(out.macDoor, 'added');
  const written = JSON.parse(readFileSync(join(f.dir, 'vercel.json'), 'utf8'));
  assert.deepEqual(written.functions, template.functions);
});

test('studio deploy lets a presentation frame its own project, and gives a video time to send, on a folder from before', async () => {
  const f = await created();
  const file = join(f.dir, 'vercel.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const frames = (c: typeof config) =>
    c.headers[0].headers.find((h: { key: string }) => h.key === 'X-Frame-Options');
  frames(config).value = 'DENY';
  config.functions['api/files.ts'] = { maxDuration: 10 };
  config.headers.push({ source: '/x', headers: [{ key: 'X-Own', value: 'kept' }] });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, f.deps);
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(frames(written).value, 'SAMEORIGIN');
  assert.deepEqual(written.functions['api/files.ts'], { maxDuration: 60 });
  assert.deepEqual(written.headers[1], config.headers[1]);
});

test('studio deploy installs what package.json names, and --package swaps in a pack, even one at the same version', async () => {
  const pack = (version: string, body: string) => {
    const file = join(tmp('pack'), `milesroxas-design-hub-${version}.tgz`);
    writeFileSync(file, body);
    return file;
  };
  const { dir, deps, fake } = await created({ package: pack('0.0.0', 'one') });
  const deploy = async (given: Partial<Flags> = {}) => {
    fake.calls.length = 0;
    return run({ positionals: ['deploy'], flags: flags({ studio: 'north', ...given }) }, deps);
  };
  const installed = (update: boolean) =>
    assert.deepEqual(fake.calls.slice(0, update ? 4 : 3), [
      'pnpm install --no-frozen-lockfile',
      ...(update ? ['pnpm update @milesroxas/design-hub'] : []),
      'pnpm run build',
      'deploy',
    ]);
  // Packed again at the same version: the folder's copy is the new pack, and its hash is updated.
  let out = await deploy({ package: pack('0.0.0', 'two') });
  installed(true);
  assert.equal(out.package, 'file:milesroxas-design-hub-0.0.0.tgz');
  assert.equal(readFileSync(join(dir, 'milesroxas-design-hub-0.0.0.tgz'), 'utf8'), 'two');
  // A pack of another version replaces the one before it.
  out = await deploy({ package: pack('0.0.1', 'three') });
  installed(true);
  assert.equal(hubIn(dir), 'file:milesroxas-design-hub-0.0.1.tgz');
  assert.equal(existsSync(join(dir, 'milesroxas-design-hub-0.0.0.tgz')), false);
  // A published version named in package.json by hand: installed before the deploy, with no update step.
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  pkg.dependencies['@milesroxas/design-hub'] = '9.9.9';
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  out = await deploy();
  installed(false);
  assert.equal(out.package, '9.9.9');
  // A pack that is not there: refused before anything runs.
  fake.calls.length = 0;
  await assert.rejects(
    run({ positionals: ['deploy'], flags: flags({ studio: 'north', package: '/nowhere/x.tgz' }) }, deps),
    /takes a .tgz file that exists/,
  );
  assert.deepEqual(fake.calls, []);
  assert.equal(hubIn(dir), '9.9.9');
});

test('studio deploy --latest moves the folder to this version, and never back from a newer one', async () => {
  const { dir, deps, fake } = await created();
  const version = hubIn(dir);
  const name = (v: string) => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    pkg.dependencies['@milesroxas/design-hub'] = v;
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  };
  const latest = (given: Partial<Flags> = {}) =>
    run(
      { positionals: ['deploy'], flags: flags({ studio: 'studio.example.com', latest: true, ...given }) },
      deps,
    );
  name('0.1.0');
  assert.equal((await latest()).package, version);
  assert.equal(hubIn(dir), version);
  name('99.0.0');
  fake.calls.length = 0;
  await assert.rejects(latest(), /is on Design Hub 99\.0\.0, newer than this/);
  assert.deepEqual(fake.calls, []);
  assert.equal(hubIn(dir), '99.0.0');
  await assert.rejects(latest({ package: join(dir, 'package.json') }), /takes a .tgz file/);
});

test('studio deploy prepares a Postgres studio’s table before it deploys, so an upgrade closes one made before; an Upstash studio has nothing to prepare', async () => {
  const pg = await created({ kv: 'postgres' });
  pg.fake.calls.length = 0;
  await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, pg.deps);
  assert.ok(pg.fake.calls.includes('prepareStore'));
  assert.ok(pg.fake.calls.indexOf('prepareStore') < pg.fake.calls.indexOf('deploy'));
  const kv = await created();
  kv.fake.calls.length = 0;
  await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, kv.deps);
  assert.equal(kv.fake.calls.includes('prepareStore'), false);
});

test('studio deploy acts on the studio it is named, or the folder it runs in, and leaves no older deployment', async () => {
  const { dir, deps, fake } = await created();
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps);
  const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
  assert.deepEqual(out, {
    studio: 'north',
    package: version,
    // A folder from this version's template has the Mac door already.
    macDoor: 'kept',
    // studio create set the owner and opened Studio access already: a deploy keeps both.
    owner: { id: readStudio(dir).owner, name: 'Ed Example', state: 'kept', endDates: 'kept', cleared: [] },
    deployment: 'dpl_new2',
    removed: ['dpl_new1'],
    studioHost: { host: 'studio.example.com', state: 'ready' },
    // The team's plan, read and recorded: free, so the file budget holds.
    plan: { plan: 'free', read: 'team' },
  });
  const inFolder = await run({ positionals: ['deploy'], flags: flags({}) }, { ...deps, cwd: dir });
  assert.equal(inFolder.deployment, 'dpl_new3');
  assert.deepEqual(
    fake.deployments.map((d) => d.id),
    ['dpl_new3'],
  );
  // Elsewhere, with no name: refused, never the only studio listed.
  await assert.rejects(
    run({ positionals: ['deploy'], flags: flags({}) }, { ...deps, cwd: tmp('x') }),
    /Name the studio/,
  );
  await assert.rejects(
    run({ positionals: ['deploy'], flags: flags({ studio: 'south' }) }, deps),
    /No studio south/,
  );
  fake.stuck.add('dpl_new3');
  await assert.rejects(
    run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps),
    /can still be reached/,
  );
});

test('studio link lists a folder on another machine and reads back only the credentials it lacks', async () => {
  const { dir, fake } = await created();
  const home = tmp('other-home');
  const elsewhere = fakeDeps(home);
  // That machine's host is the same team, holding the same values.
  for (const [k, v] of fake.env) elsewhere.fake.env.set(k, v);
  const env = readEnv(dir);
  writeFileSync(join(dir, '.env'), `GATE_SECRET=${env.GATE_SECRET}\n`);
  const out = await run({ positionals: ['link'], flags: flags({ dir }) }, elsewhere.deps);
  assert.equal(out.list, 'added');
  assert.deepEqual((out.env as { pulled: string[] }).pulled.sort(), [
    'BLOB_READ_WRITE_TOKEN',
    'KV_REST_API_TOKEN',
    'KV_REST_API_URL',
  ]);
  assert.deepEqual(elsewhere.fake.calls, [
    'link false',
    'pullEnv KV_REST_API_URL,KV_REST_API_TOKEN,BLOB_READ_WRITE_TOKEN',
  ]);
  assert.equal(readEnv(dir).KV_REST_API_TOKEN, env.KV_REST_API_TOKEN);
  for (const value of secrets(dir)) assert.equal(JSON.stringify(out).includes(value), false);
  // With every credential there, it still links the folder, and reads nothing back.
  const third = fakeDeps(tmp('third-home'));
  await run({ positionals: ['link'], flags: flags({ dir }) }, third.deps);
  assert.deepEqual(third.fake.calls, ['link false']);
  rmSync(join(dir, 'studio.json'));
  await assert.rejects(
    run({ positionals: ['link'], flags: flags({ dir }) }, third.deps),
    /not a studio folder/,
  );
  await assert.rejects(run({ positionals: ['nope'], flags: flags({}) }, third.deps), /Unknown action nope/);
});

/**
 * A team from memory behind the real Vercel adapter: project `north` with one
 * live deployment, and the CLI's own rule that `deploy --yes` in a folder not
 * linked to a project links it to one named after the folder.
 */
function northTeam() {
  const ok = (stdout = ''): Run => ({ status: 0, stdout, stderr: '' });
  const deployments: Record<string, string[]> = { north: ['dpl_live'] };
  const calls: string[] = [];
  let next = 0;
  const linkFile = (cwd: string) => join(cwd, '.vercel', 'project.json');
  const run = (cwd: string, args: string[]): Run => {
    calls.push(args.join(' '));
    const [cmd, path = ''] = args;
    if (cmd === 'link') {
      mkdirSync(join(cwd, '.vercel'), { recursive: true });
      writeFileSync(linkFile(cwd), '{"projectId":"prj_north","orgId":"team_north","projectName":"north"}');
      return ok();
    }
    if (cmd === 'deploy') {
      const linked = existsSync(linkFile(cwd)) && JSON.parse(readFileSync(linkFile(cwd), 'utf8')).projectId;
      const name = linked === 'prj_north' ? 'north' : 'site';
      deployments[name] = [...(deployments[name] ?? []), `dpl_${name}${++next}`];
      return ok(`https://${name}-${next}-north-team.vercel.app`);
    }
    if (cmd !== 'api') return ok();
    if (path === '/v9/projects/north') return ok('{"id":"prj_north","accountId":"team_north"}');
    if (path === '/v2/teams/team_north') return ok('{"id":"team_north","billing":{"plan":"pro"}}');
    const read = path.match(/^\/v13\/deployments\/(north|site)-(\d+)-/);
    if (read) return ok(`{"id":"dpl_${read[1]}${read[2]}","readyState":"READY"}`);
    if (path.startsWith('/v6/deployments?projectId=north'))
      return ok(JSON.stringify({ deployments: deployments.north.map((uid) => ({ uid, state: 'READY' })) }));
    const gone = path.match(/^\/v13\/deployments\/(dpl_\w+)$/);
    if (gone && args.includes('DELETE'))
      for (const name of Object.keys(deployments))
        deployments[name] = deployments[name].filter((id) => id !== gone[1]);
    return ok('{}');
  };
  return { run, calls, deployments };
}

test('a copied studio folder with its .env and no link is never deployed to another project, and studio link links it', async () => {
  const first = await created();
  // The copy: studio.json, package.json and .env carried over, .vercel/ (gitignored) not.
  const dir = join(tmp('parent'), 'site');
  mkdirSync(dir);
  for (const file of ['studio.json', '.env', 'package.json'])
    copyFileSync(join(first.dir, file), join(dir, file));
  const home = tmp('home');
  const team = northTeam();
  const deps = {
    ...fakeDeps(home).deps,
    // The copy's .env names the first folder's database.
    store: first.deps.store,
    host: (d: string, c: { vercel: { team: string; project: string } }) =>
      vercelHost({ dir: d, team: c.vercel.team, project: c.vercel.project, run: team.run }),
  };
  writeFileSync(join(home, 'studios.json'), JSON.stringify({ studios: { north: { dir } } }));
  // Deployed before it is linked: refused, nothing deployed, nothing removed.
  await assert.rejects(
    run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps),
    /not linked to project north in team north-team; nothing was changed/,
  );
  assert.equal(
    team.calls.some((c) => c.startsWith('deploy') || c.includes('DELETE')),
    false,
  );
  assert.deepEqual(team.deployments, { north: ['dpl_live'] });
  // studio link links it, though .env holds every credential; then the deploy is the studio's.
  await run({ positionals: ['link'], flags: flags({ dir }) }, deps);
  assert.ok(team.calls.includes('link --yes --project north --scope north-team'));
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps);
  assert.deepEqual(
    { ...out, package: undefined },
    {
      studio: 'north',
      package: undefined,
      // The refused deploy above wrote the Mac door before its link check; this one keeps it.
      macDoor: 'kept',
      owner: {
        id: readStudio(first.dir).owner,
        name: 'Ed Example',
        state: 'kept',
        endDates: 'kept',
        cleared: [],
      },
      deployment: 'dpl_north1',
      removed: ['dpl_live'],
      studioHost: { host: 'studio.example.com', state: 'ready' },
      // Vercel's answer for the studio project's team, by its id: Pro is paid, so no file budget.
      plan: { plan: 'paid', read: 'team' },
    },
  );
  assert.deepEqual(team.deployments, { north: ['dpl_north1'] });
  assert.equal(await first.kv.hget(keyOf('studio', 'settings'), 'plan'), 'paid');
});

/** A Cloudflare studio as one made before it had a host of its own: no entry, no domain, no record, never proven. */
async function olderStudio() {
  const tokenFile = join(tmp('t'), 'cf-token');
  writeFileSync(tokenFile, 'cf_0123456789abcdefghijklmn\n');
  const made = await created({ dns: 'cloudflare', 'cloudflare-token-file': tokenFile });
  await made.kv.del(keyOf('studio', 'hosts'));
  await made.kv.hdel(keyOf('studio', 'settings'), 'hostProvenAt');
  made.fake.domains.clear();
  made.ensured.length = 0;
  made.fake.calls.length = 0;
  const deploy = () => run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, made.deps);
  return { ...made, deploy };
}

const ownerToken = (link: unknown) =>
  String(link).match(/^https:\/\/studio\.example\.com\/invite\/([\w-]{43})$/)?.[1] ?? '';

test('studio deploy sets up the studio’s own host for a studio made before it had one, with the owner’s first link there, once', async () => {
  const { deploy, fake, kv, review, ensured, dir } = await olderStudio();
  const out = await deploy();
  assert.deepEqual(out.studioHost, { host: 'studio.example.com', state: 'ready' });
  assert.deepEqual(ensured, ['studio.example.com']);
  // After the deploy: the record, the domain, the entry, then the wait and the proof.
  const after = fake.calls.slice(fake.calls.lastIndexOf('deployments') + 1);
  assert.deepEqual(after, [
    'addDomain studio.example.com',
    'served studio.example.com',
    'lookup studio.example.com',
    'reaches studio.example.com',
    'plan',
  ]);
  assert.equal(await review.siteOfHost('studio.example.com'), 'studio');
  assert.equal((await review.useLink('studio', ownerToken(out.link)))?.id, readStudio(dir).owner);
  // Once it answers, a deploy leaves it alone: no DNS, no domain, no link.
  fake.calls.length = 0;
  ensured.length = 0;
  const again = await deploy();
  assert.deepEqual(again.studioHost, { host: 'studio.example.com', state: 'ready' });
  assert.equal(again.link, undefined);
  assert.deepEqual(ensured, []);
  assert.equal(
    fake.calls.some((c) => /^(addDomain|served|lookup|reaches) /.test(c)),
    false,
  );
  // A host a client already has is never taken as the studio's: the deploy is done, the host step says why.
  await kv.hdel(keyOf('studio', 'settings'), 'hostProvenAt');
  await kv.hset(keyOf('studio', 'hosts'), 'studio.example.com', 'acme');
  const taken = await deploy();
  assert.match(String(taken.deployment), /^dpl_new/);
  assert.equal((taken.studioHost as { state: string }).state, 'waiting');
  assert.match(String((taken.studioHost as { error: string }).error), /already serves a client/);
});

test('a studio host with DNS records of its own is named as the studio host’s, the deploy is done, and once its record is ours the next deploy finishes', async () => {
  const s = await olderStudio();
  const theirs = classifyThrows([{ type: 'A', name: 'studio.example.com', content: '192.0.2.1' }]);
  const plain = s.deps.dns;
  s.deps.dns = (studio, host) => ({ ...plain(studio, host), ensure: theirs });
  const out = await s.deploy();
  assert.match(String(out.deployment), /^dpl_new/);
  const step = out.studioHost as Record<string, string>;
  assert.equal(step.state, 'waiting');
  assert.match(step.error, /^studio\.example\.com already has DNS records this studio did not make/);
  assert.match(
    step.fix,
    /Point studio\.example\.com at .* then run design-hub studio deploy --studio north again\.$/,
  );
  assert.doesNotMatch(JSON.stringify(out), /--host|invite/);
  assert.equal(out.link, undefined);
  // The record a run added before it stopped, now found where ours would point: it exists, and the run finishes.
  s.deps.dns = (studio, host) => ({ ...plain(studio, host), ensure: async () => 'exists' as const });
  const next = await s.deploy();
  assert.deepEqual(next.studioHost, { host: 'studio.example.com', state: 'ready' });
  assert.ok(ownerToken(next.link));
});

test('a studio host not served yet, or not answering, gives no link: the deploy is done and the host step says what to wait for', async () => {
  const s = await olderStudio();
  s.dns.served = new Set();
  const unserved = await s.deploy();
  assert.equal((unserved.studioHost as { state: string }).state, 'waiting');
  assert.match(
    String((unserved.studioHost as { error: string }).error),
    /not served by its DNS yet; no sign-in link was made/,
  );
  assert.equal(unserved.link, undefined);
  assert.equal(
    s.fake.calls.some((c) => c.startsWith('reaches')),
    false,
  );
  s.dns.served = 'all';
  s.fake.up = new Set();
  const silent = await s.deploy();
  assert.match(
    String((silent.studioHost as { error: string }).error),
    /does not answer from the studio site yet/,
  );
  assert.match(
    String((silent.studioHost as { fix: string }).fix),
    /certificate can take a minute: run design-hub studio deploy --studio north again/,
  );
  assert.equal(silent.link, undefined);
  assert.equal(await s.review.studioHostProven(localStudio('cli', 'CLI')), false);
  s.fake.up = 'all';
  assert.ok(ownerToken((await s.deploy()).link));
});

test('studio deploy without the DNS token or the store in .env is done, and says the studio host step is what failed', async () => {
  for (const missing of ['CLOUDFLARE_API_TOKEN', 'KV_REST_API_URL']) {
    const s = await olderStudio();
    const env = readFileSync(join(s.dir, '.env'), 'utf8');
    writeFileSync(join(s.dir, '.env'), env.replace(new RegExp(`^${missing}=.*$`, 'm'), ''));
    // Each adapter as it reads .env, and refuses before any network call when its name is missing.
    if (missing === 'KV_REST_API_URL') s.deps.store = realStore;
    else s.deps.dns = realDns;
    const out = await s.deploy();
    assert.match(String(out.deployment), /^dpl_new/, missing);
    assert.deepEqual(out.removed, ['dpl_new1'], missing);
    const step = out.studioHost as Record<string, string>;
    assert.equal(step.state, 'waiting', missing);
    // A store the owner step cannot open is reported, never a stop: every Studio person passes as before.
    if (missing === 'KV_REST_API_URL') {
      const owner = out.owner as Record<string, string>;
      assert.equal(owner.state, 'waiting');
      assert.match(owner.error, /No review store/);
      // The store's own fix wins, as the studio host step's does.
      assert.match(owner.fix, /studio link/);
    }
    assert.match(
      step.error,
      new RegExp(missing === 'KV_REST_API_URL' ? 'No review store' : missing),
      missing,
    );
    assert.match(step.fix, /studio link/, missing);
  }
});

test('on manual DNS the studio host’s record is said to add while it does not answer, and never after', async () => {
  const s = await created({ dns: 'manual' });
  const step = s.out.studioHost as Record<string, string>;
  assert.equal(step.state, 'ready');
  assert.equal(step.record, undefined);
  assert.ok(ownerToken(s.out.link));
  // Never proven: the record and the words to add it, then deploy again for the link.
  await s.kv.hdel(keyOf('studio', 'settings'), 'hostProvenAt');
  s.dns.served = new Set();
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, s.deps);
  const waiting = out.studioHost as Record<string, string>;
  assert.equal(waiting.record, 'CNAME studio.example.com abc123.vercel-dns-016.com');
  assert.match(
    waiting.fix,
    /^Add the record at the DNS provider, then run design-hub studio deploy --studio north again\. It prints your sign-in link/,
  );
  assert.equal(out.link, undefined);
  s.dns.served = 'all';
  assert.ok(
    ownerToken((await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, s.deps)).link),
  );
  const later = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.deepEqual(later.studioHost, { host: 'studio.example.com', state: 'ready' });
});

test('studio create on a host that does not answer yet says so in next, with no link', async () => {
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  f.fake.up = new Set();
  const out = await run({ positionals: ['create'], flags: flags({ ...CREATE, dir }) }, f.deps);
  assert.equal(out.link, undefined);
  assert.equal((out.studioHost as { state: string }).state, 'waiting');
  assert.match(
    String(out.next),
    /^studio\.example\.com does not answer yet: .*studio deploy --studio north prints your sign-in link/,
  );
});

/** A DNS port's ensure that meets records this studio did not make, as Cloudflare's does. */
const classifyThrows =
  (found: { type: string; name: string; content: string }[]) => async (): Promise<'exists'> =>
    classify(found, 'abc123.vercel-dns-016.com');
/** The store and DNS adapters as they read the studio's .env, which the deploy test empties of one name. */
const realStore = realDeps().store;
const realDns = realDeps().dns;

test('studio link on Cloudflare DNS without the token warns that client add and studio deploy need it', async () => {
  const s = await olderStudio();
  const env = readFileSync(join(s.dir, '.env'), 'utf8');
  writeFileSync(join(s.dir, '.env'), env.replace(/^CLOUDFLARE_API_TOKEN=.*$/m, ''));
  const out = await run({ positionals: ['link'], flags: flags({ dir: s.dir }) }, s.deps);
  assert.match(
    String((out.warnings as string[])[0]),
    /client add needs it, and studio deploy until studio\.example\.com answers/,
  );
});

// The one-time step of M12 and M13 in studio deploy.

/**
 * A studio as one made before owners: Ed (studio.json's owner), Mo and Sam
 * as Studio people with end dates, Rae a Client, and no owner in the store.
 */
async function beforeOwners() {
  const made = await created();
  const keys = localStudio(KEY_HOLDER, 'CLI');
  const ed = readStudio(made.dir).owner as string;
  const mo = (await made.review.addPerson(STUDIO_SITE, keys, { name: 'Mo', kind: 'studio', access: '3m' }))
    .person;
  const sam = (await made.review.addPerson(STUDIO_SITE, keys, { name: 'Sam', kind: 'studio', access: '6m' }))
    .person;
  await made.review.addClient(keys, { slug: 'acme', host: 'acme.example.com', name: 'Acme' });
  const rae = (await made.review.addPerson({ client: 'acme' }, keys, { name: 'Rae' })).person;
  await made.kv.hdel(keyOf('studio', 'settings'), 'owner');
  await made.kv.hdel(keyOf('studio', 'settings'), 'studioOpenAt');
  made.fake.calls.length = 0;
  const deploy = (given: Partial<Flags> = {}) =>
    run({ positionals: ['deploy'], flags: flags({ studio: 'north', ...given }) }, made.deps);
  const ends = async (id: string) => (await made.review.person({ client: 'acme' }, id))?.accessEndsAt;
  return { ...made, keys, ed, mo, sam, rae, deploy, ends };
}

/** A deploy that stops: its message and detail, and that nothing was deployed or set. */
async function stopped(s: Awaited<ReturnType<typeof beforeOwners>>, given: Partial<Flags>, message: RegExp) {
  let detail: Record<string, unknown> = {};
  await assert.rejects(s.deploy(given), (e: unknown) => {
    assert.match((e as Error).message, message);
    detail = (e as { detail: Record<string, unknown> }).detail;
    return true;
  });
  assert.equal(s.fake.calls.includes('deploy'), false, 'nothing deployed');
  assert.equal(await s.review.owner(s.keys), null, 'no owner set');
  return detail;
}

test('studio deploy, once: studio.json’s owner owns the studio, and every live Studio person’s end date is cleared', async () => {
  const s = await beforeOwners();
  await s.review.revoke(STUDIO_SITE, s.keys, s.sam.id);
  const out = await s.deploy();
  assert.deepEqual(out.owner, {
    id: s.ed,
    name: 'Ed Example',
    state: 'set',
    endDates: 'cleared',
    cleared: [{ id: s.mo.id, name: 'Mo' }],
  });
  assert.equal(await s.review.owner(s.keys), s.ed);
  assert.equal(await s.review.role(s.mo), 'member');
  assert.equal(await s.ends(s.mo.id), null);
  // A revoked Studio person and a Client keep theirs.
  assert.notEqual(await s.ends(s.sam.id), null);
  assert.notEqual(await s.ends(s.rae.id), null);
  // A second run changes nothing, and leaves an end date the owner set since.
  await s.review.setAccess(STUDIO_SITE, s.keys, s.mo.id, '3m');
  const before = await s.ends(s.mo.id);
  const again = await s.deploy();
  assert.deepEqual(again.owner, {
    id: s.ed,
    name: 'Ed Example',
    state: 'kept',
    endDates: 'kept',
    cleared: [],
  });
  assert.equal(await s.ends(s.mo.id), before);
  assert.equal(await s.review.owner(s.keys), s.ed);
});

test('studio deploy: with studio.json’s owner gone, the one live Studio person owns the studio', async () => {
  const s = await beforeOwners();
  await s.review.revoke(STUDIO_SITE, s.keys, s.ed);
  await s.review.revoke(STUDIO_SITE, s.keys, s.sam.id);
  const out = (await s.deploy()).owner as Record<string, unknown>;
  assert.deepEqual([out.id, out.name, out.state], [s.mo.id, 'Mo', 'set']);
  assert.equal(await s.review.owner(s.keys), s.mo.id);
});

test('studio deploy: several Studio people and no owner to tell stops before the deploy and lists them; --owner picks one', async () => {
  const s = await beforeOwners();
  await s.review.revoke(STUDIO_SITE, s.keys, s.ed);
  const detail = await stopped(
    s,
    {},
    /^The studio has 2 Studio people and none of them is its owner yet; nothing was deployed\.$/,
  );
  assert.deepEqual((detail.people as { id: string }[]).map((p) => p.id).sort(), [s.mo.id, s.sam.id].sort());
  assert.match(String(detail.fix), /--owner <id>/);
  // An id that is not a live Studio person is refused, a Client's and a revoked one's included.
  for (const id of ['nope', s.rae.id, s.ed])
    await stopped(
      s,
      { owner: id },
      new RegExp(
        `^--owner ${id} is not the id or the name of a Studio person who still has access; nothing was deployed\\.$`,
      ),
    );
  const out = (await s.deploy({ owner: s.sam.id })).owner as Record<string, unknown>;
  assert.deepEqual([out.id, out.state], [s.sam.id, 'set']);
  assert.ok(s.fake.calls.includes('deploy'));
  // Run again, the owner is kept: the same --owner is fine, another is refused.
  assert.equal(((await s.deploy({ owner: s.sam.id })).owner as Record<string, unknown>).state, 'kept');
  await assert.rejects(s.deploy({ owner: s.mo.id }), /--owner names someone other than the studio's owner/);
});

test('studio deploy: --owner that disagrees with studio.json’s live owner is refused before anything changes', async () => {
  const s = await beforeOwners();
  await stopped(
    s,
    { owner: s.mo.id },
    /^--owner names someone other than the studio's owner; nothing was deployed\.$/,
  );
  assert.deepEqual((await s.ends(s.mo.id)) !== null, true);
});

test('studio deploy: a studio with no live Studio person stops and says so', async () => {
  const s = await beforeOwners();
  for (const id of [s.ed, s.mo.id, s.sam.id]) await s.review.revoke(STUDIO_SITE, s.keys, id);
  const detail = await stopped(
    s,
    {},
    /^The studio has no Studio people, so no one can be its owner; nothing was deployed\.$/,
  );
  assert.deepEqual(detail.people, []);
});

const DAYS_120 = 120 * 86_400_000;

test('studio deploy: a Studio person whose access has ended stays ended, is never the one live person, and --owner refuses them', async () => {
  const s = await beforeOwners();
  await s.review.revoke(STUDIO_SITE, s.keys, s.ed);
  await s.review.revoke(STUDIO_SITE, s.keys, s.sam.id);
  s.clock.at += DAYS_120;
  const ended = await s.ends(s.mo.id);
  // Mo is the one person not revoked, but their access ended: no one is left to own the studio.
  await stopped(
    s,
    {},
    /^The studio has no Studio people, so no one can be its owner; nothing was deployed\.$/,
  );
  await stopped(
    s,
    { owner: s.mo.id },
    /^--owner .* is not the id or the name of a Studio person who still has access/,
  );
  assert.equal(await s.ends(s.mo.id), ended);
  assert.equal(await s.review.sessionPerson(STUDIO_SITE, s.mo.id, 0), null);
});

test('studio deploy names whose end dates it cleared, and leaves one already ended', async () => {
  const s = await beforeOwners();
  s.clock.at += DAYS_120;
  const ended = await s.ends(s.mo.id);
  const out = (await s.deploy()).owner as Record<string, unknown>;
  assert.deepEqual(out.cleared, [{ id: s.sam.id, name: 'Sam' }]);
  assert.equal(await s.ends(s.mo.id), ended);
  assert.equal(await s.ends(s.sam.id), null);
});

test('studio deploy: an owner revoked since is chosen again by the same order, and the answer says who from and who to', async () => {
  const s = await beforeOwners();
  await s.deploy();
  await s.review.revoke(STUDIO_SITE, s.keys, s.ed);
  // Two people left and studio.json names the revoked owner: stop and list them.
  await assert.rejects(s.deploy(), (e: unknown) => {
    assert.match((e as Error).message, /^The studio has 2 Studio people and none of them is its owner yet/);
    assert.deepEqual(
      ((e as { detail: { people: { id: string }[] } }).detail.people.map((p) => p.id) as string[]).sort(),
      [s.mo.id, s.sam.id].sort(),
    );
    return true;
  });
  const out = (await s.deploy({ owner: s.mo.id })).owner as Record<string, unknown>;
  assert.deepEqual(
    [out.id, out.name, out.state, out.from],
    [s.mo.id, 'Mo', 'changed', { id: s.ed, name: 'Ed Example' }],
  );
  assert.equal(await s.review.role(s.mo), 'owner');
  // A live owner is kept again, and a different --owner is refused as before.
  assert.equal(((await s.deploy()).owner as Record<string, unknown>).state, 'kept');
  await assert.rejects(s.deploy({ owner: s.sam.id }), /--owner names someone other than the studio's owner/);
  // The owner revoked with one live person left: that one, with no flag.
  await s.review.revoke(STUDIO_SITE, s.keys, s.mo.id);
  const next = (await s.deploy()).owner as Record<string, unknown>;
  assert.deepEqual([next.id, next.state, next.from], [s.sam.id, 'changed', { id: s.mo.id, name: 'Mo' }]);
});

test('studio deploy: a store that fails after it opened is reported as waiting, and the deploy goes on; the next one finishes', async () => {
  const s = await beforeOwners();
  const plain = s.deps.store;
  s.deps.store = (studio) => ({
    ...plain(studio),
    hgetall: async () => {
      throw new Error('write CONNECTION_CLOSED');
    },
  });
  const out = await s.deploy();
  assert.match(String(out.deployment), /^dpl_new/);
  const owner = out.owner as Record<string, string>;
  assert.deepEqual([owner.state, owner.error], ['waiting', 'write CONNECTION_CLOSED']);
  assert.match(owner.fix, /run design-hub studio deploy --studio north again/);
  assert.equal(await s.review.owner(s.keys), null);
  s.deps.store = plain;
  assert.equal(((await s.deploy()).owner as Record<string, unknown>).state, 'set');
});

test('studio deploy --owner takes a name only one Studio person has, as create takes it; otherwise it lists them with their ids', async () => {
  const s = await beforeOwners();
  await s.review.revoke(STUDIO_SITE, s.keys, s.ed);
  await s.review.addPerson(STUDIO_SITE, s.keys, { name: 'Sam', kind: 'studio' });
  const twice = await stopped(
    s,
    { owner: 'Sam' },
    /^More than one Studio person is called Sam; nothing was deployed\.$/,
  );
  assert.ok((twice.people as { id: string }[]).some((p) => p.id === s.sam.id));
  const none = await stopped(
    s,
    { owner: 'Ed Example' },
    /^--owner Ed Example is not the id or the name of a Studio person who still has access; nothing was deployed\.$/,
  );
  assert.deepEqual((none.people as { id: string; name: string }[]).map((p) => p.name).sort(), [
    'Mo',
    'Sam',
    'Sam',
  ]);
  assert.match(String(none.fix), /--owner <id>/);
  const out = (await s.deploy({ owner: 'Mo' })).owner as Record<string, unknown>;
  assert.deepEqual([out.id, out.state], [s.mo.id, 'set']);
});

test('studio deploy --owner with the live owner’s name is the owner, not someone else', async () => {
  const s = await beforeOwners();
  const out = (await s.deploy({ owner: 'Ed Example' })).owner as Record<string, unknown>;
  assert.deepEqual([out.id, out.state], [s.ed, 'set']);
});

test('studio deploy records the team’s plan, never asked: paid lifts the file budget, and a plan read that fails counts as free', async () => {
  const { deps, fake, kv } = await created();
  const deploy = () => run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps);
  const plan = () => kv.hget(keyOf('studio', 'settings'), 'plan');
  // studio create read it too: a free team.
  assert.equal(await plan(), 'free');
  fake.plan = 'paid';
  assert.deepEqual((await deploy()).plan, { plan: 'paid', read: 'team' });
  assert.equal(await plan(), 'paid');
  // The read fails (signed out, the API down): free is recorded, the deploy is done, and it says why.
  fake.plan = new Error('not signed in');
  const failed = await deploy();
  assert.match(String(failed.deployment), /^dpl_new/);
  const said = failed.plan as Record<string, string>;
  assert.deepEqual([said.plan, said.read], ['free', 'failed']);
  assert.equal(
    said.error,
    'Reading the team’s plan failed: not signed in. The studio counts as free, so the file budget is on. Shares may send 1,800 files in 32 days.',
  );
  assert.match(said.fix, /sign in to Vercel as someone whose role on the team can see its plan/);
  assert.match(said.fix, /design-hub studio deploy --studio north again/);
  assert.equal(await plan(), 'free');
});

test('a team plan read is free only on Hobby: Pro, Enterprise and any plan name Vercel adds count as paid', () => {
  assert.equal(planOf('hobby'), 'free');
  for (const name of ['pro', 'enterprise', 'pro_trial', 'flex']) assert.equal(planOf(name), 'paid', name);
});
