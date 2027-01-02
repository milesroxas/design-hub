import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { conceptIn, conceptName, conceptOfFolder } from '../core/concepts.ts';
import {
  adoptConcept,
  conceptsOf,
  exploreConcept,
  makeConcept,
  removeConcept,
  renameConcept,
} from './concepts.ts';

const README =
  '---\ntitle: Sample page\nkind: sprint\nstatus: presented\npresented: 2026-12-01\n---\n\n# Sample page\n\nAt /sample-page/.\n';

function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'dh-concepts-'));
  t.after(() => rmSync(root, { recursive: true }));
  const put = (file: string, text: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  put('prototypes/sample-page/README.md', README);
  put('prototypes/sample-page/index.tsx', 'export default () => null;');
  put('prototypes/sample-page/styles.css', '.a { color: red; }');
  put('prototypes/sample-page/media/one.svg', '<svg/>');
  return { root, put, read: (file: string) => readFileSync(join(root, file), 'utf8') };
}

test('a folder names its prototype and concept, and an address its concept', () => {
  assert.deepEqual(conceptOfFolder('sample-page--lead-story'), {
    prototype: 'sample-page',
    name: 'lead-story',
  });
  for (const bad of ['sample-page', 'a--b--c', '--b', 'a--', 'assets--b', 'a--B'])
    assert.equal(conceptOfFolder(bad), null, bad);
  assert.equal(conceptIn('?v=2&concept=lead-story'), 'lead-story');
  for (const bad of ['', '?concept=', '?concept=../x', '?concept=a--b'])
    assert.equal(conceptIn(bad), null, bad);
  assert.equal(conceptName(' Lead story, again! '), 'lead-story-again');
});

test('a concept takes the prototype’s place, and the prototype’s README and every other file stay', (t) => {
  const { root, put, read } = project(t);
  makeConcept(root, 'sample-page', { title: 'Lead story' });
  put('concepts/sample-page--lead-story/styles.css', '.a { color: blue; }');
  put('concepts/sample-page--lead-story/new/part.tsx', 'export {};');
  put('concepts/sample-page--lead-story/README.md', 'changed');
  rmSync(join(root, 'concepts/sample-page--lead-story/media/one.svg'));
  assert.match(read('prototypes/sample-page/styles.css'), /red/, 'the prototype is as it was');
  assert.deepEqual(conceptsOf(root, 'sample-page'), [
    { name: 'lead-story', title: 'Lead story', behind: false },
  ]);

  const files = adoptConcept(root, 'sample-page', 'lead-story');
  assert.match(read('prototypes/sample-page/styles.css'), /blue/);
  assert.ok(existsSync(join(root, 'prototypes/sample-page/new/part.tsx')));
  assert.ok(!existsSync(join(root, 'prototypes/sample-page/media/one.svg')));
  assert.equal(read('prototypes/sample-page/README.md'), README);
  assert.ok(
    files.includes('prototypes/sample-page/styles.css') &&
      !files.includes('prototypes/sample-page/index.tsx'),
  );
  assert.deepEqual(conceptsOf(root, 'sample-page'), []);
});

test('a concept is never written over work that came after it, whatever it was copied from', (t) => {
  const { root, put, read } = project(t);
  makeConcept(root, 'sample-page', { title: 'One' });
  put('prototypes/sample-page/README.md', `${README}More.\n`);
  assert.equal(conceptsOf(root, 'sample-page')[0].behind, false, 'its README is no design');
  put('prototypes/sample-page/styles.css', '.a { color: green; }');
  makeConcept(root, 'sample-page', { title: 'Two', from: 'one' });
  for (const name of ['one', 'two'])
    assert.throws(() => adoptConcept(root, 'sample-page', name), /changed after.*styles\.css/);
  assert.match(read('prototypes/sample-page/styles.css'), /green/);
  put('concepts/sample-page--one/concept.json', '{ half');
  assert.equal(conceptsOf(root, 'sample-page')[0].behind, true, 'a note that does not read is not trusted');
});

test('an exploration is a prototype of its own, and never a second primary', (t) => {
  const { root, put, read } = project(t);
  put('prototypes/sample-page-index/README.md', README);
  makeConcept(root, 'sample-page', { title: 'Index' });
  const { slug } = exploreConcept(root, 'sample-page', 'index');
  assert.equal(slug, 'sample-page-index-2');
  const readme = read(`prototypes/${slug}/README.md`);
  assert.match(readme, /title: Index\nkind: alternate\nstatus: exploring\n---/);
  assert.match(readme, /At \/sample-page-index-2\//);
  assert.ok(!existsSync(join(root, `prototypes/${slug}/concept.json`)));
  assert.ok(!existsSync(join(root, 'concepts/sample-page--index')));
});

test('a concept is renamed and removed by its name, and nothing outside concepts/ is reached', (t) => {
  const { root } = project(t);
  makeConcept(root, 'sample-page', { title: 'One' });
  assert.throws(() => makeConcept(root, 'sample-page', { title: 'One' }), /already/);
  assert.throws(() => makeConcept(root, 'sample-page', { title: '!!' }), /letter/);
  renameConcept(root, 'sample-page', 'one', 'Lead');
  assert.equal(conceptsOf(root, 'sample-page')[0].title, 'Lead');
  for (const name of ['../../prototypes/sample-page', 'none', ''])
    assert.throws(() => removeConcept(root, 'sample-page', name), /no concept/);
  assert.deepEqual(removeConcept(root, 'sample-page', 'one').length, 5);
  assert.deepEqual(conceptsOf(root, 'none'), []);
});
