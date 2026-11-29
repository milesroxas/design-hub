import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { memoryFiles } from '../core/files.ts';
import { createReview } from '../core/review/service.ts';
import { memoryKV } from '../core/review/store.ts';
import { localStudio } from './local.ts';
import { newBuildId, publishBuild, seedStudio } from './seed.ts';

/** A studio folder with two built projects in it. */
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'dh-seed-'));
  for (const name of ['north', 'south']) {
    mkdirSync(join(dir, name, 'assets'), { recursive: true });
    writeFileSync(join(dir, name, 'index.html'), `<p>${name}</p>`);
    writeFileSync(join(dir, name, 'assets', 'app.js'), `console.log('${name}')`);
  }
  return dir;
}

test('a build id is random and never a counter', () => {
  const ids = new Set(Array.from({ length: 50 }, newBuildId));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[a-f0-9]{20}$/);
});

test('a build is uploaded whole, then the project points at it', async () => {
  const dir = folder();
  try {
    const review = createReview(memoryKV());
    const files = memoryFiles();
    const actor = localStudio('seed', 'Seed');
    await review.addClient(actor, { slug: 'acme', host: 'acme.studio.test', name: 'Acme' });
    await review.addProject({ client: 'acme' }, actor, { slug: 'rebrand', name: 'Rebrand' });
    const scope = { client: 'acme', project: 'rebrand' };
    const build = await publishBuild({ review, files, actor }, scope, join(dir, 'north'), 'n'.repeat(16));
    assert.equal(build, 'n'.repeat(16));
    assert.deepEqual(await files.list('c/acme/rebrand/'), [
      `c/acme/rebrand/${build}/assets/app.js`,
      `c/acme/rebrand/${build}/index.html`,
    ]);
    assert.equal((await files.get(`c/acme/rebrand/${build}/index.html`))?.type, 'text/html; charset=utf-8');
    assert.equal((await review.projectOf(scope))?.build, build);
    // A failed upload never moves the pointer.
    await assert.rejects(publishBuild({ review, files, actor }, scope, join(dir, 'north'), build));
    await assert.rejects(publishBuild({ review, files, actor }, scope, join(dir, 'missing')));
    assert.equal((await review.projectOf(scope))?.build, build);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a seed sets up each client with its host, a project, a build and a first link for a Client and for Studio', async () => {
  const dir = folder();
  try {
    const review = createReview(memoryKV());
    const files = memoryFiles();
    const seeded = await seedStudio(
      { review, files, actor: localStudio('seed', 'Seed') },
      {
        apex: 'studio.test',
        studio: { name: 'Ed', team: 'Studio' },
        clients: [
          {
            slug: 'north',
            name: 'North',
            person: { name: 'Rae', team: 'North' },
            project: { slug: 'rebrand', name: 'Rebrand', dist: 'north' },
          },
          {
            slug: 'south',
            name: 'South',
            host: 'pelican.studio.test',
            person: { name: 'Bea', team: 'South' },
            project: { slug: 'launch', name: 'Launch', dist: 'south' },
          },
        ],
      },
      dir,
    );
    assert.deepEqual(
      seeded.map((s) => [s.client, s.host, s.project]),
      [
        ['north', 'north.studio.test', '/rebrand/'],
        ['south', 'pelican.studio.test', '/launch/'],
      ],
    );
    for (const s of seeded) {
      assert.match(s.links.client, new RegExp(`^https://${s.host}/invite/[\\w-]{43}$`));
      assert.match(s.links.studio, new RegExp(`^https://${s.host}/invite/[\\w-]{43}$`));
      assert.equal((await review.clientOfHost(s.host))?.slug, s.client);
    }
    const token = (link: string) => link.split('/').at(-1) ?? '';
    const [north, south] = seeded;
    assert.equal((await review.peekLink({ client: 'north' }, token(north.links.client)))?.name, 'Rae');
    assert.equal(await review.peekLink({ client: 'north' }, token(south.links.client)), null);
    const ed = await review.peekLink({ client: 'south' }, token(south.links.studio));
    assert.equal(ed?.kind, 'studio');
    assert.equal((await review.peekLink({ client: 'north' }, token(north.links.studio)))?.id, ed?.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
