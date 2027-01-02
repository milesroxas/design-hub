/// <reference types="node" />
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { composerDir, isOwnPage, readPage, savedIn, writeFile, writePage } from './composer.ts';

const root = mkdtempSync(join(tmpdir(), 'hub-composer-'));
after(() => rmSync(root, { recursive: true, force: true }));
const dir = join(root, 'prototypes', 'pages');
mkdirSync(dir, { recursive: true });
mkdirSync(join(root, 'prototypes', 'other'));
writeFileSync(join(dir, 'composer.json'), '{}');

const composition = (title: string) =>
  JSON.stringify({
    format: 'composer/1',
    page: { collection: 'pages', id: 1, title },
    takes: [{ id: 'a', name: 'Take A', data: {}, base: null }],
    active: 'a',
    files: {},
  });
const hash = (answer: { body: unknown }) => (answer.body as { hash: string }).hash;

test('answers only for a prototype that is a composer', () => {
  assert.equal(composerDir(root, 'pages'), dir);
  for (const slug of ['other', '..', '../prototypes/pages', null])
    assert.equal(composerDir(root, slug), null);
});

test('keeps a page, and never writes over one that changed since it was read', () => {
  const first = writePage(dir, 'pages-1', composition('One'), '');
  assert.equal(first.status, 200);
  assert.equal(hash(readPage(dir, 'pages-1')), hash(first));
  const second = writePage(dir, 'pages-1', composition('Two'), hash(first));
  assert.equal(second.status, 200);
  assert.equal(writePage(dir, 'pages-1', composition('Three'), hash(first)).status, 409);
  assert.deepEqual(
    savedIn(dir).map(({ key, title }) => [key, title]),
    [['pages-1', 'Two']],
  );
});

test('refuses a name that leaves the folder, and what is no composition', () => {
  assert.equal(writePage(dir, '../pages-1', composition('One'), '').status, 400);
  assert.equal(writePage(dir, 'pages-2', '{}', '').status, 400);
  assert.equal(readPage(dir, '../composer').status, 404);
  assert.equal(existsSync(join(dir, 'pages-1.json')), false);
});

test('keeps pictures and videos only, and each name once', () => {
  assert.equal(writeFile(dir, 'shot.png', Buffer.from('a')).status, 200);
  assert.equal(writeFile(dir, 'shot.png', Buffer.from('a')).status, 200);
  assert.equal(writeFile(dir, 'shot.png', Buffer.from('b')).status, 409);
  for (const name of ['page.html', '../shot.png', 'a/b.png'])
    assert.equal(writeFile(dir, name, Buffer.from('a')).status, 400);
});

test('another site open in the same browser is refused', () => {
  assert.equal(isOwnPage({ 'sec-fetch-site': 'same-origin' }), true);
  for (const site of ['same-site', 'cross-site', 'none'])
    assert.equal(isOwnPage({ 'sec-fetch-site': site }), false);
  assert.equal(isOwnPage({ host: 'localhost:3001', origin: 'http://localhost:3000' }), false);
  assert.equal(isOwnPage({ host: 'localhost:3001', origin: 'http://localhost:3001' }), true);
});
