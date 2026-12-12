// Every way into a studio's store from its folder checks the database's mark,
// `studio create` first, and `people`, which there acts on the studio's own
// people; `comments`, whose place is a linked project, never opens a store
// from a studio folder at all.
// ROOT is fixed when paths.ts loads, so this file runs in the studio folder
// it makes, and every module that reads ROOT is imported once that folder is
// named.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { keyOf } from '../core/review/store.ts';
import { fakeUpstash } from '../server/stores/fake-upstash.ts';

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
const dir = join(tmp('parent'), 'south');
process.env.DESIGN_HUB_ROOT = dir;

// Two databases on the team, one per studio, each an Upstash of its own; every write to north's is kept.
const URLS = { 'north-review': 'https://kv-north.test', 'south-review': 'https://kv-south.test' };
const upstash = { [URLS['north-review']]: fakeUpstash(), [URLS['south-review']]: fakeUpstash() };
const READS = new Set(['HGET', 'HGETALL', 'SMEMBERS', 'SCAN']);
const northWrites: string[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const [cmd, key] = JSON.parse(String(init?.body)) as string[];
  if (url === URLS['north-review'] && !READS.has(cmd)) northWrites.push(`${cmd} ${key}`);
  return upstash[url](url, init);
}) as typeof fetch;

const { readEnv, removeEnv, writeEnv } = await import('../server/env.ts');
const { localStudio } = await import('../server/local.ts');
const { claimDatabase } = await import('../server/mark.ts');
const { storeConfig, upstashKV } = await import('../server/stores/upstash.ts');
const { createReview } = await import('../core/review/service.ts');
const { fakeDeps, noMac } = await import('./lib/fake-host.ts');
const { readStudio } = await import('./lib/studios.ts');
const people = await import('./people.ts');
const comments = await import('./comments.ts');
const studio = await import('./studio.ts');

const all = Object.fromEntries(Object.keys(studio.spec.flags).map((k) => [k, undefined]));
type CreateFlags = Parameters<typeof studio.run>[0]['flags'];

/** South's machine: its own home and team, with both databases on the team to connect by name. */
function south() {
  const f = fakeDeps(tmp('home'));
  f.deps.store = (s) => {
    const config = storeConfig(readEnv(s.dir));
    if (!config) throw new Error('no store in .env');
    return upstashKV(config);
  };
  // The site's gate reads the database the folder names, so the studio host's proof is answered from it.
  f.fake.gate = async (_host, ask) =>
    createReview(f.deps.store({ dir } as Parameters<typeof f.deps.store>[0])).studioProofAnswer(ask);
  f.fake.host.provisionDatabase = async (_kind, name) => {
    f.fake.calls.push(`provisionDatabase ${name}`);
    if (f.fake.env.has('KV_REST_API_URL')) return 'kept';
    f.fake.env.set('KV_REST_API_URL', URLS[name as keyof typeof URLS]);
    f.fake.env.set('KV_REST_API_TOKEN', `token-${name}`);
    return 'connected';
  };
  const create = (database: string) =>
    studio.run(
      {
        positionals: ['create'],
        flags: {
          ...all,
          region: 'iad1',
          dir,
          slug: 'south',
          apex: 'south.example',
          name: 'South Studio',
          owner: 'Sam Example',
          team: 'one-team',
          dns: 'vercel',
          database,
        } as CreateFlags,
      },
      f.deps,
    );
  return { ...f, create };
}

/** people add, run in south's folder on south's machine: a Studio person of the studio's own. */
const addStudioPerson = (deps: ReturnType<typeof south>['deps']) =>
  people.run(
    {
      positionals: ['add'],
      flags: {
        name: 'Pat Example',
        team: 'South Studio',
        kind: undefined,
        access: undefined,
        email: undefined,
        github: undefined,
        clear: false,
        'no-mail': false,
        copy: false,
        studio: undefined,
        local: false,
      },
    },
    { ...deps, root: dir, mac: noMac() },
  );
