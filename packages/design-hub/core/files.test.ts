import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrefix, clientPrefix, filePath, isBuildId, memoryFiles, typeOf } from './files.ts';

const A = { client: 'acme', project: 'rebrand' };
const BUILD = 'k3f9q2x7m1z8c4v6';

test('a file’s path is its client’s, its project’s and its build’s, from checked parts only', () => {
  assert.equal(buildPrefix(A, BUILD), `c/acme/rebrand/${BUILD}/`);
  // A client's own folder ends in a slash, so it never takes in acme-co's.
  assert.equal(clientPrefix('acme'), 'c/acme/');
  assert.ok(buildPrefix(A, BUILD).startsWith(clientPrefix('acme')));
  assert.equal(filePath(A, BUILD, ['_p', 'plan', 'entry.js']), `c/acme/rebrand/${BUILD}/_p/plan/entry.js`);
  assert.equal(filePath(A, BUILD, ['caf é.png']), `c/acme/rebrand/${BUILD}/caf é.png`);
  // The names a build emits: hashed, dotted, dashed and underscored, and what a person names an image.
  for (const name of [
    'Notice-B7Z_eR-a.css',
    'sample-social-BhnQuwv-.js',
    'geist-latin-wght-normal-BgDaEnEv.woff2',
    'logo@2x.png',
    'Q&A (v2), final+1.png',
  ])
    assert.equal(filePath(A, BUILD, ['assets', name]), `c/acme/rebrand/${BUILD}/assets/${name}`);
  const bad: [string, () => string][] = [
    ['a client that is reserved', () => buildPrefix({ client: 'studio', project: 'rebrand' }, BUILD)],
    ['a client folder for a reserved name', () => clientPrefix('www')],
    ['a client folder for no slug', () => clientPrefix('')],
    ['a client folder with a slash', () => clientPrefix('acme/../bravo')],
    ['no project', () => buildPrefix({ client: 'acme' }, BUILD)],
    ['a project with a slash', () => buildPrefix({ client: 'acme', project: 'a/b' }, BUILD)],
    ['a short build', () => buildPrefix(A, 'b1')],
    ['a build with a slash', () => buildPrefix(A, `${BUILD}/x`)],
    ['no file', () => filePath(A, BUILD, [])],
    ['a .. segment', () => filePath(A, BUILD, ['..', 'other', 'x.js'])],
    ['an empty segment', () => filePath(A, BUILD, ['assets', '', 'x.js'])],
    ['a slash in a segment', () => filePath(A, BUILD, ['a/../../b'])],
    ['a backslash', () => filePath(A, BUILD, ['a\\\\b'])],
    ['a tab a URL parser drops', () => filePath(A, BUILD, ['.\t.', 'other', 'x.js'])],
    ['a newline', () => filePath(A, BUILD, ['.\n.', 'x.js'])],
    ['a carriage return', () => filePath(A, BUILD, ['.\r.', 'x.js'])],
    ['a ? that cuts the URL', () => filePath(A, BUILD, ['x.js?y'])],
    ['a # that cuts the URL', () => filePath(A, BUILD, ['x.js#y'])],
    ['a % left in a name', () => filePath(A, BUILD, ['%2e%2e', 'x.js'])],
    ['a space at an end', () => filePath(A, BUILD, ['x.js '])],
  ];
  for (const [what, build] of bad) assert.throws(build, /Not a file path/, what);
  assert.equal(isBuildId(BUILD), true);
  for (const id of ['', 'b1', 'A'.repeat(16), 'a'.repeat(65), 7])
    assert.equal(isBuildId(id), false, String(id));
});

test('a file is stored with the type its name says', () => {
  assert.equal(typeOf('index.html'), 'text/html; charset=utf-8');
  assert.equal(typeOf('_p/x/entry.js'), 'text/javascript; charset=utf-8');
  assert.equal(typeOf('_gate/geist.WOFF2'), 'font/woff2');
  assert.equal(typeOf('assets/brand.ttf'), 'font/ttf');
  assert.equal(typeOf('assets/brand.otf'), 'font/otf');
  assert.equal(typeOf('assets/brief.pdf'), 'application/pdf');
  assert.equal(typeOf('sitemap.xml'), 'application/xml');
  assert.equal(typeOf('site.webmanifest'), 'application/manifest+json');
  assert.equal(typeOf('LICENSE'), 'application/octet-stream');
  assert.equal(typeOf('x.constructor'), 'application/octet-stream');
});

test('the in-memory store keeps what is put, never overwrites, and lists by prefix', async () => {
  const files = memoryFiles();
  const bytes = new TextEncoder().encode('hello');
  await files.put('c/acme/a/1', bytes, 'text/plain');
  await files.put('c/acme-co/a/1', bytes, 'text/plain');
  await assert.rejects(files.put('c/acme/a/1', bytes, 'text/plain'), /never overwritten/);
  assert.deepEqual(await files.get('c/acme/a/1'), { body: bytes, type: 'text/plain', size: 5 });
  assert.equal(await files.get('c/acme/a/2'), null);
  assert.deepEqual(await files.list('c/acme/'), ['c/acme/a/1']);
  await files.remove(['c/acme/a/1', 'c/acme/none']);
  assert.deepEqual(await files.list('c/'), ['c/acme-co/a/1']);
});
