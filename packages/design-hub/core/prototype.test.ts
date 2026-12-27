import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALL_FILE,
  entryFile,
  hostName,
  isClientSlug,
  isFingerprinted,
  isProjectSlug,
  isPrototypeSlug,
  openEntry,
  probeEntry,
  RESERVED,
  RESERVED_CLIENTS,
  routeOf,
  STUDIO_PAGE,
  studioRouteOf,
} from './prototype.ts';

test('a prototype or project slug is kebab-case and never a first segment the gate answers', () => {
  assert.deepEqual(
    [...RESERVED],
    ['invite', 'api', '_gate', '_p', '_deck', 'assets', 'guide', 'index.html', 'favicon.svg'],
  );
  for (const reserved of RESERVED) {
    assert.equal(isPrototypeSlug(reserved), false, reserved);
    assert.equal(isProjectSlug(reserved), false, reserved);
  }
  assert.equal(isPrototypeSlug('sample-list'), true);
  assert.equal(isProjectSlug('rebrand'), true);
  for (const bad of ['_p', 'Sample', 'a_b', '', 'a.js', 'a/b', null, 3])
    assert.equal(isPrototypeSlug(bad), false);
  assert.equal(entryFile('sample-list'), '_p/sample-list/entry.js');
  assert.equal(ALL_FILE, '_p/all.js');
});

test('a client slug is kebab-case and never the studio’s own host names', () => {
  // `mail` too: the default sender's subdomain (email.md, E11).
  assert.deepEqual([...RESERVED_CLIENTS], ['studio', 'www', 'api', 'mail']);
  for (const reserved of RESERVED_CLIENTS) assert.equal(isClientSlug(reserved), false, reserved);
  assert.equal(isClientSlug('acme'), true);
  // A prototype's reserved names are no concern of a host's.
  assert.equal(isClientSlug('guide'), true);
  for (const bad of ['Acme', 'a_b', 'a:b', '', 'a.b', null, 3]) assert.equal(isClientSlug(bad), false);
});

test("below a project, a path names its prototype, null for the hub’s own, or '' for nothing a Client may have", () => {
  const cases: [string, string | null][] = [
    ['/', null],
    ['/assets/index-abc.js', null],
    ['/guide/sample/', null],
    ['/api/review', null],
    ['/favicon.svg', null],
    ['/_gate/geist.woff2', null],
    ['/index.html', null],
    ['/robots.txt', ''],
    // A link path the gate does not answer is no prototype's and no hub path: refused to a Client.
    ['/invite/short', ''],
    ['/Sample-List/', ''],
    ['/_p;x/secret/entry.js', ''],
    ['/_p./secret/entry.js', ''],
    ['/_p%20/secret/entry.js', ''],
    ['/_p%00/secret/entry.js', ''],
    ['/%EF%BC%BFp/secret/entry.js', ''],
    ['/＿p/secret/entry.js', ''],
    ['/assets;x/y.js', ''],
    ['/sample-list/', 'sample-list'],
    ['/sample-list', 'sample-list'],
    ['/sample-list/deep/path', 'sample-list'],
    ['/_p/sample-list/entry.js', 'sample-list'],
    ['/_p/sample-list', 'sample-list'],
    ['/_p/all.js', 'all.js'],
    ['/_p/', ''],
    ['/_p', ''],
    ['//_p//sample-list/x.js', ''],
    ['/assets/..%2f_p/secret/entry.js', ''],
    ['/api/..%2f_p/secret/entry.js', ''],
    ['/_p/open/..%2fsecret/entry.js', ''],
    ['/_p/open/.%2fentry.js', ''],
    ['/assets//x.js', ''],
    ['/_P/secret/entry.js', ''],
    ['/_P/all.js', ''],
    ['/%255Fp/secret/entry.js', ''],
    ['/_p%5csecret%5centry.js', ''],
    ['/assets%5cx.js', ''],
    ['/assets/a%20b.png', null],
    ['/assets/caf%C3%A9.png', null],
    ['/_p/secret/caf%C3%A9%20x.png', 'secret'],
    ['/guide/', null],
    ['/%5Fp/sample-list/entry.js', 'sample-list'],
    ['/_p/sample%2Dlist/entry.js', 'sample-list'],
    ['/_p%2Fsample-list%2Fentry.js', 'sample-list'],
    ['/%73ample-list/', 'sample-list'],
    ['/%E0%A4%A/', ''],
  ];
  for (const [path, owner] of cases) assert.equal(ownerBelow(path), owner, path);
});