const summary = () => comments.main({ positionals: ['summary'], flags: { all: false, local: false } });
const notSouths = (e: Error & { detail?: Record<string, unknown> }) => {
  assert.match(e.message, /another studio's; nothing was (written to it|changed)/);
  assert.equal(e.detail?.code, 'database_not_this_studios');
  return true;
};
const aStudioFolder = (e: Error & { detail?: Record<string, unknown> }) => {
  assert.match(e.message, /This is a studio folder/);
  assert.equal(e.detail?.code, 'studio_folder');
  return true;
};

test('a create refused another studio’s database keeps none of it, and nothing in the folder reaches it after', async () => {
  // North: its database marked as its own, its owner, its client.
  const northKV = upstashKV({ url: URLS['north-review'], token: 'token-north-review' });
  const NORTH = {
    dir: '/studios/north',
    config: {
      id: 'a'.repeat(32),
      slug: 'north',
      owner: null,
      vercel: { team: 'one-team', project: 'north' },
    },
  };
  assert.equal(await claimDatabase(northKV, NORTH), 'claimed');
  const north = createReview(northKV);
  const owner = await north.addStudioPerson(localStudio('cli', 'CLI'), { name: 'Nora', team: 'North' });
  await north.addClient(localStudio('cli', 'CLI'), {
    slug: 'acme',
    host: 'acme.north.example',
    name: 'Acme',
  });
  northWrites.length = 0;

  // South's create, given north's database: refused, disconnected again, and its credentials out of .env.
  const s = south();
  await assert.rejects(s.create('north-review'), (e: Error & { detail?: Record<string, unknown> }) => {
    notSouths(e);
    assert.match(String(e.detail?.fix), /disconnected from project south and its credentials taken out of/);
    return true;
  });
  assert.ok(s.fake.calls.includes('disconnectDatabase north-review'));
  assert.equal(s.fake.env.has('KV_REST_API_URL'), false);
  const env = readEnv(dir);
  for (const name of ['KV_REST_API_URL', 'KV_REST_API_TOKEN']) assert.equal(env[name], undefined, name);
  assert.ok(env.GATE_SECRET);
  assert.equal(readStudio(dir).owner, null);

  // North's credentials back in the folder, as a create before this check left them or a copy by hand:
  // people there checks the mark and is refused, and comments opens no store, so nothing is written.
  writeEnv(dir, { KV_REST_API_URL: URLS['north-review'], KV_REST_API_TOKEN: 'token-north-review' });
  await assert.rejects(addStudioPerson(s.deps), notSouths);
  await assert.rejects(summary(), aStudioFolder);
  assert.deepEqual(northWrites, []);
  assert.deepEqual(Object.keys(await northKV.hgetall(keyOf('studio', 'people'))), [owner.id]);
  assert.deepEqual(Object.keys(await northKV.hgetall(keyOf('studio', 'clients'))), ['acme']);

  // Run again with a database of its own, the create claims it; comments still opens no store here, and
  // people adds a Studio person to south's own, with their link on south's studio host.
  removeEnv(dir, ['KV_REST_API_URL', 'KV_REST_API_TOKEN']);
  const again = await s.create('south-review');
  assert.equal(again.mark, 'claimed');
  assert.equal(readEnv(dir).KV_REST_API_URL, URLS['south-review']);
  await assert.rejects(summary(), aStudioFolder);
  const pat = await addStudioPerson(s.deps);
  assert.match(String(pat.link), /^https:\/\/studio\.south\.example\/invite\/[\w-]{43}$/);
  assert.deepEqual(pat.studio, { studio: 'south', host: 'studio.south.example' });
  const southKV = upstashKV({ url: URLS['south-review'], token: 'token-south-review' });
  assert.equal(Object.keys(await southKV.hgetall(keyOf('studio', 'people'))).length, 2);
  assert.deepEqual(northWrites, []);
});
