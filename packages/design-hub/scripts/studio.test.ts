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
import { keyOf } from '../core/review/store.ts';
import { readEnv } from '../server/env.ts';
import type { Args } from './lib/cli.ts';
import { fakeDeps } from './lib/fake-host.ts';
import { vercelHost } from './lib/host.ts';
import { openReview } from './lib/studio-deps.ts';
import { readStudio } from './lib/studios.ts';
import type { Run } from './lib/vercel.ts';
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
  assert.deepEqual(fake.calls.slice(0, 11), [
    'pnpm install --no-frozen-lockfile',
    'pnpm run build',
    'link true',
    'hasEnv GATE_SECRET',
    'setSecret GATE_SECRET',
    'provisionDatabase',
    'provisionFiles iad1',
    'pullEnv KV_REST_API_URL,KV_REST_API_TOKEN,BLOB_READ_WRITE_TOKEN',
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
  // Nothing printed holds a secret or an address that is not the studio's own.
  const printed = JSON.stringify(out);
  for (const value of secrets(dir)) assert.equal(printed.includes(value), false);
  assert.doesNotMatch(printed, /vercel\.app|https:/);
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
  for (const other of [{ team: 'other-team' }, { apex: 'example.net' }, { slug: 'south' }, { dns: 'manual' }])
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

test('a studio made before ids is refused by every command until studio create run again adopts its own database', async () => {
  const first = await created();
  const owner = readStudio(first.dir).owner;
  // As such a studio is: no id in studio.json, and its database holding its owner and no mark.
  const { id, ...before } = readStudio(first.dir);
  writeFileSync(join(first.dir, 'studio.json'), JSON.stringify(before));
  await first.kv.del(keyOf('studio', 'mark'));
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
  const { dir, out, fake } = await created({ dns: 'cloudflare', zone, 'cloudflare-token-file': tokenFile });
  assert.equal(readEnv(dir).CLOUDFLARE_API_TOKEN, token);
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.env$/m);
  assert.deepEqual(readStudio(dir).dns, { provider: 'cloudflare', mode: 'per-host', zone });
  assert.equal(JSON.stringify(out).includes(token), false);
  // No wildcard: each client's host gets its own record.
  assert.equal(
    fake.calls.some((c) => c.startsWith('addDomain')),
    false,
  );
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
  assert.deepEqual(f.fake.calls.slice(0, 9), [
    'pnpm install --no-frozen-lockfile',
    'pnpm run build',
    'link true',
    'setSecret GATE_SECRET',
    'provisionDatabase hub-e2e-review',
    'provisionFiles iad1',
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

test('studio deploy acts on the studio it is named, or the folder it runs in, and leaves no older deployment', async () => {
  const { dir, deps, fake } = await created();
  const out = await run({ positionals: ['deploy'], flags: flags({ studio: 'north' }) }, deps);
  const version = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
  assert.deepEqual(out, { studio: 'north', package: version, deployment: 'dpl_new2', removed: ['dpl_new1'] });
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
    { studio: 'north', package: undefined, deployment: 'dpl_north1', removed: ['dpl_live'] },
  );
  assert.deepEqual(team.deployments, { north: ['dpl_north1'] });
});
