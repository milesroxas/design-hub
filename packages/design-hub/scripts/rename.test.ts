import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from './rename.ts';

const README = '---\ntitle: List\nsummary: One line.\nkind: sprint\n---\n\n# List\n\n## Question\n\nWhy?\n';

function aProject() {
  const root = mkdtempSync(join(tmpdir(), 'rename-'));
  mkdirSync(join(root, 'sample-list'));
  writeFileSync(join(root, 'sample-list', 'README.md'), README);
  mkdirSync(join(root, 'bare'));
  writeFileSync(join(root, 'bare', 'README.md'), '# Bare\n');
  const run = (slug: string, title: string) => main({ positionals: [slug], flags: { title } }, root);
  return { root, run, read: () => readFileSync(join(root, 'sample-list', 'README.md'), 'utf8') };
}

test('rename changes a prototype’s title in its README and keeps the folder', () => {
  const p = aProject();
  const done = p.run('sample-list', '  Order list ');
  assert.deepEqual(
    { prototype: done.prototype, was: done.was, record: done.record, file: done.file },
    {
      prototype: { slug: 'sample-list', title: 'Order list' },
      was: 'List',
      record: 'renamed',
      file: 'prototypes/sample-list/README.md',
    },
  );
  assert.equal(
    p.read(),
    README.replace('title: List', 'title: Order list').replace('# List', '# Order list'),
  );
  assert.equal(p.run('sample-list', 'Order list').record, 'kept');
});

test('rename refuses an unknown prototype, a path, a bad title and a README without frontmatter, and writes nothing', () => {
  const p = aProject();
  for (const slug of ['none', '../sample-list', 'api'])
    assert.throws(() => p.run(slug, 'X'), /There is no prototype/);
  for (const title of ['', '   ', 'x'.repeat(81), 'a\nb'])
    assert.throws(() => p.run('sample-list', title), /cannot be a title/);
  assert.throws(() => p.run('bare', 'X'), /no frontmatter/);
  assert.equal(p.read(), README);
});