test('an entry is there on a JavaScript 200, not there on a 404 or the host’s page, and an error otherwise', async () => {
  const asked: [string, RequestInit | undefined][] = [];
  const answer = (status: number, type = 'text/javascript') =>
    (async (url: string, init?: RequestInit) => {
      asked.push([url, init]);
      return new Response(null, { status, headers: { 'content-type': type } });
    }) as unknown as typeof fetch;
  assert.equal(await probeEntry('/_p/a/entry.js', answer(200)), true);
  assert.equal(
    await probeEntry('/_p/a/entry.js', answer(200, 'application/javascript; charset=utf-8')),
    true,
  );
  assert.equal(await probeEntry('/_p/a/entry.js', answer(404)), false);
  assert.equal(await probeEntry('/_p/a/entry.js', answer(200, 'text/html; charset=utf-8')), false);
  for (const status of [401, 403, 500, 503])
    await assert.rejects(probeEntry('/_p/a/entry.js', answer(status)), new RegExp(`answered ${status}`));
  assert.deepEqual(asked[0], ['/_p/a/entry.js', { method: 'HEAD', credentials: 'same-origin' }]);
});

test('a host is a lookup key: lower case, no port, no trailing dot, or none at all', () => {
  assert.equal(hostName('Acme.Studio.test:443'), 'acme.studio.test');
  assert.equal(hostName('acme.studio.test.'), 'acme.studio.test');
  for (const host of ['', 'localhost', 'a b.test', 'acme..test', 'acme.test/x', `${'a'.repeat(250)}.test`])
    assert.equal(hostName(host), '', host);
});

const H = 'acme.studio.test';
const route = (path: string) => {
  const { host, ...where } = routeOf(H, path);
  assert.equal(host, H);
  return where;
};

/** What a path below project `rebrand` belongs to: a prototype, the hub (null), or '' when it goes nowhere. */
function ownerBelow(path: string): string | null {
  const where = route(`/rebrand${path}`);
  if (where.kind === 'file') return where.prototype;
  return where.kind === 'api' ? null : '';
}

test('a studio path goes to the link, the gate’s assets, the client’s hub, a function, or a project', () => {
  const token = 'a'.repeat(43);
  assert.deepEqual(route(`/invite/${token}`), { kind: 'link', token });
  assert.deepEqual(route(`/invite/${token}/`), { kind: 'link', token });
  for (const path of ['/_gate/geist.woff2', '/favicon.svg']) assert.deepEqual(route(path), { kind: 'asset' });
  for (const path of ['/', '/index.html', '/assets/hub-x.js', '/_gate/other.woff2'])
    assert.deepEqual(route(path), { kind: 'hub' }, path);
  for (const path of ['/api/review', '/api/files'])
    assert.deepEqual(route(path), { kind: 'api', project: null }, path);
  assert.deepEqual(route('/rebrand/api/review'), { kind: 'api', project: 'rebrand' });
  // Email sign-in's two paths, exactly; anything near them is the hub's, as before.
  assert.deepEqual(route('/_gate/code'), { kind: 'code', step: 'ask' });
  assert.deepEqual(route('/_gate/code/use'), { kind: 'code', step: 'use' });
  for (const path of ['/_gate/code/', '/_gate/code/use/', '/_gate/code/other'])
    assert.deepEqual(route(path), { kind: 'hub' }, path);
  assert.deepEqual(route('/rebrand/'), { kind: 'file', project: 'rebrand', file: [], prototype: null });
  assert.deepEqual(route('/rebrand'), { kind: 'file', project: 'rebrand', file: [], prototype: null });
  assert.deepEqual(route('/rebrand/assets/index-x.js'), {
    kind: 'file',
    project: 'rebrand',
    file: ['assets', 'index-x.js'],
    prototype: null,
  });
  assert.deepEqual(route('/rebrand/_p/plan/entry.js'), {
    kind: 'file',
    project: 'rebrand',
    file: ['_p', 'plan', 'entry.js'],
    prototype: 'plan',
  });
  assert.deepEqual(route('/rebrand/plan/'), {
    kind: 'file',
    project: 'rebrand',
    file: ['plan'],
    prototype: 'plan',
  });
  assert.deepEqual(route('/rebrand/_p/all.js').kind, 'file');
  assert.equal((route('/rebrand/_p/all.js') as { prototype: string }).prototype, 'all.js');
  assert.equal((route('/rebrand/caf%C3%A9.png') as { file: string[] }).file[0], 'café.png');
});

