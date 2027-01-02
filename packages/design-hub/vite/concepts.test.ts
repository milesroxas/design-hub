import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { doConcept, readConceptDo } from './concepts.ts';

test('a request is read only as something the app asks of a concept', () => {
  const read = (ask: unknown) => readConceptDo(JSON.stringify(ask));
  const quiet = { prototype: 'page', name: 'quiet' };
  for (const ask of [
    { prototype: 'page', do: 'list' },
    { ...quiet, do: 'make', title: 'Quiet', from: 'loud' },
    { ...quiet, do: 'rename', title: 'Quieter' },
    { ...quiet, do: 'use' },
  ])
    assert.deepEqual(read(ask), ask);
  for (const ask of [
    null,
    'x',
    { do: 'list' },
    { prototype: '../etc', do: 'list' },
    { ...quiet, do: 'toString' },
    { ...quiet, do: 'make' },
    { ...quiet, do: 'make', title: 'Quiet', from: '../x' },
    { prototype: 'page', do: 'use' },
    { prototype: 'page', name: '../quiet', do: 'remove' },
  ])
    assert.equal(read(ask), null, JSON.stringify(ask));
  assert.equal(readConceptDo('not json'), null);
});

test('what is done answers with the concepts there are, and a refusal in words', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dh-concept-do-'));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, 'prototypes/page'), { recursive: true });
  writeFileSync(join(root, 'prototypes/page/README.md'), '---\ntitle: Page\nkind: sprint\n---\n');
  writeFileSync(join(root, 'prototypes/page/index.tsx'), 'export default () => null;');
  const quiet = { prototype: 'page', name: 'quiet' };
  const made = doConcept(root, { ...quiet, do: 'make', title: 'Quiet' });
  assert.deepEqual(made, {
    ok: true,
    concepts: [{ name: 'quiet', title: 'Quiet', behind: false }],
    files: [],
  });
  assert.equal(doConcept(root, { ...quiet, do: 'make', title: 'Quiet' }).ok, false, 'a name is taken once');
  const explored = doConcept(root, { ...quiet, do: 'explore' });
  assert.ok(explored.ok && explored.made === 'page-quiet' && explored.concepts.length === 0);
});
