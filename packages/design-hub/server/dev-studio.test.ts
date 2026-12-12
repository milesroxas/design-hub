import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { INTERNAL_SPACE } from '../core/review/model.ts';
import { createReview } from '../core/review/service.ts';
import { memoryKV } from '../core/review/store.ts';
import {
  devHandoffTarget,
  devProjectPath,
  devSiteOf,
  devStudioStore,
  SAMPLE_CLIENTS,
  SAMPLE_STUDIO_PEOPLE,
  seedDevStudio,
} from './dev-studio.ts';
import { localStudio } from './local.ts';

test('the page that asks names the dev site: the studio hub, a client hub, or the project', () => {
  assert.deepEqual(devSiteOf('http://localhost:3106/_studio/'), { studio: true });
  assert.deepEqual(devSiteOf('http://localhost:3106/_studio/#/people'), { studio: true });
  assert.deepEqual(devSiteOf('http://localhost:3106/_clients/acme/'), { client: 'acme' });
  assert.equal(devSiteOf('http://localhost:3106/'), null);
  assert.equal(devSiteOf('http://localhost:3106/sample-list/'), null);
  assert.equal(devSiteOf('http://localhost:3106/_clients/'), null);
  assert.equal(devSiteOf('http://localhost:3106/_clients/acme/portal/'), null);
  assert.equal(devSiteOf('http://localhost:3106/_clients/acme/portal/sample-list/'), null);
  assert.equal(devSiteOf(undefined), null);
  assert.equal(devSiteOf('not a url'), null);
});

test('a request below a project’s dev base is the project’s own path', () => {
  assert.deepEqual(devProjectPath('/_clients/acme/portal/'), { path: '/' });
  assert.deepEqual(devProjectPath('/_clients/acme/portal/sample-list/?v=2'), { path: '/sample-list/?v=2' });
  assert.deepEqual(devProjectPath('/_clients/acme/portal/api/review?op=me'), { path: '/api/review?op=me' });
  assert.deepEqual(devProjectPath('/_clients/acme/portal'), { redirect: '/_clients/acme/portal/' });
  assert.equal(devProjectPath('/_clients/acme/'), null);
  assert.equal(devProjectPath('/_studio/'), null);
  assert.equal(devProjectPath('/sample-list/'), null);
});

test('Open lands on the client’s dev hub, and a project on its index below the client’s', () => {
  assert.equal(devHandoffTarget(new URLSearchParams('client=acme')), '/_clients/acme/');
  assert.equal(
    devHandoffTarget(new URLSearchParams('client=acme&project=driver-app')),
    '/_clients/acme/driver-app/',
  );
  assert.equal(
    devHandoffTarget(new URLSearchParams('client=acme&project=driver-app&prototype=checkout')),
    '/_clients/acme/driver-app/checkout/',
  );
  assert.equal(devHandoffTarget(new URLSearchParams('client=../x')), '/_studio/');
});

test('the dev studio fills an empty store once, with every sample', async () => {
  const review = createReview(memoryKV());
  const actor = localStudio();
  await seedDevStudio(review, actor);
  await seedDevStudio(review, actor);
  const clients = await review.listClients(actor);
  assert.deepEqual(clients.map((c) => c.client.slug).sort(), SAMPLE_CLIENTS.map((c) => c.slug).sort());
  for (const sample of SAMPLE_CLIENTS) {
    const found = clients.find((c) => c.client.slug === sample.slug);
    assert.equal(found?.client.provenAt !== null, sample.proven, sample.slug);
    const built = found?.projects.filter((p) => p.build !== null).map((p) => p.slug) ?? [];
    assert.deepEqual(
      built.sort(),
      sample.projects
        .filter((p) => p.built)
        .map((p) => p.slug)
        .sort(),
    );
    // The internal space has no people of its own to list (internal.md, I5).
    if (!sample.proven || sample.slug === INTERNAL_SPACE) continue;
    const people = await review.listPeople({ client: sample.slug }, actor);
    assert.deepEqual(
      people
        .filter((p) => p.client !== null)
        .map((p) => p.name)
        .sort(),
      sample.people.map((p) => p.name).sort(),
    );
  }
  const studio = await review.listPeople('studio', actor);
  for (const p of SAMPLE_STUDIO_PEOPLE)
    assert.ok(
      studio.some((s) => s.name === p.name),
      p.name,
    );
});

test('the dev studio keeps its own store, never the project’s studio link', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-studio-'));
  try {
    const link = `${JSON.stringify({ studio: 'acme-studio', id: 'x', client: 'acme', project: 'portal' })}\n`;
    writeFileSync(join(dir, 'studio.json'), link);
    assert.equal(devStudioStore(dir), join(dir, 'dev-studio.json'));
    assert.equal(readFileSync(join(dir, 'studio.json'), 'utf8'), link);

    // A store an earlier version left in studio.json moves to its own file.
    rmSync(join(dir, 'studio.json'));
    writeFileSync(join(dir, 'studio.json'), JSON.stringify({ hashes: {}, sets: {} }));
    devStudioStore(dir);
    assert.equal(existsSync(join(dir, 'studio.json')), false);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'dev-studio.json'), 'utf8')), {
      hashes: {},
      sets: {},
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the pointer moves without a claim only in dev and test setups: no file a deployed site or a Mac runs calls startBuild or setBuild', () => {
  const here = join(import.meta.dirname, '..');
  const sources = (dir: string): string[] =>
    readdirSync(join(here, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
    });
  const all = ['core', 'server', 'vercel', 'scripts', 'vite', 'shell', 'templates'].flatMap(sources);
  const calling = all.filter((path) =>
    /\.(?:startBuild|setBuild)\(/.test(readFileSync(join(here, path), 'utf8')),
  );
  assert.deepEqual(calling, ['server/dev-studio.ts']);
  // Only the Vite plugin, which runs `design-hub dev`, loads the dev studio.
  const loading = all.filter((path) =>
    /from '[./]*(?:server\/)?dev-studio\.ts'/.test(readFileSync(join(here, path), 'utf8')),
  );
  assert.deepEqual(loading, ['vite/plugin.ts']);
});
