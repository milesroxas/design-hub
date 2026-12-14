import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { removeSamples } from './tracks.ts';

test('only the samples of dropped tracks go, and only when they exist', () => {
  const root = mkdtempSync(join(tmpdir(), 'dh-tracks-'));
  try {
    const prototypes = join(root, 'prototypes');
    const docs = join(root, 'docs');
    for (const slug of ['sample-list', 'sample-page', 'mine']) {
      mkdirSync(join(prototypes, slug), { recursive: true });
      writeFileSync(join(prototypes, slug, 'README.md'), '');
    }
    mkdirSync(join(docs, 'sprints', 'sample'), { recursive: true });
    mkdirSync(join(docs, 'sprints', 'sample-site'), { recursive: true });

    assert.deepEqual(removeSamples(['website'], prototypes, docs, root), [
      'prototypes/sample-list/',
      'docs/sprints/sample/',
    ]);
    assert.equal(existsSync(join(prototypes, 'sample-page')), true);
    assert.equal(existsSync(join(prototypes, 'mine')), true);
    assert.equal(existsSync(join(docs, 'sprints', 'sample-site')), true);
    assert.deepEqual(removeSamples(['website'], prototypes, docs, root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a blank start archives the kept samples and drops their walkthroughs, leaving the code', async () => {
  const { archived, hideSamples } = await import('./tracks.ts');
  const root = mkdtempSync(join(tmpdir(), 'dh-tracks-'));
  try {
    const prototypes = join(root, 'prototypes');
    const docs = join(root, 'docs');
    mkdirSync(join(prototypes, 'sample-page'), { recursive: true });
    writeFileSync(
      join(prototypes, 'sample-page', 'README.md'),
      '---\ntitle: Page\nstatus: exploring\n---\n\n# Page\n',
    );
    writeFileSync(join(prototypes, 'sample-page', 'index.tsx'), 'export default 1;');
    mkdirSync(join(docs, 'sprints', 'sample-site'), { recursive: true });

    assert.deepEqual(hideSamples(['website', 'brand'], prototypes, docs), ['sample-page']);
    assert.equal(
      readFileSync(join(prototypes, 'sample-page', 'README.md'), 'utf8'),
      '---\ntitle: Page\nstatus: archived\n---\n\n# Page\n',
    );
    assert.equal(existsSync(join(prototypes, 'sample-page', 'index.tsx')), true);
    assert.equal(existsSync(join(docs, 'sprints', 'sample-site')), false);
    assert.equal(archived('# No frontmatter\n'), '# No frontmatter\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