test('anything else on a studio host goes nowhere: odd paths, the reserved names, and any host that is no name', () => {
  for (const path of [
    '/invite/short',
    '/invite/',
    '/guide/x/',
    '/_p/plan/entry.js',
    '/api/other',
    '/api/review/x',
    '/rebrand/api/files',
    '/rebrand/api/review/x',
    '/Rebrand/',
    '/robots.txt',
    '/rebrand/..%2fother/x.js',
    '/rebrand//x.js',
    '/rebrand/%255Fp/x',
    '/rebrand%5cx',
    '/%E0%A4%A/',
    '/rebrand/assets/.%09./_p/all.js',
    '/rebrand/assets/.%0A./_p/x/entry.js',
    '/rebrand/assets/.%0D./x.js',
    '/rebrand/assets/x.js%3Fy',
    '/rebrand/assets/x.js%23y',
    '/rebrand/assets/%20x.js',
    '/rebrand/assets/x.js%20',
    '/rebrand/assets/x%E2%80%AE.js',
  ])
    assert.deepEqual(route(path), { kind: 'none' }, path);
  // A path that could mean more than one file is refused below a project too, so its prototype is ''.
  assert.equal((route('/rebrand/_P/plan/x.js') as { prototype: string }).prototype, '');
  for (const host of ['', 'localhost', 'a b'])
    assert.deepEqual(routeOf(host, '/rebrand/'), { host: '', kind: 'none' }, host);
});

test('a handoff’s claim is one path at a client host’s root; anything near it is a hub path or nothing', () => {
  const token = 'h'.repeat(43);
  assert.deepEqual(routeOf('acme.example.com', `/_gate/handoff/${token}`), {
    host: 'acme.example.com',
    kind: 'handoff',
    token,
  });
  for (const path of [
    `/_gate/handoff/${token}/`,
    '/_gate/handoff/short',
    '/_gate/handoff',
    `/rebrand/_gate/handoff/${token}`,
  ])
    assert.notEqual(routeOf('acme.example.com', path).kind, 'handoff', path);
});

test('on the studio’s own host only its hub, its bundle, its API, a link, the gate’s assets and the handoff go anywhere', () => {
  const token = 'l'.repeat(43);
  const cases: [string, string][] = [
    ['/', 'page'],
    [`/invite/${token}`, 'link'],
    ['/_gate/geist.woff2', 'asset'],
    ['/favicon.svg', 'asset'],
    ['/_studio/studio-abc.js', 'file'],
    ['/_studio/geist-latin.woff2', 'file'],
    ['/api/review', 'api'],
    ['/_gate/handoff', 'handoff'],
    [`/_gate/proof/${token}`, 'proof'],
    ['/_gate/code', 'code'],
    ['/_gate/code/use', 'code'],
    ['/open', 'open'],
  ];
  for (const [path, kind] of cases) assert.equal(studioRouteOf(path).kind, kind, path);
  assert.deepEqual(studioRouteOf('/_gate/code/use'), { kind: 'code', step: 'use' });
  for (const path of [
    STUDIO_PAGE,
    '/index.html',
    '/assets/index.js',
    '/rebrand/',
    '/api/files',
    '/api/review/',
    '/_studio',
    '/_studio/',
    '/_studio/.%09./x',
    '/_studio/%2e%2e/x',
    '/_gate/proof/x',
    `/_gate/handoff/${token}`,
    '/_gate/code/',
    '/_gate/code/other',
  ])
    assert.equal(studioRouteOf(path).kind, 'none', path);
  // A client host never reaches the studio hub's files.
  for (const path of [STUDIO_PAGE, '/_studio/studio-abc.js'])
    assert.equal(routeOf('acme.example.com', path).kind, 'none', path);
});

test('isFingerprinted: only a hashed name in assets/ or a prototype folder', () => {
  for (const file of [
    'assets/index-BRDk38bD.js',
    'assets/mount--xn4-5-j.css',
    '_p/sample/sample-_21PxMhA.js',
  ])
    assert.equal(isFingerprinted(file.split('/')), true, file);
  for (const file of [
    'index.html',
    'report-20240101.pdf',
    'assets/app.js',
    '_p/all.js',
    '_p/sample/entry.js',
    'docs/brand-Template.png',
    'assets/deep/index-BRDk38bD.js',
  ])
    assert.equal(isFingerprinted(file.split('/')), false, file);
});

test('openEntry: loads with no check first, and probes only a failed load', async () => {
  let probes = 0;
  const answer = (status: number, type = 'text/javascript') =>
    (async () => {
      probes++;
      return new Response(null, { status, headers: { 'content-type': type } });
    }) as unknown as typeof fetch;
  const broken = async () => {
    throw new Error('load failed');
  };
  assert.equal(await openEntry('/_p/a/entry.js', async () => 'entry', answer(500)), 'entry');
  assert.equal(probes, 0);
  // Not there: the gate's 404, or the host's page for an entry never built.
  assert.equal(await openEntry('/_p/a/entry.js', broken, answer(404)), null);
  assert.equal(await openEntry('/_p/a/entry.js', broken, answer(200, 'text/html')), null);
  // An outage, or a file that is there and does not load, is an error and never "not there".
  await assert.rejects(openEntry('/_p/a/entry.js', broken, answer(503)), /answered 503/);
  await assert.rejects(openEntry('/_p/a/entry.js', broken, answer(200)), /load failed/);
  assert.equal(probes, 4);
});
