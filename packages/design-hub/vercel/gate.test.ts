import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';
import { type Files, filePath, memoryFiles } from '../core/files.ts';
import { escapeHtml } from '../core/html.ts';
import type { Person } from '../core/review/model.ts';
import { REUSE_SECONDS } from '../core/review/service.ts';
import { keyOf } from '../core/review/store.ts';
import { studioReview } from '../server/api.ts';
import { blobFiles } from '../server/blob.ts';
import { createGate, type Decision, type From, gatePreview } from '../server/gate.ts';
import type { Mailer } from '../server/mailer.ts';
import { type FakeMailer, fakeMailer } from '../server/mailers/fake.ts';
import { issuePersonToken, readGate } from '../server/session.ts';
import { testStore } from '../server/stores/backends.ts';
import { chooseStore } from '../server/stores/index.ts';
import { filesFunction } from './files.ts';
import { studioReviewFunction } from './index.ts';

// The gate (server/gate.ts), the files function and the review function: a
// studio site in one process. This file runs it on the fake Upstash;
// gate.postgres.test.ts runs every test here again on Postgres.

// The gate's clock: tests move it past CHECK_SECONDS instead of waiting.
let clock = Date.now();
const STALE_MS = 5 * 60 * 1000;
/** Moves the gate's clock past the store's last yes, so the next request asks the store again. */
const goStale = () => {
  clock += STALE_MS;
};

const store = testStore();
const SECRET = 's'.repeat(32);
const env: Record<string, string> = { GATE_SECRET: SECRET, ...store.env };

/** The work the gate handed on to run after its responses (a code's mail), for a test to wait for. */
let later: Promise<void>[] = [];
const afterResponses = async () => {
  const work = later;
  later = [];
  await Promise.all(work);
};

/**
 * The gate's decision as a response the tests read: its own Response as it
 * is, and a pass as an empty one with the headers it adds, `x-pass: next`
 * or `x-pass-to: <url>` saying where it went on to.
 */
function answer(decision: Decision): Response {
  if (decision instanceof Response) return decision;
  if ('answer' in decision) {
    later.push(decision.after);
    return decision.answer;
  }
  const headers = new Headers(decision.headers);
  if (decision.pass === 'rewrite') headers.set('x-pass-to', decision.to.href);
  else headers.set('x-pass', 'next');
  return new Response(null, { headers });
}
const root = {
  id: 'cli',
  name: 'CLI',
  team: 'Studio',
  kind: 'studio',
  client: null,
  clients: 'all',
  github: null,
  email: null,
  accessEndsAt: null,
  createdAt: '',
  revokedAt: null,
  epoch: 0,
} as Person;

const isGet = (r: Request) => r.method === 'GET' || r.method === 'HEAD';
const ACME = 'acme.studio.test';
const BRAVO = 'bravo.studio.test';
const NOWHERE = 'nobody.studio.test';
const BUILD_A = 'acmebuild0000002';
const OLD_A = 'acmebuild0000001';
const BUILD_B = 'bravobuild000001';
const REBRAND = { client: 'acme', project: 'rebrand' };
const LAUNCH = { client: 'bravo', project: 'launch' };

/**
 * A studio site in one process: its gate, its files function and its review function, on the gate's clock.
 * `files` is where a test puts builds; the function reads `served`, which is that store unless given.
 * `siteName` is the gate pages' title, the default unless given.
 */
function studioSite(served?: Files, siteName?: string, mail: { mailer?: Mailer | null } = {}) {
  const now = () => new Date(clock);
  const files = memoryFiles();
  const decide = createGate({ now, ...(siteName ? { siteName } : {}), ...mail });
  const gate = async (request: Request, from: From = {}) => answer(await decide(request, from));
  const fn = filesFunction({ files: served ?? files, now });
  const api = studioReviewFunction(null, now);
  /** A request as the deployment runs it: the gate, then the function it rewrites to, if it does. */
  async function through(request: Request): Promise<Response> {
    const r = await gate(request);
    const to = r.headers.get('x-pass-to');
    if (!to) return r;
    const body = isGet(request) ? undefined : await request.arrayBuffer();
    const onward = new Request(to, { method: request.method, headers: request.headers, body });
    return new URL(to).pathname === '/api/files' ? fn.fetch(onward) : api.fetch(onward);
  }
  return { files, gate, fn, api, through };
}

const at = (host: string, path: string, headers: Record<string, string> = {}) =>
  new Request(`https://${host}${path}`, { headers: { accept: '*/*', ...headers } });
const pageAt = (host: string, path: string, headers: Record<string, string> = {}) =>
  at(host, path, { 'sec-fetch-dest': 'document', ...headers });
/** The files function alone, asked for a path the gate would have rewritten to it. */
const direct = (host: string, path: string, headers: Record<string, string> = {}) =>
  at(host, `/api/files?path=${encodeURIComponent(path)}`, headers);

/** Two clients with a project each and a build each, acme with an older build beside its current one. */
async function twoClients(site: ReturnType<typeof studioSite>) {
  const r = review();
  await r.addClient(root, { slug: 'acme', host: ACME, name: 'Acme' });
  await r.addClient(root, { slug: 'bravo', host: BRAVO, name: 'Bravo' });
  await r.addProject({ client: 'acme' }, root, { slug: 'rebrand', name: 'Rebrand' });
  await r.addProject({ client: 'bravo' }, root, { slug: 'launch', name: 'Launch' });
  const put = (scope: typeof REBRAND, build: string, file: string, text: string) =>
    site.files.put(filePath(scope, build, file.split('/')), new TextEncoder().encode(text), 'text/plain');
  await put(REBRAND, OLD_A, 'assets/old.js', 'old');
  await put(REBRAND, OLD_A, 'index.html', 'old page');
  await put(REBRAND, BUILD_A, 'index.html', 'acme page');
  await put(REBRAND, BUILD_A, 'assets/app.js', 'acme app');
  await put(REBRAND, BUILD_A, 'assets/app-BRDk38bD.js', 'acme hashed');
  await put(REBRAND, BUILD_A, '_p/open-plan/open-plan-CLQJ2bfl.css', 'open sheet');
  await put(REBRAND, BUILD_A, '_p/open-plan/entry.js', 'open');
  await put(REBRAND, BUILD_A, '_p/secret-plan/entry.js', 'secret');
  await put(LAUNCH, BUILD_B, 'index.html', 'bravo page');
  await put(LAUNCH, BUILD_B, 'assets/app.js', 'bravo app');
  await r.startBuild(REBRAND, root, BUILD_A);
  await r.setBuild(REBRAND, root, BUILD_A);
  await r.startBuild(LAUNCH, root, BUILD_B);
  await r.setBuild(LAUNCH, root, BUILD_B);
  await r.setAudience(REBRAND, root, 'open-plan', 'client');
}

/** Signs one device in on `host` with a new person's link; returns the cookie. */
async function signInAt(site: ReturnType<typeof studioSite>, host: string, client: string, kind = 'client') {
  const { person, token } = await review().addPerson({ client }, root, { name: 'Rae', team: 'Acme', kind });
  const used = await site.gate(
    new Request(`https://${host}/invite/${token}`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    }),
  );
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), '/');
  return { person, cookie: cookieOf(used) };
}

/** The client host the gate tests below run on, unless a test names another. */
const ORIGIN = `https://${ACME}`;
/** Acme's people: the scope a link and a session are made in. */
const S = { client: 'acme' };
/** The studio site of the test that is running (`onAcme`). */
let acme: ReturnType<typeof studioSite>;
const proxy = (request: Request) => acme.gate(request);
/** A gate test on acme's host: a fresh studio site with both clients, and acme's gate in front. */
const onAcme = (name: string, fn: () => Promise<void>) =>
  test(name, async () => {
    acme = studioSite(undefined, 'Studio <Hub>');
    await twoClients(acme);
    await fn();
  });

const page = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { headers: { 'sec-fetch-dest': 'document', ...headers } });
const form = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'document',
      ...headers,
    },
    body: '',
  });
const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
/** The gate let the request on: to the site's own files, or rewritten to a function. */
const passed = (r: Response) => r.headers.get('x-pass') === 'next' || r.headers.has('x-pass-to');
const cleared = (r: Response) => /__Host-hub_person=;.*Max-Age=0/.test(r.headers.get('set-cookie') ?? '');
const maxAgeOf = (r: Response) => Number((r.headers.get('set-cookie') ?? '').match(/Max-Age=(\d+)/)?.[1]);
/** A request as curl sends it: no Sec-Fetch-Dest, Accept: *\/*. Only the cookie says who. */
const bare = (path: string, cookie: string) =>
  new Request(`${ORIGIN}${path}`, { headers: { accept: '*/*', cookie } });

beforeEach(async () => {
  clock = Date.now();
  Object.assign(process.env, env);
  await store.start();
});
afterEach(() => {
  for (const k of [...Object.keys(env), ...Object.keys(store.rival)]) delete process.env[k];
  store.stop();
});

const DAY_MS = 86_400_000;
// The service runs on the gate's clock, so moving it moves access ends and link expiry too.
function review() {
  const setup = studioReview(process.env, null, () => new Date(clock));
  assert.ok(!('error' in setup));
  return setup.review;
}

/** Adds a person of acme and signs one device in with their link; returns its cookie. */
async function signIn(input: Record<string, unknown> = { name: 'Rae', team: 'Acme' }) {
  const { person, token } = await review().addPerson(S, root, input);
  const used = await proxy(form(`/invite/${token}`));
  assert.equal(used.status, 303);
  return { person, token, cookie: cookieOf(used) };
}

async function assertSignInPage(r: Response) {
  assert.equal(r.status, 401);
  const html = await r.text();
  assert.match(html, /<main class="gate" data-gate="sign-in">/);
  assert.doesNotMatch(html, /<input|password/i);
}

async function sameAnswer(a: Response, b: Response, what: string) {
  assert.equal(a.status, b.status, what);
  assert.equal(await a.clone().text(), await b.clone().text(), what);
  assert.deepEqual([...a.headers], [...b.headers], what);
}

/** Records every store command the gate and the service send, by name and key. */
const watchStore = () => store.watch();
const AUDIENCES_KEY = keyOf(REBRAND, 'audiences');
/** One internal prototype of rebrand's: its page, and files built from it. */
const PROTOTYPE_PATHS = [
  '/rebrand/secret-plan/',
  '/rebrand/secret-plan',
  '/rebrand/_p/secret-plan/entry.js',
  '/rebrand/_p/secret-plan/index-abc.js',
];
const UNKNOWN_FILE = '/rebrand/_p/no-such-thing/entry.js';

// ── The gate on one client's host: links, sessions, outages, old cookies, the prototype boundary ──

onAcme('an anonymous page gets the sign-in page, and anything else a plain 401', async () => {
  const signedOut = await proxy(page('/rebrand/open-plan/'));
  assert.equal(signedOut.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(signedOut.headers.get('referrer-policy'), 'no-referrer');
  assert.match(signedOut.headers.get('cache-control') ?? '', /no-store/);
  const csp = signedOut.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'none'/);
  // No session, only the page asked for, for a one-time link to go on to.
  assert.equal(
    signedOut.headers.get('set-cookie'),
    '__Host-hub_next=%2Frebrand%2Fopen-plan%2F; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax',
  );
  const html = await signedOut.clone().text();
  // The policy's hash is the hash of the page's one style block, so the page renders and nothing else would.
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  assert.ok(style.length > 100);
  const hash = createHash('sha256').update(style).digest('base64');
  assert.match(csp, new RegExp(`style-src 'sha256-${hash.replace(/[+/]/g, '\\$&')}'`));
  assert.equal(html.match(/<style>/g)?.length, 1);
  await assertSignInPage(signedOut);
  for (const path of ['/assets/index.js', '/rebrand/assets/app.js']) {
    const asset = await proxy(new Request(`${ORIGIN}${path}`));
    assert.equal(asset.status, 401, path);
    assert.match(asset.headers.get('content-type') ?? '', /text\/plain/);
    assert.equal(asset.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
  const api = await proxy(
    new Request(`${ORIGIN}/api/review?op=me`, { headers: { accept: 'application/json' } }),
  );
  assert.equal(api.status, 401);
});

onAcme('an anonymous POST anywhere but a link is a plain 401, never a pass', async () => {
  for (const path of ['/', '/api/review', '/rebrand/open-plan/', '/rebrand/api/review']) {
    const r = await proxy(form(path));
    assert.equal(r.status, 401, path);
    assert.match(r.headers.get('content-type') ?? '', /text\/plain/);
  }
  assert.equal((await proxy(new Request(`${ORIGIN}/`, { method: 'DELETE' }))).status, 401);
});

onAcme('a link shows who it is for on GET, escaped, and uses nothing up', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae <b>', team: 'Acme & Co' });
  for (let i = 0; i < 3; i++) {
    const shown = await proxy(page(`/invite/${token}`));
    assert.equal(shown.status, 200);
    // No session, only the second press's `try` cookie (email.md, section 3): random, strict, ten minutes.
    assert.match(
      shown.headers.get('set-cookie') ?? '',
      /^__Host-hub_try=[\w-]{43}; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Strict$/,
    );
    // Same-origin, so Continue's POST carries a real Origin even where Sec-Fetch-Site is missing.
    assert.equal(shown.headers.get('referrer-policy'), 'same-origin');
    const html = await shown.text();
    assert.match(html, /data-gate="link"/);
    assert.match(
      html,
      /<h1>Review prototypes for Acme &amp; Co<\/h1>\n<p class="lead">Signing in as Rae &lt;b&gt;\. This link works once, on this device\./,
    );
    assert.match(html, /<title>Studio &lt;Hub&gt;<\/title>/);
    assert.match(html, /<form method="post">/);
  }
  // A preview bot that does not ask for HTML gets plain text, and still uses nothing up.
  assert.equal((await proxy(new Request(`${ORIGIN}/invite/${token}`))).status, 200);
  assert.equal((await proxy(new Request(`${ORIGIN}/invite/${token}`, { method: 'HEAD' }))).status, 200);
  assert.equal((await proxy(form(`/invite/${token}`))).status, 303);
});

onAcme('a link POST signs one device in with the person cookie, to the access end', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme', access: '3m' });
  const used = await proxy(form(`/invite/${token}`));
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), '/');
  const cookie = used.headers.get('set-cookie') ?? '';
  assert.match(cookie, /^__Host-hub_person=p5\./);
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const maxAge = Number(cookie.match(/Max-Age=(\d+)/)?.[1]);
  assert.ok(maxAge > 88 * 86_400 && maxAge <= 92 * 86_400, String(maxAge));
  assert.ok(passed(await proxy(page('/', { cookie: cookieOf(used) }))));
  assert.ok(
    passed(await proxy(new Request(`${ORIGIN}/assets/index.js`, { headers: { cookie: cookieOf(used) } }))),
  );
});

onAcme('a used link is 404 on POST and on GET', async () => {
  const { token } = await signIn();
  const again = await proxy(form(`/invite/${token}`));
  assert.equal(again.status, 404);
  assert.equal(again.headers.get('set-cookie'), null);
  assert.match(await again.text(), /data-gate="used"/);
  assert.equal(again.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await proxy(page(`/invite/${token}`))).status, 404);
});

onAcme('two POSTs of one link at once sign in one device', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const both = await Promise.all([proxy(form(`/invite/${token}`)), proxy(form(`/invite/${token}`))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [303, 404]);
});

onAcme('a cross-site link POST is refused and uses nothing up', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  assert.equal((await proxy(form(`/invite/${token}`, { 'sec-fetch-site': 'cross-site' }))).status, 403);
  assert.equal(
    (await proxy(form(`/invite/${token}`, { 'sec-fetch-site': '', origin: 'https://evil.example' }))).status,
    403,
  );
  assert.equal((await proxy(form(`/invite/${token}`))).status, 303);
});

onAcme('an unknown or malformed link is 404, and other methods on a link are 405', async () => {
  assert.equal((await proxy(page(`/invite/${'x'.repeat(43)}`))).status, 404);
  assert.equal((await proxy(form(`/invite/${'x'.repeat(43)}`))).status, 404);
  assert.equal((await proxy(page('/invite/short'))).status, 401);
  assert.equal(
    (await proxy(new Request(`${ORIGIN}/invite/${'x'.repeat(43)}`, { method: 'PUT' }))).status,
    405,
  );
});

onAcme('a link for a revoked person, or one whose access has ended, is 404', async () => {
  const gone = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const { token: second } = await review().newLink(S, root, gone.person.id);
  await review().revoke(S, root, gone.person.id);
  assert.equal((await proxy(page(`/invite/${second}`))).status, 404);
  // Three months of access; a link made near the end outlives it.
  const ended = await review().addPerson(S, root, { name: 'Oz', team: 'Acme', access: '3m' });
  clock += 85 * DAY_MS;
  const { token: late } = await review().newLink(S, root, ended.person.id);
  assert.equal((await proxy(page(`/invite/${late}`))).status, 200);
  clock += 7 * DAY_MS;
  assert.equal((await proxy(page(`/invite/${late}`))).status, 404);
  assert.equal((await proxy(form(`/invite/${late}`))).status, 404);
});

onAcme('a link unused for 14 days is 404', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme', access: 'open' });
  clock += 14 * DAY_MS - 1000;
  assert.equal((await proxy(page(`/invite/${token}`))).status, 200);
  clock += 1000;
  assert.equal((await proxy(page(`/invite/${token}`))).status, 404);
  assert.equal((await proxy(form(`/invite/${token}`))).status, 404);
});

onAcme('a cookie from another studio with the same secret is refused', async () => {
  const { cookie } = await signIn();
  assert.ok(passed(await proxy(page('/', { cookie }))));
  // A copied studio folder: same GATE_SECRET, its own store.
  Object.assign(process.env, store.other);
  const elsewhere = await proxy(bare('/', cookie));
  assert.equal(elsewhere.status, 401);
  assert.ok(cleared(elsewhere));
});

onAcme('while the store’s yes is fresh a request passes on the signature, with no store read', async () => {
  const { cookie } = await signIn();
  store.down();
  // A hub path: a project's path asks the store about the project, and a Client's about the prototype (below).
  const fresh = await proxy(bare('/assets/index.js', cookie));
  assert.ok(passed(fresh));
  assert.equal(fresh.headers.get('set-cookie'), null);
  assert.ok(passed(await proxy(page('/', { cookie }))));
});

onAcme(
  'once stale, a current person passes with a re-issued cookie, whatever the request claims to be',
  async () => {
    const { cookie } = await signIn();
    goStale();
    const asked = await proxy(bare('/assets/index.js', cookie));
    assert.ok(passed(asked));
    const renewed = cookieOf(asked);
    assert.match(renewed, /^__Host-hub_person=p5\./);
    assert.notEqual(renewed, cookie);
    assert.match(asked.headers.get('set-cookie') ?? '', /HttpOnly; Secure; SameSite=Lax/);
    // The new stamp is fresh again: no store read for the next five minutes.
    store.down();
    const next = await proxy(bare('/assets/index.js', renewed));
    assert.ok(passed(next));
    assert.equal(next.headers.get('set-cookie'), null);
  },
);

for (const [what, end] of [
  ['a revoke', (id: string) => review().revoke(S, root, id)],
  ['a sign out everywhere', (id: string) => review().signOutEverywhere(S, root, id)],
  [
    'the access end',
    async (id: string) => {
      // Shortened to three months after an open-ended sign-in, then three months pass: the cookie still holds, the store says no.
      await review().setAccess(S, root, id, '3m');
      clock += 92 * DAY_MS;
    },
  ],
] as const)
  onAcme(`after ${what}, a stale-stamp request of any kind is 401 and the cookie is cleared`, async () => {
    const { person, cookie } = await signIn({ name: 'Rae', team: 'Acme', access: 'open' });
    await end(person.id);
    goStale();
    // As curl asks: no Sec-Fetch-Dest, Accept: */*.
    const asset = await proxy(bare('/rebrand/open-plan/', cookie));
    assert.equal(asset.status, 401);
    assert.ok(cleared(asset));
    assert.match(asset.headers.get('content-type') ?? '', /text\/plain/);
    const api = await proxy(
      new Request(`${ORIGIN}/api/review`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: '{"op":"me"}',
      }),
    );
    assert.equal(api.status, 401);
    const html = await proxy(page('/', { cookie }));
    assert.ok(cleared(html));
    await assertSignInPage(html);
  });

onAcme('an extended or shortened access end reaches a signed-in cookie when it is re-issued', async () => {
  const { person, cookie } = await signIn({ name: 'Rae', team: 'Acme', access: '3m' });
  goStale();
  const before = maxAgeOf(await proxy(bare('/', cookie)));
  assert.ok(before < 93 * 86_400, String(before));
  await review().setAccess(S, root, person.id, 'open');
  const longer = await proxy(bare('/', cookie));
  assert.ok(passed(longer));
  assert.equal(maxAgeOf(longer), 400 * 86_400);
  // Shortened again: the open-ended cookie is cut back at its next check.
  await review().setAccess(S, root, person.id, '3m');
  goStale();
  const shorter = await proxy(bare('/', cookieOf(longer)));
  assert.ok(passed(shorter));
  assert.ok(maxAgeOf(shorter) < 93 * 86_400, String(maxAgeOf(shorter)));
});

onAcme('a store that fails is 503 and keeps the cookie: an outage signs nobody out', async () => {
  const { cookie, token } = await signIn();
  const { token: unused } = await review().addPerson(S, root, { name: 'Oz', team: 'Acme' });
  goStale();
  store.down();
  for (const r of [
    await proxy(page('/', { cookie })),
    await proxy(bare('/x.js', cookie)),
    await proxy(bare('/rebrand/assets/app.js', cookie)),
  ]) {
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('retry-after'), '30');
    assert.equal(r.headers.get('set-cookie'), null);
  }
  assert.equal((await proxy(page(`/invite/${unused}`))).status, 503);
  assert.equal((await proxy(form(`/invite/${unused}`))).status, 503);
  assert.equal((await proxy(form(`/invite/${token}`))).status, 503);
  // Back up, nothing was lost: the session holds and the unused link still works once.
  store.up();
  assert.ok(passed(await proxy(page('/', { cookie }))));
  assert.equal((await proxy(form(`/invite/${unused}`))).status, 303);
  assert.equal((await proxy(form(`/invite/${unused}`))).status, 404);
});

onAcme('an old cookie gets the sign-in page: 0.6 person and gate tokens, and an unstamped p2', async () => {
  const { person } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const expires = Math.floor(Date.now() / 1000) + 86_400;
  const sign = (message: string) => createHmac('sha256', SECRET).update(message).digest('base64url');
  const p1 = await proxy(
    page('/', {
      cookie: `__Host-hub_person=${person.id}.0.${expires}.${sign(`p1.${person.id}.0.${expires}`)}`,
    }),
  );
  assert.ok(cleared(p1));
  await assertSignInPage(p1);
  const p2 = `p2.${person.id}.0.${expires}.${sign(`p2.${person.id}.0.${expires}`)}`;
  const asP2 = await proxy(bare('/', `__Host-hub_person=${p2}`));
  assert.equal(asP2.status, 401);
  assert.ok(cleared(asP2));
  await assertSignInPage(await proxy(page('/', { cookie: `__Host-hub_person=${p2}` })));
  // 0.6's gate cookie, signed exactly as 0.6 signed it over a password: valid then, never read now.
  const passwordHash = createHash('sha256').update('correct-horse').digest('base64url');
  const oldGate = `${expires}.${sign(`v1.${expires}.${passwordHash}`)}`;
  const gateOnly = await proxy(page('/', { cookie: `__Host-hub_gate=${oldGate}` }));
  assert.equal(gateOnly.headers.get('set-cookie'), null);
  await assertSignInPage(gateOnly);
});

onAcme('only the gate font and favicon load before sign-in', async () => {
  const font = new Request(`${ORIGIN}/_gate/geist.woff2`, { headers: { 'sec-fetch-dest': 'font' } });
  assert.ok(passed(await proxy(font)));
  assert.ok(passed(await proxy(new Request(`${ORIGIN}/favicon.svg`))));
  assert.equal((await proxy(new Request(`${ORIGIN}/_gate/other.woff2`))).status, 401);
  assert.equal((await proxy(new Request(`${ORIGIN}/_gate/geist.woff2`, { method: 'POST' }))).status, 401);
  const csp = (await proxy(page('/'))).headers.get('content-security-policy') ?? '';
  assert.match(csp, /font-src 'self'/);
});

test('the dev preview renders each gate page with the same policy', async () => {
  assert.match((await gatePreview(null)).html, /data-gate="sign-in"/);
  assert.match(
    (await gatePreview('link')).html,
    /data-gate="link"[\s\S]*Next time, sign in with your email\./,
  );
  assert.match(
    (await gatePreview('link-no-email')).html,
    /data-gate="link"[\s\S]*ask the studio for a new link\./,
  );
  // A Studio person joins the studio, and is told they will see every client.
  assert.match(
    (await gatePreview('link-studio')).html,
    /<h1>Join the studio<\/h1>\n<p class="lead">Signing in as Rae Chen\. You will see every client’s projects\. This link works once, on this device\./,
  );
  assert.match((await gatePreview('used', 'A & B')).html, /<p class="brand">A &amp; B<\/p>/);
  assert.match((await gatePreview('nope')).csp, /script-src 'none'/);
  // Names on Object.prototype fall back to the sign-in page instead of throwing.
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty'])
    assert.match((await gatePreview(name)).html, /data-gate="sign-in"/);
});

onAcme(
  'a Client is refused an internal prototype’s page and files, and /_p/all.js, with the answer an unknown one gets',
  async () => {
    const { cookie } = await signIn();
    for (const path of [
      ...PROTOTYPE_PATHS,
      '/rebrand/_p/all.js',
      '/rebrand/_p/',
      '/rebrand/_p/secret-plan/../all.js',
    ]) {
      for (const r of [await proxy(page(path, { cookie })), await proxy(bare(path, cookie))]) {
        assert.equal(r.status, 404, path);
        assert.equal(await r.clone().text(), 'Not found.');
        assert.equal(r.headers.get('set-cookie'), null);
        assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
        assert.match(r.headers.get('cache-control') ?? '', /no-store/);
      }
    }
    // An internal prototype and one that was never made answer byte for byte the same.
    await sameAnswer(
      await proxy(bare('/rebrand/_p/secret-plan/entry.js', cookie)),
      await proxy(bare(UNKNOWN_FILE, cookie)),
      'file',
    );
    await sameAnswer(
      await proxy(page('/rebrand/secret-plan/', { cookie })),
      await proxy(page('/rebrand/no-such-thing/', { cookie })),
      'page',
    );
    await sameAnswer(
      await proxy(bare('/rebrand/_p/all.js', cookie)),
      await proxy(bare('/rebrand/_p/secret-plan/entry.js', cookie)),
      'all',
    );
  },
);

onAcme('Studio’s switch reaches a Client’s next request, both ways, with no cache', async () => {
  const { cookie } = await signIn();
  const studio = (await review().addPerson(S, root, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
  await review().setAudience(REBRAND, studio, 'secret-plan', 'client');
  for (const path of PROTOTYPE_PATHS) {
    const r = await proxy(bare(path, cookie));
    assert.ok(passed(r), path);
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
  }
  assert.ok(passed(await proxy(page('/rebrand/secret-plan/', { cookie }))));
  // Only that prototype: another internal one, and Studio's list, stay refused.
  assert.equal((await proxy(bare('/rebrand/_p/other-plan/entry.js', cookie))).status, 404);
  assert.equal((await proxy(bare('/rebrand/_p/all.js', cookie))).status, 404);
  await review().setAudience(REBRAND, studio, 'secret-plan', 'internal');
  for (const path of PROTOTYPE_PATHS) assert.equal((await proxy(bare(path, cookie))).status, 404, path);
});

onAcme(
  'Studio passes every prototype path and /_p/all.js while fresh, asking nothing but the project',
  async () => {
    const { cookie } = await signIn({ name: 'Ed', team: 'Studio', kind: 'studio' });
    const sent = watchStore();
    for (const path of [...PROTOTYPE_PATHS, '/rebrand/_p/all.js', UNKNOWN_FILE, '/']) {
      const r = await proxy(bare(path, cookie));
      assert.ok(passed(r), path);
      assert.equal(r.headers.get('set-cookie'), null);
    }
    // The project is read on every project path, so a removed build stops at once; the session and the prototype never are.
    assert.equal(sent.length, PROTOTYPE_PATHS.length + 2);
    for (const command of sent) assert.equal(command, `HGET ${keyOf(S, 'projects')}`);
  },
);

onAcme(
  'a Client’s hub paths pass with no store read; a prototype path asks about the prototype on every request',
  async () => {
    const { cookie } = await signIn();
    const sent = watchStore();
    for (const path of ['/', '/assets/x.js', '/api/review', '/favicon.svg', '/index.html']) {
      assert.ok(passed(await proxy(bare(path, cookie))), path);
    }
    assert.deepEqual(sent, []);
    const audienceReads = () => sent.filter((c) => c === `HGET ${AUDIENCES_KEY}`).length;
    await proxy(bare('/rebrand/_p/secret-plan/entry.js', cookie));
    await proxy(bare('/rebrand/_p/secret-plan/entry.js', cookie));
    assert.equal(audienceReads(), 2);
    // A name that can never be a prototype is refused without asking, and a project's own hub paths need no audience.
    await proxy(bare('/rebrand/_p/all.js', cookie));
    assert.ok(passed(await proxy(bare('/rebrand/guide/sample/', cookie))));
    assert.ok(passed(await proxy(bare('/rebrand/assets/app.js', cookie))));
    assert.equal(audienceReads(), 2);
  },
);

onAcme(
  'a store that does not answer gives a Client 503 on a prototype path, never a pass and never a sign out',
  async () => {
    const { cookie } = await signIn();
    store.down();
    for (const path of ['/rebrand/secret-plan/', '/rebrand/_p/secret-plan/entry.js']) {
      const r = await proxy(bare(path, cookie));
      assert.equal(r.status, 503, path);
      assert.equal(r.headers.get('retry-after'), '30');
      assert.equal(r.headers.get('set-cookie'), null);
    }
    // The client's hub itself still passes on the fresh signature.
    assert.ok(passed(await proxy(bare('/', cookie))));
  },
);

onAcme(
  'once stale, a Client is asked about the session and the prototype, and re-issued only when let through',
  async () => {
    const { cookie } = await signIn();
    goStale();
    const refused = await proxy(bare('/rebrand/_p/secret-plan/entry.js', cookie));
    assert.equal(refused.status, 404);
    assert.equal(refused.headers.get('set-cookie'), null);
    const hub = await proxy(bare('/', cookie));
    assert.ok(passed(hub));
    assert.match(cookieOf(hub), /^__Host-hub_person=p5\.[a-z0-9]+\.0\.client\.acme\./);
  },
);

onAcme(
  'a valid p4 cookie from before the client signs nobody in: it is cleared, as any cookie that does not hold',
  async () => {
    const { person } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
    const now = Math.floor(clock / 1000);
    const expires = now + 86_400;
    const sign = (message: string) => createHmac('sha256', SECRET).update(message).digest('base64url');
    for (const kind of ['client', 'studio']) {
      const text = `${person.id}.0.${kind}.${expires}.${now}`;
      const p4 = `__Host-hub_person=p4.${text}.${sign(`p4\n${readGate(process.env)?.site}\n${text}`)}`;
      const r = await proxy(bare('/', p4));
      assert.equal(r.status, 401, kind);
      assert.ok(cleared(r), kind);
      await assertSignInPage(await proxy(page('/', { cookie: p4 })));
    }
  },
);

onAcme('a cookie signed to another client is the sign-in page, and the cookie is cleared', async () => {
  const { person } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const keys = readGate(process.env);
  assert.ok(keys);
  const gateOf = async (host: string) => {
    const client = await review().clientOfHost(host);
    assert.ok(client);
    return { ...keys, client: client.slug, since: client.createdAt };
  };
  for (const kind of ['client', 'studio'] as const) {
    const other = await issuePersonToken(await gateOf(BRAVO), { ...person, kind }, null, new Date(clock));
    const cookie = `__Host-hub_person=${other}`;
    await assertSignInPage(await proxy(page('/', { cookie })));
    const r = await proxy(bare('/rebrand/_p/all.js', cookie));
    assert.equal(r.status, 401, kind);
    assert.ok(cleared(r), kind);
  }
  // The same person's cookie signed to this host's client passes.
  const own = await issuePersonToken(await gateOf(ACME), person, null, new Date(clock));
  assert.ok(passed(await proxy(bare('/', `__Host-hub_person=${own}`))));
});

onAcme('a Client cookie that claims Studio fails the signature and signs out', async () => {
  const { cookie } = await signIn();
  const forged = cookie.replace('.client.', '.studio.');
  assert.notEqual(forged, cookie);
  const r = await proxy(bare('/rebrand/_p/all.js', forged));
  assert.equal(r.status, 401);
  assert.ok(cleared(r));
  await assertSignInPage(await proxy(page('/rebrand/secret-plan/', { cookie: forged })));
});

onAcme(
  'a path that could mean more than one file is refused, even beside a client-facing prototype, at the root and below a project',
  async () => {
    const { cookie } = await signIn();
    assert.ok(passed(await proxy(bare('/rebrand/_p/open-plan/entry.js', cookie))));
    const tricks = [
      '/assets/..%2f_p/secret-plan/entry.js',
      '/api/..%2f_p/secret-plan/entry.js',
      '/_p/open-plan/..%2fsecret-plan/entry.js',
      '/_p/open-plan/.%2fentry.js',
      '/_P/secret-plan/entry.js',
      '/%255Fp/secret-plan/entry.js',
      '/_p%5csecret-plan%5centry.js',
      '/assets%5c..%5c_p%5csecret-plan%5centry.js',
      '//_p//secret-plan/entry.js',
      '/_P/open-plan/entry.js',
      '/_p;x/open-plan/entry.js',
      '/_p./open-plan/entry.js',
      '/_p%20/open-plan/entry.js',
      '/_p%00/open-plan/entry.js',
      '/＿p/open-plan/entry.js',
      '/robots.txt',
      '/Open-Plan/',
      '/assets//x.js',
      '/%E0%A4%A/',
    ];
    const unknown = await proxy(bare(UNKNOWN_FILE, cookie));
    for (const path of tricks.flatMap((p) => [p, `/rebrand${p}`])) {
      const r = await proxy(bare(path, cookie));
      assert.equal(r.status, 404, path);
      await sameAnswer(r, unknown, path);
    }
    // An encoded space or letter in a file name is no trick.
    for (const path of [
      '/assets/a%20b.png',
      '/rebrand/assets/a%20b.png',
      '/rebrand/assets/caf%C3%A9.png',
      '/rebrand/_p/open-plan/caf%C3%A9%20x.png',
      '/rebrand/open-plan/',
    ])
      assert.ok(passed(await proxy(bare(path, cookie))), path);
    // Such a path goes nowhere for Studio either: the studio gate reads no path two ways for anyone.
    const { cookie: ed } = await signIn({ name: 'Ed', team: 'Studio', kind: 'studio' });
    await sameAnswer(
      await proxy(bare('/rebrand/_p/open-plan/..%2fsecret-plan/entry.js', ed)),
      await proxy(bare('/robots.txt', ed)),
      'studio',
    );
  },
);

onAcme('a HEAD on a prototype path is held to the same rule as a GET', async () => {
  const { cookie } = await signIn();
  const head = (path: string) => new Request(`${ORIGIN}${path}`, { method: 'HEAD', headers: { cookie } });
  const refused = await proxy(head('/rebrand/_p/secret-plan/entry.js'));
  assert.equal(refused.status, 404);
  assert.equal(await refused.text(), '');
  assert.equal((await proxy(head('/rebrand/_p/all.js'))).status, 404);
  const studio = (await review().addPerson(S, root, { name: 'Ed', team: 'Studio', kind: 'studio' })).person;
  await review().setAudience(REBRAND, studio, 'secret-plan', 'client');
  assert.ok(passed(await proxy(head('/rebrand/_p/secret-plan/entry.js'))));
});

// ── The studio site: one deployment, a host per client ──────────────────────

test('studio: a host no client has is the plain 404, the same as an unknown path, before anything else', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const unknownPath = await site.through(at(ACME, '/robots.txt', { cookie }));
  assert.equal(unknownPath.status, 404);
  for (const host of [NOWHERE, 'studio.studio.test', 'www.studio.test'])
    for (const path of ['/', '/rebrand/', '/_gate/geist.woff2', `/invite/${'a'.repeat(43)}`, '/api/review']) {
      for (const request of [at(host, path), pageAt(host, path), at(host, path, { cookie })])
        await sameAnswer(await site.through(request), unknownPath, `${host}${path}`);
      await sameAnswer(
        await site.fn.fetch(direct(host, path, { cookie })),
        unknownPath,
        `files ${host}${path}`,
      );
    }
  // A known host's gate font passes before sign-in; the site serves it at the host root.
  assert.ok(passed(await site.gate(at(ACME, '/_gate/geist.woff2'))));
});

const PNG_LOGO =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('studio: the studio’s name and logo top the sign-in pages, and every known host serves the logo before sign-in', async () => {
  const site = studioSite();
  await twoClients(site);
  const r = review();
  await r.setStudioHost(root, STUDIO);
  const brand = await r.setBrand(root, { name: 'North & Co', logo: { type: 'image/png', data: PNG_LOGO } });
  const src = brand.logo?.src ?? '';
  const page = await site.gate(pageAt(ACME, '/rebrand/'));
  await assertSignInPage(page.clone());
  const html = await page.text();
  assert.match(html, /<title>North &amp; Co<\/title>/);
  assert.ok(
    html.includes(`<p class="brand"><img src="${escapeHtml(src)}" alt=""><span>North &amp; Co</span></p>`),
  );
  for (const host of [ACME, BRAVO, STUDIO]) {
    const logo = await site.gate(at(host, src));
    assert.equal(logo.status, 200, host);
    assert.equal(logo.headers.get('content-type'), 'image/png');
    assert.equal(logo.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(logo.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.equal(Buffer.from(await logo.arrayBuffer()).toString('base64'), PNG_LOGO);
  }
  // Any other address of it is checked each time; a host no client has is the plain 404.
  assert.equal((await site.gate(at(ACME, '/_gate/logo'))).headers.get('cache-control'), 'no-cache');
  assert.equal((await site.gate(at(NOWHERE, src))).status, 404);
  // Taken off: the logo is not there.
  await r.setBrand(root, { logo: null });
  assert.equal((await site.gate(at(ACME, src))).status, 404);
});

test('studio: signed out on a client host is today’s sign-in page, word for word, with no client name', async () => {
  const site = studioSite();
  await twoClients(site);
  const r = await site.gate(pageAt(ACME, '/rebrand/'));
  await assertSignInPage(r.clone());
  const html = await r.text();
  assert.equal(html, (await gatePreview(null)).html);
  assert.doesNotMatch(html, /acme|bravo|rebrand/i);
  const fn = await site.fn.fetch(direct(ACME, '/rebrand/', { 'sec-fetch-dest': 'document' }));
  assert.equal(await fn.text(), html);
});

test('studio: a cookie of another client’s host is the sign-in page there, Studio’s too, and is cleared', async () => {
  const site = studioSite();
  await twoClients(site);
  for (const kind of ['client', 'studio']) {
    const { cookie } = await signInAt(site, ACME, 'acme', kind);
    assert.ok(passed(await site.gate(at(ACME, '/', { cookie }))), kind);
    await assertSignInPage(await site.gate(pageAt(BRAVO, '/', { cookie })));
    for (const path of ['/launch/', '/launch/assets/app.js', '/api/review']) {
      const r = await site.through(at(BRAVO, path, { cookie }));
      assert.equal(r.status, 401, `${kind} ${path}`);
      assert.ok(cleared(r), `${kind} ${path}`);
      const alone = await site.fn.fetch(direct(BRAVO, path, { cookie }));
      assert.equal(alone.status, 401, `files ${kind} ${path}`);
    }
  }
});

test('studio: another client’s project is the plain 404, by page, file, API and the files function', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const studio = (await signInAt(site, ACME, 'acme', 'studio')).cookie;
  const unknown = await site.through(at(ACME, '/no-such-project/', { cookie }));
  assert.equal(unknown.status, 404);
  for (const who of [cookie, studio])
    for (const path of ['/launch/', '/launch/assets/app.js', '/launch/index.html', '/launch/api/review']) {
      await sameAnswer(await site.through(at(ACME, path, { cookie: who })), unknown, path);
      await sameAnswer(await site.fn.fetch(direct(ACME, path, { cookie: who })), unknown, `files ${path}`);
    }
  // The review function refuses it whatever the gate did: a project parameter of another client, or a bad slug.
  for (const project of ['launch', 'no-such', 'invite', 'a:b', 'A'])
    assert.equal(
      (await site.api.fetch(at(ACME, `/api/review?op=me&project=${project}`, { cookie }))).status,
      404,
    );
  // The project's own files arrive, and the review API reached below it runs in its scope.
  assert.equal(await (await site.through(at(ACME, '/rebrand/assets/app.js', { cookie }))).text(), 'acme app');
  const me = await site.through(at(ACME, '/rebrand/api/review?op=me&project=launch', { cookie }));
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { person: { client: string } }).person.client, 'acme');
});

test('studio: a signed-in person who opens a page under no project of theirs goes to their hub; anything else keeps the plain 404', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  // A link saved from an older address, and another client's project, read the same.
  for (const path of ['/reports/', '/reports', '/reports/flows/', '/launch/']) {
    const r = await site.through(pageAt(ACME, path, { cookie }));
    assert.equal(r.status, 303, path);
    assert.equal(r.headers.get('location'), '/', path);
    assert.match(r.headers.get('cache-control') ?? '', /no-store/);
  }
  // Not a page a person opened: a fetch, a POST. And signed out, the sign-in page as before.
  assert.equal((await site.through(at(ACME, '/reports/', { cookie }))).status, 404);
  assert.equal((await site.through(pageAt(ACME, '/reports/'))).status, 401);
});

test('studio: only the pointer’s build is served; a file of any other build is 404, and a page is its index.html', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const old = await site.through(at(ACME, '/rebrand/assets/old.js', { cookie }));
  assert.equal(old.status, 404);
  await sameAnswer(await site.fn.fetch(direct(ACME, '/rebrand/assets/old.js', { cookie })), old, 'files');
  for (const path of ['/rebrand/', '/rebrand', '/rebrand/open-plan/', '/rebrand/guide/x/'])
    assert.equal(await (await site.through(at(ACME, path, { cookie }))).text(), 'acme page', path);
  // A build id in the path is just a file name the build does not have.
  assert.equal((await site.through(at(ACME, `/rebrand/${OLD_A}/assets/old.js`, { cookie }))).status, 404);
  // A project whose pointer is unset serves nothing.
  await review().addProject({ client: 'acme' }, root, { slug: 'draft', name: 'Draft' });
  assert.equal((await site.through(at(ACME, '/draft/', { cookie }))).status, 404);
});

test('studio: a project with no build answers its review API as an unknown project does, from the gate and the function alone', async () => {
  const site = studioSite();
  await twoClients(site);
  await review().addProject({ client: 'acme' }, root, { slug: 'draft', name: 'Draft' });
  for (const kind of ['client', 'studio']) {
    const { cookie } = await signInAt(site, ACME, 'acme', kind);
    const unknown = await site.through(at(ACME, '/nope/api/review?op=me', { cookie }));
    assert.equal(unknown.status, 404, kind);
    await sameAnswer(await site.through(at(ACME, '/draft/api/review?op=me', { cookie })), unknown, kind);
    await sameAnswer(
      await site.api.fetch(at(ACME, '/api/review?op=me&project=draft', { cookie })),
      await site.api.fetch(at(ACME, '/api/review?op=me&project=nope', { cookie })),
      `function ${kind}`,
    );
  }
  // Once its pointer is set, the same path answers.
  await review().startBuild({ client: 'acme', project: 'draft' }, root, BUILD_A);
  await review().setBuild({ client: 'acme', project: 'draft' }, root, BUILD_A);
  const { cookie } = await signInAt(site, ACME, 'acme');
  assert.equal((await site.through(at(ACME, '/draft/api/review?op=me', { cookie }))).status, 200);
});

test('studio: the gate and the functions name the client from the forwarded host, not the URL’s', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  // The platform hands a request on with the deployment's own host in its URL and the client's as forwarded.
  const forwarded = (host: string, path: string) =>
    new Request(`https://studio-site.vercel.test${path}`, {
      headers: { accept: '*/*', cookie, 'x-forwarded-host': host },
    });
  assert.equal(await (await site.through(forwarded(ACME, '/rebrand/assets/app.js'))).text(), 'acme app');
  const me = await site.through(forwarded(ACME, '/rebrand/api/review?op=me'));
  assert.equal(((await me.json()) as { person: { client: string } }).person.client, 'acme');
  assert.equal(
    await (await site.fn.fetch(forwarded(ACME, '/api/files?path=%2Frebrand%2Fassets%2Fapp.js'))).text(),
    'acme app',
  );
  // A URL on acme's host forwarded for bravo is bravo's request: acme's cookie holds in none of them.
  const elsewhere = (path: string) => at(ACME, path, { cookie, 'x-forwarded-host': BRAVO });
  for (const r of [
    await site.through(elsewhere('/launch/assets/app.js')),
    await site.through(elsewhere('/launch/api/review?op=me')),
    await site.fn.fetch(elsewhere('/api/files?path=%2Flaunch%2Fassets%2Fapp.js')),
  ])
    assert.equal(r.status, 401);
  assert.equal((await site.api.fetch(elsewhere('/api/review?op=me&project=launch'))).status, 401);
});

/** A presentation of rebrand's with a link, its files in the live build: the link's path. */
async function deckLinked(site: ReturnType<typeof studioSite>, to: 'public' | 'password', password?: string) {
  const files = { 'index.html': 'the deck', 'assets/tour-BRDk38bD.mp4': 'tour video' };
  for (const [file, text] of Object.entries(files))
    await site.files.put(
      filePath(REBRAND, BUILD_A, ['_deck', 'secret-plan', ...file.split('/')]),
      new TextEncoder().encode(text),
      'text/plain',
    );
  const { token } = await review().setWhoSees(REBRAND, root, { prototype: 'secret-plan', for: to, password });
  return `/_deck/${token}/`;
}

test('studio: anyone with a public link opens that presentation, and nothing else of the project', async () => {
  const site = studioSite();
  await twoClients(site);
  const link = await deckLinked(site, 'public');
  const text = async (host: string, path: string, headers = {}) => {
    const r = await site.through(at(host, path, headers));
    return [r.status, await r.text()];
  };
  assert.deepEqual(await text(ACME, link), [200, 'the deck']);
  // A prototype on one of its slides is a page of the same build.
  assert.deepEqual(await text(ACME, `${link}open-plan/?embed`), [200, 'the deck']);
  assert.deepEqual(await text(ACME, `${link}assets/tour-BRDk38bD.mp4`), [200, 'tour video']);
  assert.deepEqual(await text(ACME, `${link}assets/tour-BRDk38bD.mp4`, { range: 'bytes=0-3' }), [
    206,
    'tour',
  ]);
  assert.equal((await text(ACME, `${link}notes.json`))[0], 404);
  assert.equal((await text(ACME, `${link}%2e%2e/open-plan/index.html`))[0], 401);
  const slash = await site.through(at(ACME, link.slice(0, -1)));
  assert.deepEqual([slash.status, slash.headers.get('location')], [303, link]);
  // No session comes with it, and on another client's host it is no link.
  assert.equal((await text(ACME, '/rebrand/'))[0], 401);
  assert.equal((await text(ACME, '/rebrand/_deck/secret-plan/'))[0], 401);
  assert.deepEqual(await text(BRAVO, link), [404, 'This link no longer works.']);
  const { cookie } = await signInAt(site, ACME, 'acme');
  assert.equal((await text(ACME, '/rebrand/_deck/secret-plan/index.html', { cookie }))[0], 404);
  assert.equal((await site.through(new Request(`https://${ACME}${link}`, { method: 'PUT' }))).status, 405);

  await review().setWhoSees(REBRAND, root, { prototype: 'secret-plan', for: 'internal' });
  const gone = await site.through(pageAt(ACME, link));
  assert.equal(gone.status, 404);
  assert.match(await gone.text(), /data-gate="deck-gone"/);
});

test('studio: a link with a password asks for it, and the files function asks too', async () => {
  const site = studioSite();
  await twoClients(site);
  const link = await deckLinked(site, 'password', 'open sesame');
  const locked = await site.through(pageAt(ACME, link));
  assert.equal(locked.status, 401);
  assert.match(await locked.text(), new RegExp(`<form method="post" action="${link}">`));
  assert.equal((await site.through(at(ACME, `${link}assets/tour-BRDk38bD.mp4`))).status, 401);
  assert.equal((await site.fn.fetch(direct(ACME, link))).status, 401);

  const give = (password: string, more: Record<string, string> = {}, from: From = {}) =>
    site.gate(
      new Request(`https://${ACME}${link}`, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document', ...more },
        body: new URLSearchParams({ password }),
      }),
      from,
    );
  const wrong = await give('open says me');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.match(await wrong.text(), /That password did not work/);
  assert.equal((await give('open sesame', { 'sec-fetch-site': 'cross-site' })).status, 403);

  const opened = await give('open sesame');
  assert.deepEqual([opened.status, opened.headers.get('location')], [303, link]);
  assert.ok(opened.headers.get('set-cookie')?.includes(`; Path=${link}; `));
  const cookie = cookieOf(opened);
  const read = async (c = cookie) => (await site.through(at(ACME, link, { cookie: c }))).status;
  assert.equal(await read(), 200);
  assert.equal((await site.fn.fetch(direct(ACME, link, { cookie }))).status, 200);
  assert.equal(await read(`${cookie}x`), 401);
  // It opens nothing else, ends with the password, and lasts thirty days.
  assert.equal((await site.through(at(ACME, '/rebrand/', { cookie }))).status, 401);
  await review().setWhoSees(REBRAND, root, {
    prototype: 'secret-plan',
    for: 'password',
    password: 'another',
  });
  assert.equal(await read(), 401);
  const again = cookieOf(await give('another'));
  assert.equal(await read(again), 200);
  clock += 31 * DAY_MS;
  assert.equal(await read(again), 401);

  // Ten tries a minute from one address, right or wrong.
  const from = { address: '203.0.113.7' };
  for (let i = 0; i < 10; i++) assert.equal((await give('nope nope', {}, from)).status, 401);
  assert.equal((await give('another', {}, from)).status, 429);
});

test('studio: a request for a part of a file gets that part, so a video plays on an iPhone', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const ask = async (range: string, more: Record<string, string> = {}) => {
    const r = await site.through(at(ACME, '/rebrand/assets/app.js', { cookie, range, ...more }));
    return [
      r.status,
      r.headers.get('content-range'),
      r.headers.get('content-length'),
      r.headers.get('accept-ranges'),
      await r.text(),
    ];
  };
  // What Safari asks before it plays anything, then the rest of the file.
  assert.deepEqual(await ask('bytes=0-1'), [206, 'bytes 0-1/8', '2', 'bytes', 'ac']);
  assert.deepEqual(await ask('bytes=2-'), [206, 'bytes 2-7/8', '6', 'bytes', 'me app']);
  assert.deepEqual(await ask('bytes=-3'), [206, 'bytes 5-7/8', '3', 'bytes', 'app']);
  // Several parts, nonsense, and a part that is not there: the whole file.
  for (const range of ['bytes=0-1,3-4', 'lines=1-2', 'bytes=90-'])
    assert.deepEqual(await ask(range), [200, null, '8', 'bytes', 'acme app'], range);
  // A part of a file is held to the same rules as the whole of it.
  assert.equal(
    (await site.through(at(ACME, '/rebrand/_p/secret-plan/entry.js', { cookie, range: 'bytes=0-1' }))).status,
    404,
  );
  assert.equal((await site.through(at(ACME, '/rebrand/assets/app.js', { range: 'bytes=0-1' }))).status, 401);
});

/** A comment command to the review function alone, in `project`, as the gate would have rewritten it. */
const command = (host: string, project: string, headers: Record<string, string>) =>
  new Request(`https://${host}/api/review?project=${project}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ op: 'comment.add', prototype: 'p', body: '' }),
  });

test('studio: the review function alone reads the session first, so a project that exists answers as one that does not', async () => {
  const site = studioSite();
  await twoClients(site);
  const acme = (await signInAt(site, ACME, 'acme')).cookie;
  const callers: [string, Record<string, string>][] = [
    ['signed out', {}],
    ['acme on bravo', { cookie: acme }],
  ];
  for (const [who, headers] of callers) {
    const files = await site.fn.fetch(direct(BRAVO, '/launch/assets/app.js', headers));
    assert.equal(files.status, 401, `files ${who}`);
    for (const op of ['me', 'prototypes', 'projects']) {
      const known = await site.api.fetch(at(BRAVO, `/api/review?op=${op}&project=launch`, headers));
      assert.equal(known.status, files.status, `${who} ${op}`);
      assert.equal(known.headers.get('set-cookie'), files.headers.get('set-cookie'), `${who} ${op}`);
      for (const project of ['nope', 'a:b'])
        await sameAnswer(
          known,
          await site.api.fetch(at(BRAVO, `/api/review?op=${op}&project=${project}`, headers)),
          `${who} ${op} ${project}`,
        );
    }
    // A command too: the session is read before the project, whatever the body asks for.
    const known = await site.api.fetch(command(BRAVO, 'launch', headers));
    assert.equal(known.status, files.status, `${who} POST`);
    assert.equal(known.headers.get('set-cookie'), files.headers.get('set-cookie'), `${who} POST`);
    for (const project of ['nope', 'a:b'])
      await sameAnswer(
        known,
        await site.api.fetch(command(BRAVO, project, headers)),
        `${who} POST ${project}`,
      );
  }
  // Signed in on bravo's own host, the same two projects answer apart: the one that exists, and the plain 404.
  const bravo = (await signInAt(site, BRAVO, 'bravo')).cookie;
  const own = (project: string) => at(BRAVO, `/api/review?op=me&project=${project}`, { cookie: bravo });
  assert.equal((await site.api.fetch(own('launch'))).status, 200);
  assert.equal((await site.api.fetch(own('nope'))).status, 404);
  // The command reaches the service in launch (which refuses its empty body), and nowhere in a project there is not.
  assert.equal((await site.api.fetch(command(BRAVO, 'launch', { cookie: bravo }))).status, 422);
  assert.equal((await site.api.fetch(command(BRAVO, 'nope', { cookie: bravo }))).status, 404);
});

test('studio: a file with a fingerprinted name is kept by the browser, and a page, an entry and a refusal never are', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const kept = 'private, max-age=31536000, immutable';
  for (const path of ['/rebrand/assets/app-BRDk38bD.js', '/rebrand/_p/open-plan/open-plan-CLQJ2bfl.css']) {
    // The gate's rewrite sets no cache-control of its own over the function's.
    assert.equal((await site.gate(at(ACME, path, { cookie }))).headers.get('cache-control'), null);
    for (const r of [
      await site.through(at(ACME, path, { cookie })),
      await site.fn.fetch(direct(ACME, path, { cookie })),
    ]) {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), kept);
      assert.equal(r.headers.get('etag'), null);
    }
  }
  for (const path of [
    '/rebrand/',
    '/rebrand/open-plan',
    '/rebrand/assets/app.js',
    '/rebrand/_p/open-plan/entry.js',
  ]) {
    const r = await site.through(at(ACME, path, { cookie }));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
  }
  // A fingerprinted name that is not in the build, or asked for signed out, is refused and never kept.
  for (const r of [
    await site.through(at(ACME, '/rebrand/assets/gone-BRDk38bD.js', { cookie })),
    await site.fn.fetch(direct(ACME, '/rebrand/assets/app-BRDk38bD.js')),
  ]) {
    assert.notEqual(r.status, 200);
    assert.match(r.headers.get('cache-control') ?? '', /no-store/);
  }
});

test('studio: a page costs one store fetch, the build’s index.html, with no look for a file of its name first', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const asked: string[] = [];
  const get = site.files.get.bind(site.files);
  site.files.get = (path) => {
    asked.push(path);
    return get(path);
  };
  const r = await site.fn.fetch(direct(ACME, '/rebrand/open-plan', { cookie }));
  assert.equal(await r.text(), 'acme page');
  assert.deepEqual(asked, [filePath(REBRAND, BUILD_A, ['index.html'])]);
});

test('studio: a file is sent private, no-store, with no ETag, from the gate’s rewrite and from the function alone', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const rewritten = await site.gate(at(ACME, '/rebrand/assets/app.js', { cookie }));
  assert.equal(
    rewritten.headers.get('x-pass-to'),
    `https://${ACME}/api/files?path=%2Frebrand%2Fassets%2Fapp.js`,
  );
  for (const r of [
    await site.through(at(ACME, '/rebrand/assets/app.js', { cookie })),
    await site.fn.fetch(direct(ACME, '/rebrand/assets/app.js', { cookie })),
  ]) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    assert.equal(r.headers.get('etag'), null);
    assert.equal(r.headers.get('content-type'), 'text/plain');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  const head = await site.fn.fetch(
    new Request(`https://${ACME}/api/files?path=%2Frebrand%2Fassets%2Fapp.js`, {
      method: 'HEAD',
      headers: { cookie },
    }),
  );
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const post = await site.fn.fetch(new Request(direct(ACME, '/rebrand/', { cookie }), { method: 'POST' }));
  assert.equal(post.status, 405);
});

test('studio: the files function alone refuses what the gate refuses, the same way', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const bravo = (await signInAt(site, BRAVO, 'bravo')).cookie;
  const cases: [string, string, Record<string, string>][] = [
    [ACME, '/rebrand/assets/app.js', {}],
    [ACME, '/rebrand/', { 'sec-fetch-dest': 'document' }],
    [ACME, '/rebrand/assets/app.js', { cookie: bravo }],
    [ACME, '/rebrand/_p/secret-plan/entry.js', { cookie }],
    [ACME, '/rebrand/_p/all.js', { cookie }],
    [ACME, '/rebrand/_p/open-plan/..%2fsecret-plan/entry.js', { cookie }],
    [ACME, '/launch/assets/app.js', { cookie }],
    [ACME, '/rebrand/assets/old.js', { cookie }],
    [BRAVO, '/rebrand/assets/app.js', { cookie }],
    [NOWHERE, '/rebrand/assets/app.js', { cookie }],
  ];
  for (const [host, path, headers] of cases) {
    const gated = await site.through(at(host, path, headers));
    // The sign-in page's kept path is the gate's to set: the function never meets a person's own address.
    if (gated.headers.get('set-cookie')?.startsWith('__Host-hub_next=')) gated.headers.delete('set-cookie');
    assert.ok(gated.status >= 400, `${host}${path}`);
    await sameAnswer(await site.fn.fetch(direct(host, path, headers)), gated, `${host}${path}`);
  }
  // Only the function's own path counts: whatever a request adds, the session and the boundary are its own checks.
  const forged = await site.fn.fetch(
    direct(ACME, '/rebrand/_p/secret-plan/entry.js', {
      cookie,
      'x-middleware-next': '1',
      'x-gate': 'passed',
    }),
  );
  assert.equal(forged.status, 404);
  assert.equal(
    await (await site.fn.fetch(direct(ACME, '/rebrand/_p/open-plan/entry.js', { cookie }))).text(),
    'open',
  );
  // A Studio person of the same client is held to nothing but the session.
  const studio = (await signInAt(site, ACME, 'acme', 'studio')).cookie;
  const secret = await site.fn.fetch(direct(ACME, '/rebrand/_p/secret-plan/entry.js', { cookie: studio }));
  assert.equal(await secret.text(), 'secret');
});

test('studio: a stale session is asked of the store in the gate and again in the function, and a revoke holds in both', async () => {
  const site = studioSite();
  await twoClients(site);
  const { person, cookie } = await signInAt(site, ACME, 'acme');
  goStale();
  const reissued = await site.gate(at(ACME, '/rebrand/assets/app.js', { cookie }));
  assert.match(cookieOf(reissued), /^__Host-hub_person=p5\.[a-z0-9]+\.0\.client\.acme\./);
  await review().revoke({ client: 'acme' }, root, person.id);
  for (const r of [
    await site.through(at(ACME, '/rebrand/assets/app.js', { cookie })),
    await site.fn.fetch(direct(ACME, '/rebrand/assets/app.js', { cookie })),
  ]) {
    assert.equal(r.status, 401);
    assert.ok(cleared(r));
  }
  // A store that does not answer is 503 and signs nobody out.
  const { cookie: fresh } = await signInAt(site, ACME, 'acme');
  goStale();
  store.down();
  for (const r of [
    await site.gate(at(ACME, '/rebrand/', { cookie: fresh })),
    await site.fn.fetch(direct(ACME, '/rebrand/', { cookie: fresh })),
  ]) {
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('set-cookie'), null);
  }
});

test('studio: a link is answered at the host root, only on its own client’s host', async () => {
  const site = studioSite();
  await twoClients(site);
  const { token } = await review().addPerson({ client: 'bravo' }, root, { name: 'Bea', team: 'Bravo' });
  const elsewhere = await site.gate(pageAt(ACME, `/invite/${token}`));
  assert.equal(elsewhere.status, 404);
  assert.match(await elsewhere.text(), /data-gate="used"/);
  assert.equal((await site.gate(pageAt(BRAVO, `/rebrand/invite/${token}`))).status, 401);
  const shown = await site.gate(pageAt(BRAVO, `/invite/${token}`));
  assert.equal(shown.status, 200);
  assert.match(await shown.text(), /Bea/);
  // The API's link for a new person is that root path, whichever project it was asked from.
  const { cookie } = await signInAt(site, ACME, 'acme', 'studio');
  const made = await site.through(
    new Request(`https://${ACME}/rebrand/api/review`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ op: 'people.add', name: 'Oz', team: 'Acme' }),
    }),
  );
  assert.match(((await made.json()) as { link: string }).link, /^\/invite\/[\w-]{43}$/);
});

test('studio: a host’s answer is kept a minute, so a new or archived client takes effect within 60 seconds', async () => {
  const site = studioSite();
  assert.equal((await site.gate(pageAt(ACME, '/'))).status, 404);
  await twoClients(site);
  assert.equal((await site.gate(pageAt(ACME, '/'))).status, 404);
  clock += 60_000;
  assert.equal((await site.gate(pageAt(ACME, '/'))).status, 401);
  // Archived in the store, as `client archive` will do it.
  const chosen = chooseStore(process.env);
  assert.ok(chosen && 'open' in chosen);
  const kv = chosen.open();
  const stored = JSON.parse((await kv.hget(keyOf('studio', 'clients'), 'acme')) ?? '{}');
  await kv.hset(keyOf('studio', 'clients'), 'acme', JSON.stringify({ ...stored, archivedAt: 'now' }));
  assert.equal((await site.gate(pageAt(ACME, '/'))).status, 401);
  clock += 60_000;
  assert.equal((await site.gate(pageAt(ACME, '/'))).status, 404);
  // A store that does not answer is never kept: the next request asks again.
  store.down();
  assert.equal((await site.gate(pageAt(BRAVO, '/'))).status, 503);
});

test('studio: a slug archived and added again refuses every token from before, fresh ones included', async () => {
  const site = studioSite();
  await twoClients(site);
  const client = await signInAt(site, ACME, 'acme');
  const studio = await signInAt(site, ACME, 'acme', 'studio');
  for (const { cookie } of [client, studio])
    assert.equal((await site.through(at(ACME, '/rebrand/assets/app.js', { cookie }))).status, 200);
  // Each function's instance now holds acme's record for a minute, and with it accepts these tokens.
  for (const { cookie } of [client, studio])
    assert.equal((await site.api.fetch(at(ACME, '/api/review?op=projects', { cookie }))).status, 200);
  await review().archiveClient({ client: 'acme' }, root);
  await review().forgetClient({ client: 'acme' }, root);
  // So the slug and the host stay out of reach until that minute has surely run out on every instance:
  // were acme added again inside it, an instance would show these tokens the new client's projects.
  for (const wait of [1000, REUSE_SECONDS * 1000 - 3000]) {
    clock += wait;
    for (const input of [
      { slug: 'acme', host: ACME },
      { slug: 'acme', host: 'other.studio.test' },
      { slug: 'other', host: ACME },
    ])
      await assert.rejects(review().addClient(root, { ...input, name: 'Acme' }), /archived moments ago/);
    for (const { cookie } of [client, studio]) {
      const projects = await site.api.fetch(at(ACME, '/api/review?op=projects', { cookie }));
      assert.doesNotMatch(await projects.text(), /rebrand/);
    }
  }
  clock += 3000;
  await review().addClient(root, { slug: 'acme', host: ACME, name: 'Acme' });
  await review().addProject({ client: 'acme' }, root, { slug: 'rebrand', name: 'Rebrand' });
  await review().startBuild(REBRAND, root, BUILD_A);
  await review().setBuild(REBRAND, root, BUILD_A);
  // At the first moment the slug comes back, and a minute on, well inside the session's five minutes:
  // the tokens are still fresh, and never see the new client.
  for (const { cookie } of [client, studio]) {
    const projects = await site.api.fetch(at(ACME, '/api/review?op=projects', { cookie }));
    assert.ok([401, 404].includes(projects.status));
    assert.doesNotMatch(await projects.text(), /rebrand/);
  }
  clock += 61_000;
  for (const { cookie } of [client, studio]) {
    await assertSignInPage(await site.gate(pageAt(ACME, '/', { cookie })));
    for (const path of ['/rebrand/assets/app.js', '/rebrand/api/review?op=me'])
      assert.equal((await site.through(at(ACME, path, { cookie }))).status, 401, path);
    assert.equal((await site.fn.fetch(direct(ACME, '/rebrand/assets/app.js', { cookie }))).status, 401);
    assert.equal((await site.api.fetch(at(ACME, '/api/review?op=me', { cookie }))).status, 401);
  }
  // A link of the new client signs in as before.
  const fresh = await signInAt(site, ACME, 'acme');
  assert.equal(
    (await site.through(at(ACME, '/rebrand/assets/app.js', { cookie: fresh.cookie }))).status,
    200,
  );
});

test('studio: a Client’s project page asks about the prototype on every request; hub paths pass without', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const refused = await site.through(at(ACME, '/rebrand/secret-plan/', { cookie }));
  assert.equal(refused.status, 404);
  assert.equal(await (await site.through(at(ACME, '/rebrand/open-plan/', { cookie }))).text(), 'acme page');
  await review().setAudience(REBRAND, root, 'open-plan', 'internal');
  assert.equal((await site.through(at(ACME, '/rebrand/open-plan/', { cookie }))).status, 404);
  for (const path of ['/', '/index.html', '/assets/hub.js', '/api/review'])
    assert.ok(passed(await site.gate(at(ACME, path, { cookie }))), path);
});

// A tab, a newline or a carriage return is dropped by a URL parser, so `.<tab>.` reaches a store as `..`;
// `?` and `#` cut the URL. Each path below would, read that way, leave the pointer's build of rebrand.
const OUT_OF_BUILD = [
  '/rebrand/assets/.%09./_p/all.js',
  '/rebrand/assets/.%09./_p/secret-plan/entry.js',
  '/rebrand/assets/.%0A./_p/secret-plan/entry.js',
  '/rebrand/assets/.%0D./_p/secret-plan/entry.js',
  `/rebrand/assets/.%09./.%09./.%09./.%09./bravo/launch/${BUILD_B}/index.html`,
  `/rebrand/assets/.%09./.%09./${OLD_A}/assets/old.js`,
  '/rebrand/assets/app.js%3Fx',
  '/rebrand/assets/app.js%23x',
  '/rebrand/assets/%20app.js',
];

test('studio: a path segment a URL parser would rewrite is the plain 404, from the gate itself and the function alone', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const unknown = await site.through(at(ACME, '/rebrand/_p/all.js', { cookie }));
  assert.equal(unknown.status, 404);
  for (const path of OUT_OF_BUILD) {
    const gated = await site.gate(at(ACME, path, { cookie }));
    assert.equal(gated.headers.get('x-pass-to'), null, path);
    await sameAnswer(gated, unknown, path);
    await sameAnswer(await site.fn.fetch(direct(ACME, path, { cookie })), unknown, `files ${path}`);
  }
  const raw = await site.fn.fetch(at(ACME, '/api/files?path=/rebrand/assets/.%09./_p/all.js', { cookie }));
  await sameAnswer(raw, unknown, 'files, the tab sent raw');
});

/** The SDK's own undici, so a faked store sits under the fetch `@vercel/blob` really calls. */
type Undici = {
  MockAgent: new () => {
    disableNetConnect(): void;
    get(origin: string): {
      intercept(o: { path: () => boolean; method: string }): {
        reply(cb: (o: { path: string }) => { statusCode: number; data: string; responseOptions: object }): {
          persist(): void;
        };
      };
    };
  };
  getGlobalDispatcher(): unknown;
  setGlobalDispatcher(d: unknown): void;
};
const undici = createRequire(import.meta.resolve('@vercel/blob'))('undici') as Undici;

test('studio: over the Blob adapter, the store is asked for nothing outside the pointer’s build', async () => {
  const site = studioSite(blobFiles('vercel_blob_rw_storeid_secret'));
  await twoClients(site);
  await site.files.put(
    filePath(REBRAND, BUILD_A, ['_p', 'all.js']),
    new TextEncoder().encode('all'),
    'text/plain',
  );
  // The store answers by the path its URL names, after the URL parser has read it, as the real one does.
  const stored = new Map<string, string>();
  for (const path of await site.files.list('c/'))
    stored.set(path, await new Response((await site.files.get(path))?.body).text());
  const asked: string[] = [];
  const before = undici.getGlobalDispatcher();
  const agent = new undici.MockAgent();
  agent.disableNetConnect();
  agent
    .get('https://storeid.private.blob.vercel-storage.com')
    .intercept({ path: () => true, method: 'GET' })
    .reply(({ path }) => {
      asked.push(path);
      const text = stored.get(decodeURIComponent(path.slice(1)));
      const headers = { 'content-type': 'text/plain' };
      return { statusCode: text === undefined ? 404 : 200, data: text ?? '', responseOptions: { headers } };
    })
    .persist();
  undici.setGlobalDispatcher(agent);
  try {
    const { cookie } = await signInAt(site, ACME, 'acme');
    assert.equal(
      await (await site.through(at(ACME, '/rebrand/assets/app.js', { cookie }))).text(),
      'acme app',
    );
    assert.equal(
      await (await site.through(at(ACME, '/rebrand/_p/open-plan/entry.js', { cookie }))).text(),
      'open',
    );
    const unknown = await site.through(at(ACME, '/rebrand/_p/all.js', { cookie }));
    assert.equal(unknown.status, 404);
    for (const path of OUT_OF_BUILD) {
      await sameAnswer(await site.through(at(ACME, path, { cookie })), unknown, path);
      await sameAnswer(await site.fn.fetch(direct(ACME, path, { cookie })), unknown, `files ${path}`);
    }
    const raw = await site.fn.fetch(at(ACME, '/api/files?path=/rebrand/assets/.%09./_p/all.js', { cookie }));
    await sameAnswer(raw, unknown, 'files, the tab sent raw');
    // Only the two plain files were ever asked for: every trick was refused before the store.
    assert.deepEqual(asked, [
      `/c/acme/rebrand/${BUILD_A}/assets/app.js`,
      `/c/acme/rebrand/${BUILD_A}/_p/open-plan/entry.js`,
    ]);
  } finally {
    undici.setGlobalDispatcher(before);
  }
});

test('studio: a site not set up says so in one line on every host, naming no command, studio or client, and signs nobody out', async () => {
  const site = studioSite();
  await twoClients(site);
  const { cookie } = await signInAt(site, ACME, 'acme');
  const { token } = await review().addPerson({ client: 'acme' }, root, { name: 'Oz', team: 'Acme' });
  const quiet = console.error;
  console.error = () => {};
  try {
    // Each store name gone, a second database named beside this one, no secret, a short one.
    for (const [name, value] of [
      ...Object.keys(store.env).map((n) => [n, undefined] as const),
      ...Object.entries(store.rival),
      ['GATE_SECRET', undefined],
      ['GATE_SECRET', 'short'],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
      for (const stale of [false, true]) {
        if (stale) goStale();
        for (const r of [
          await site.gate(pageAt(ACME, '/')),
          await site.gate(at(BRAVO, '/launch/')),
          await site.gate(at(NOWHERE, '/')),
          await site.fn.fetch(direct(ACME, '/rebrand/index.html')),
          await site.gate(pageAt(ACME, `/invite/${token}`)),
          await site.gate(
            new Request(`https://${ACME}/invite/${token}`, {
              method: 'POST',
              headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
            }),
          ),
          // A Client signed in, fresh or stale, on a prototype's file and on the hub: never a pass.
          await site.gate(at(ACME, '/rebrand/_p/open-plan/entry.js', { cookie })),
          await site.gate(at(ACME, '/', { cookie })),
          await site.fn.fetch(direct(ACME, '/rebrand/_p/open-plan/entry.js', { cookie })),
        ]) {
          assert.equal(r.status, 503, `${name} ${stale}`);
          assert.equal(await r.text(), 'This site is not set up yet.');
          // Not an outage that passes: no Retry-After, and the cookie stays.
          assert.equal(r.headers.get('retry-after'), null);
          assert.equal(r.headers.get('set-cookie'), null);
        }
        const api = await site.api.fetch(at(ACME, '/api/review?op=me', { cookie }));
        assert.equal(api.status, 503);
        assert.deepEqual(await api.json(), { error: 'This site is not set up yet.' });
      }
      Object.assign(process.env, env);
      for (const n of Object.keys(store.rival)) delete process.env[n];
    }
  } finally {
    console.error = quiet;
  }
  // Set up again, nothing was lost: the session holds and the unused link still signs in once.
  assert.ok(passed(await site.gate(at(ACME, '/', { cookie }))));
  const used = await site.gate(
    new Request(`https://${ACME}/invite/${token}`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    }),
  );
  assert.equal(used.status, 303);
});

test('studio: the host proof answers only its own ask on its own client’s host; anything else is what any hub path answers', async () => {
  const site = studioSite();
  await twoClients(site);
  const { ask, answer } = await review().startProof({ client: 'acme' }, root);
  const proofAt = (host: string, given: string, init: RequestInit = {}) =>
    new Request(`https://${host}/_gate/proof/${given}`, { headers: { accept: '*/*' }, ...init });
  const proved = await site.through(proofAt(ACME, ask));
  assert.equal(proved.status, 200);
  assert.equal(await proved.clone().text(), answer);
  assert.match(proved.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(proved.headers.get('set-cookie'), null);
  // Signed out, a wrong ask, another client's host, a HEAD or a POST: the answer any hub path gets.
  const signedOut = await site.through(at(ACME, '/_gate/nothing-here'));
  assert.equal(signedOut.status, 401);
  const other = await site.through(at(BRAVO, '/_gate/nothing-here'));
  for (const [r, like, what] of [
    [await site.through(proofAt(ACME, 'x'.repeat(43))), signedOut, 'wrong ask'],
    [await site.through(proofAt(ACME, answer)), signedOut, 'the answer as an ask'],
    [await site.through(proofAt(BRAVO, ask)), other, 'another client’s host'],
    [
      await site.through(proofAt(ACME, ask, { method: 'POST', body: '' })),
      await site.through(new Request(`https://${ACME}/_gate/nothing-here`, { method: 'POST', body: '' })),
      'POST',
    ],
  ] as const)
    await sameAnswer(r, like, what);
  const head = await site.through(proofAt(ACME, ask, { method: 'HEAD' }));
  assert.equal(head.status, 401);
  // A host no client has is the plain 404, the proof's path too.
  await sameAnswer(
    await site.through(proofAt(NOWHERE, ask)),
    await site.through(at(NOWHERE, '/')),
    'unknown host',
  );
  assert.equal((await site.through(proofAt(NOWHERE, ask))).status, 404);
  // Signed in, a wrong ask goes on as any hub path does.
  const { cookie } = await signInAt(site, ACME, 'acme');
  assert.ok(passed(await site.gate(proofAt(ACME, 'x'.repeat(43), { headers: { cookie } }))));
  // A new proof ends the old one, and an ended proof answers nothing.
  const next = await review().startProof({ client: 'acme' }, root);
  await sameAnswer(await site.through(proofAt(ACME, ask)), signedOut, 'replaced ask');
  assert.equal(await (await site.through(proofAt(ACME, next.ask))).text(), next.answer);
  await review().endProof({ client: 'acme' }, root);
  await sameAnswer(await site.through(proofAt(ACME, next.ask)), signedOut, 'ended proof');
});

// ── The studio's own host and the handoff ───────────────────────────────────

const STUDIO = 'studio.studio.test';
const INTERNAL = 'internal.studio.test';

/** Both clients added (their hosts proven), the studio's own host set, and a Studio person signed in there. */
async function studioHostSite(mail: { mailer?: Mailer | null } = {}) {
  const site = studioSite(undefined, undefined, mail);
  await twoClients(site);
  const r = review();
  await r.endProof({ client: 'acme' }, root);
  await r.endProof({ client: 'bravo' }, root);
  await r.setStudioHost(root, STUDIO);
  const ed = await r.addStudioPerson(root, { name: 'Ed', team: 'Studio' });
  const { token } = await r.newStudioLink(root, ed.id);
  const used = await site.gate(
    new Request(`https://${STUDIO}/invite/${token}`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    }),
  );
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), '/');
  return { site, ed, cookie: cookieOf(used) };
}

/** The studio hub's Open: a same-origin form POST on the studio's host. */
const openOn = (cookie: string, body: string, headers: Record<string, string> = {}) =>
  new Request(`https://${STUDIO}/_gate/handoff`, {
    method: 'POST',
    headers: {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'document',
      ...headers,
    },
    body,
  });

/** A handoff's token, from where the studio's host sent the browser: always the client's stored host. */
function handoffTo(r: Response, host: string): string {
  assert.equal(r.status, 303);
  const to = new URL(r.headers.get('location') ?? '');
  assert.equal(to.origin, `https://${host}`);
  const token = to.pathname.match(/^\/_gate\/handoff\/([\w-]{43})$/)?.[1];
  assert.ok(token, to.href);
  assert.equal(to.search + to.hash, '');
  return token;
}

const claimAt = (host: string, token: string, headers: Record<string, string> = {}) =>
  at(host, `/_gate/handoff/${token}`, headers);

test('studio host: a Studio person’s link signs in there, and / is the studio hub, /api/review its data', async () => {
  const { site, cookie } = await studioHostSite();
  const hub = await site.gate(pageAt(STUDIO, '/', { cookie }));
  assert.equal(new URL(hub.headers.get('x-pass-to') ?? '').pathname, '/studio.html');
  assert.match(hub.headers.get('cache-control') ?? '', /private, no-store/);
  for (const path of ['/_studio/studio-abc.js', '/api/review', '/favicon.svg'])
    assert.ok(passed(await site.gate(at(STUDIO, path, { cookie }))), path);
  const listed = await site.api.fetch(at(STUDIO, '/api/review?op=clients', { cookie }));
  assert.equal(listed.status, 200);
  assert.deepEqual(await listed.json(), {
    clients: [
      {
        slug: 'acme',
        name: 'Acme',
        host: ACME,
        waiting: false,
        projects: [{ slug: 'rebrand', name: 'Rebrand', built: true, repo: false }],
        requests: [],
      },
      {
        slug: 'bravo',
        name: 'Bravo',
        host: BRAVO,
        waiting: false,
        projects: [{ slug: 'launch', name: 'Launch', built: true, repo: false }],
        requests: [],
      },
    ],
  });
  const me = await site.api.fetch(at(STUDIO, '/api/review?op=me', { cookie }));
  assert.deepEqual(((await me.json()) as { client: string }).client, 'studio');
  // The studio's host runs the studio hub's ops alone: a client host's are unknown here.
  for (const op of ['projects', 'prototypes', 'controls', 'comments&prototype=open-plan'])
    assert.equal((await site.api.fetch(at(STUDIO, `/api/review?op=${op}`, { cookie }))).status, 400, op);
  // Nothing of a client's host is answered here, whoever asks: the plain 404.
  const unknown = await site.gate(at(STUDIO, '/robots.txt', { cookie }));
  assert.equal(unknown.status, 404);
  for (const path of [
    '/index.html',
    '/assets/index.js',
    '/rebrand/',
    '/rebrand/assets/app.js',
    '/rebrand/api/review',
    '/api/files',
    '/_gate/proof/x',
    '/studio.html',
    '/_studio',
    '/_studio/.%09./x',
  ]) {
    await sameAnswer(await site.through(at(STUDIO, path, { cookie })), unknown, path);
    await sameAnswer(await site.through(at(STUDIO, path)), unknown, `signed out ${path}`);
  }
  await sameAnswer(
    await site.fn.fetch(direct(STUDIO, '/rebrand/assets/app.js', { cookie })),
    unknown,
    'files',
  );
  // A stale session is asked of the store again, and re-issued.
  goStale();
  const again = await site.gate(pageAt(STUDIO, '/', { cookie }));
  assert.ok(passed(again));
  assert.match(again.headers.get('set-cookie') ?? '', /__Host-hub_person=p5\./);
});

test('studio host: a Client’s cookie, or none, gets the sign-in page a client host shows, word for word; a Client’s link is an unknown one', async () => {
  const { site } = await studioHostSite();
  const signInHtml = (await gatePreview(null)).html;
  const client = await signInAt(site, ACME, 'acme');
  const studioOnAcme = (await signInAt(site, ACME, 'acme', 'studio')).cookie;
  for (const [who, headers] of [
    ['signed out', {}],
    ['a Client', { cookie: client.cookie }],
    ['Studio signed in on acme', { cookie: studioOnAcme }],
  ] as const) {
    const r = await site.gate(pageAt(STUDIO, '/', headers));
    await assertSignInPage(r.clone());
    assert.equal(await r.text(), signInHtml, who);
    for (const path of ['/api/review?op=clients', '/_studio/studio-abc.js'])
      assert.equal((await site.through(at(STUDIO, path, headers))).status, 401, `${who} ${path}`);
    const alone = await site.api.fetch(at(STUDIO, '/api/review?op=clients', headers));
    assert.equal(alone.status, 401, `${who}, the review function alone`);
    assert.equal(
      (await site.gate(openOn(headers.cookie ?? '', 'client=acme'))).status,
      401,
      `${who} asks for a handoff`,
    );
  }
  // A cookie that does not hold here is cleared.
  assert.ok(cleared(await site.gate(pageAt(STUDIO, '/', { cookie: client.cookie }))));
  // A Client's link reads as an unknown link: the used page on GET and POST, word for word, and it is not used up.
  const { token } = await review().addPerson({ client: 'acme' }, root, { name: 'Oz', team: 'Acme' });
  const unknownLink = await site.gate(pageAt(STUDIO, `/invite/${'u'.repeat(43)}`));
  assert.equal(unknownLink.status, 404);
  assert.match(await unknownLink.clone().text(), /data-gate="used"/);
  await sameAnswer(await site.gate(pageAt(STUDIO, `/invite/${token}`)), unknownLink, 'a Client’s link, GET');
  const posted = await site.gate(
    new Request(`https://${STUDIO}/invite/${token}`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    }),
  );
  await sameAnswer(posted, unknownLink, 'a Client’s link, POST');
  assert.equal((await site.gate(pageAt(ACME, `/invite/${token}`))).status, 200);
});

test('a client host answers the studio hub’s page and its op as any unknown path and op, whoever asks', async () => {
  const { site } = await studioHostSite();
  for (const kind of ['client', 'studio']) {
    const { cookie } = await signInAt(site, ACME, 'acme', kind);
    const unknown = await site.through(at(ACME, '/robots.txt', { cookie }));
    assert.equal(unknown.status, 404);
    for (const path of ['/studio.html', '/_studio/studio-abc.js', '/_studio/'])
      await sameAnswer(await site.through(at(ACME, path, { cookie })), unknown, `${kind} ${path}`);
    // Below a project the gate rewrites to the review function; at the root it passes the request on to it.
    const asked = await site.through(at(ACME, '/rebrand/api/review?op=clients', { cookie }));
    assert.equal(asked.status, 400, kind);
    await sameAnswer(
      asked,
      await site.through(at(ACME, '/rebrand/api/review?op=no-such-op', { cookie })),
      kind,
    );
    await sameAnswer(
      await site.api.fetch(at(ACME, '/api/review?op=clients', { cookie })),
      await site.api.fetch(at(ACME, '/api/review?op=no-such-op', { cookie })),
      `${kind}, the review function alone`,
    );
  }
});

test('internal space: Studio opens it from the studio’s host; a Client session is never one there (internal.md)', async () => {
  const { site, ed, cookie } = await studioHostSite();
  const r = review();
  const space = await r.addClient(root, { slug: 'internal', host: INTERNAL, name: 'Internal' });
  await r.endProof({ client: 'internal' }, root);
  const token = handoffTo(await site.gate(openOn(cookie, 'client=internal')), INTERNAL);
  const onIt = cookieOf(await site.gate(claimAt(INTERNAL, token)));
  assert.ok(passed(await site.gate(at(INTERNAL, '/', { cookie: onIt }))));
  const me = await site.api.fetch(at(INTERNAL, '/api/review?op=me', { cookie: onIt }));
  assert.equal(((await me.json()) as { person: { id: string } }).person.id, ed.id);
  // A Client's claim signed to the space itself, which no link or handoff ever makes, signs out all the same.
  const keys = readGate(process.env);
  assert.ok(keys);
  const rae = (await r.addPerson(S, root, { name: 'Rae', team: 'Acme' })).person;
  const forged = await issuePersonToken(
    { ...keys, client: 'internal', since: space.createdAt },
    rae,
    null,
    new Date(clock),
  );
  const refused = await site.gate(at(INTERNAL, '/', { cookie: `__Host-hub_person=${forged}` }));
  assert.equal(refused.status, 401);
  assert.ok(cleared(refused));
});

test('a handoff opens the client’s hub on its host once, with that host’s own Studio cookie', async () => {
  const { site, ed, cookie } = await studioHostSite();
  const token = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  const claimed = await site.gate(claimAt(ACME, token));
  assert.equal(claimed.status, 303);
  assert.equal(claimed.headers.get('location'), '/');
  const onAcme = cookieOf(claimed);
  assert.match(onAcme, /^__Host-hub_person=p5\.[a-z0-9]+\.0\.studio\.acme\./);
  assert.match(claimed.headers.get('set-cookie') ?? '', /HttpOnly; Secure; SameSite=Lax/);
  // Signed in on acme as Ed, a Studio person: the internal prototype and the API both open.
  assert.equal(
    await (await site.through(at(ACME, '/rebrand/_p/secret-plan/entry.js', { cookie: onAcme }))).text(),
    'secret',
  );
  const me = await site.through(at(ACME, '/rebrand/api/review?op=me', { cookie: onAcme }));
  assert.equal(((await me.json()) as { person: { id: string } }).person.id, ed.id);
  // Once: the same token again is a used link's page, and sets nothing.
  const again = await site.gate(claimAt(ACME, token, { 'sec-fetch-dest': 'document' }));
  assert.equal(again.status, 404);
  assert.match(await again.text(), /data-gate="used"/);
  assert.equal(again.headers.get('set-cookie'), null);
  // Two claims at once sign in one browser.
  const twice = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  const both = await Promise.all([site.gate(claimAt(ACME, twice)), site.gate(claimAt(ACME, twice))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [303, 404]);
  // A HEAD or a POST uses nothing up.
  const kept = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  for (const method of ['HEAD', 'POST'])
    assert.equal(
      (await site.gate(new Request(`https://${ACME}/_gate/handoff/${kept}`, { method }))).status,
      405,
    );
  assert.equal((await site.gate(claimAt(ACME, kept))).status, 303);
});

test('a handoff made for one client opens nothing on another client’s host or the studio’s, and stays good for its own', async () => {
  const { site, cookie } = await studioHostSite();
  const token = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  const unknownLink = await site.gate(claimAt(BRAVO, 'z'.repeat(43)));
  const onBravo = await site.gate(claimAt(BRAVO, token));
  await sameAnswer(onBravo, unknownLink, 'on bravo');
  assert.equal(onBravo.status, 404);
  const onStudio = await site.gate(claimAt(STUDIO, token));
  await sameAnswer(onStudio, await site.gate(at(STUDIO, '/robots.txt')), 'on the studio host');
  // Through the files function alone, the claim's path is a file of no project.
  assert.equal((await site.fn.fetch(direct(ACME, `/_gate/handoff/${token}`))).status, 401);
  assert.equal((await site.gate(claimAt(ACME, token))).status, 303);
});

test('a handoff is good for 60 seconds only', async () => {
  const { site, cookie } = await studioHostSite();
  const late = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  const onTime = handoffTo(await site.gate(openOn(cookie, 'client=acme')), ACME);
  clock += 59_000;
  assert.equal((await site.gate(claimAt(ACME, onTime))).status, 303);
  clock += 1_000;
  const r = await site.gate(claimAt(ACME, late, { 'sec-fetch-dest': 'document' }));
  assert.equal(r.status, 404);
  assert.match(await r.text(), /data-gate="used"/);
  assert.equal(r.headers.get('set-cookie'), null);
});

test('no handoff for a client still being added or archived, or a project it has not built', async () => {
  const { site, cookie } = await studioHostSite();
  const r = review();
  await r.addClient(root, { slug: 'carol', host: 'carol.studio.test', name: 'Carol' });
  await r.addProject({ client: 'acme' }, root, { slug: 'draft', name: 'Draft' });
  const made = handoffTo(await site.gate(openOn(cookie, 'client=bravo')), BRAVO);
  await r.archiveClient({ client: 'bravo' }, root);
  const unknown = await site.gate(openOn(cookie, 'client=nobody'));
  assert.equal(unknown.status, 404);
  for (const body of [
    'client=carol',
    'client=bravo',
    'client=acme&project=draft',
    'client=acme&project=launch',
  ])
    await sameAnswer(await site.gate(openOn(cookie, body)), unknown, body);
  // One made before the archive opens nothing after it.
  assert.equal((await site.gate(claimAt(BRAVO, made))).status, 404);
  const listed = (await (await site.api.fetch(at(STUDIO, '/api/review?op=clients', { cookie }))).json()) as {
    clients: { slug: string; waiting: boolean; projects: { slug: string; built: boolean }[] }[];
  };
  assert.deepEqual(
    listed.clients.map((c) => [c.slug, c.waiting, c.projects.map((p) => `${p.slug}:${p.built}`)]),
    [
      ['acme', false, ['draft:false', 'rebrand:true']],
      ['carol', true, []],
    ],
  );
});

test('a handoff’s redirect is the client’s stored host and a checked slug: nothing the request sends can steer it', async () => {
  const { site, cookie } = await studioHostSite();
  const unknown = await site.gate(openOn(cookie, 'client=nobody'));
  for (const body of [
    'client=acme&project=..%2Flaunch',
    'client=acme&project=rebrand%2F..%2F..',
    'client=acme&project=%2F%2Fevil.test',
    'client=acme&project=rebrand%3Fx',
    'client=acme.evil.test',
    'client=..%2Fbravo',
    `client=${encodeURIComponent('https://evil.test')}`,
    'client=ACME',
    'client=',
    '',
  ])
    await sameAnswer(await site.gate(openOn(cookie, body)), unknown, body);
  // Extra fields, a query, a forwarded host for the studio and a look-alike URL change nothing.
  const steered = await site.gate(
    new Request(`https://evil.test/_gate/handoff?host=evil.test&project=launch`, {
      method: 'POST',
      headers: {
        cookie,
        'x-forwarded-host': STUDIO,
        'content-type': 'application/x-www-form-urlencoded',
        'sec-fetch-site': 'same-origin',
      },
      body: 'client=acme&project=rebrand&host=evil.test&location=https%3A%2F%2Fevil.test',
    }),
  );
  const token = handoffTo(steered, ACME);
  // The claim's own query is not read either: it goes on to the stored project.
  const claimed = await site.gate(at(ACME, `/_gate/handoff/${token}?project=launch&to=https://evil.test`));
  assert.equal(claimed.status, 303);
  assert.equal(claimed.headers.get('location'), '/rebrand/');
  // A cross-site POST, a GET, or no form at all opens nothing.
  assert.equal(
    (await site.gate(openOn(cookie, 'client=acme', { 'sec-fetch-site': 'cross-site' }))).status,
    403,
  );
  assert.equal(
    (await site.gate(openOn(cookie, 'client=acme', { 'content-type': 'application/json' }))).status,
    400,
  );
  assert.equal((await site.gate(at(STUDIO, '/_gate/handoff', { cookie }))).status, 405);
});

test('a handoff reads the Studio person from the store, so a revoke within the cookie’s five minutes opens nothing', async () => {
  const { site, ed, cookie } = await studioHostSite();
  await review().revoke({ client: 'acme' }, root, ed.id);
  // The cookie is fresh, so the hub page still passes on the signature, but a handoff asks the store.
  assert.ok(passed(await site.gate(pageAt(STUDIO, '/', { cookie }))));
  assert.equal((await site.gate(openOn(cookie, 'client=acme'))).status, 401);
  assert.equal((await site.api.fetch(at(STUDIO, '/api/review?op=clients', { cookie }))).status, 401);
  goStale();
  await assertSignInPage(await site.gate(pageAt(STUDIO, '/', { cookie })));
});

test('studio host: a Studio person’s link used or expired, reopened there, is the used page with its way in', async () => {
  const { site, ed, cookie } = await studioHostSite();
  const { token } = await review().newStudioLink(root, ed.id);
  const post = () =>
    site.gate(
      new Request(`https://${STUDIO}/invite/${token}`, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
      }),
    );
  assert.equal((await post()).status, 303);
  for (const r of [await site.gate(pageAt(STUDIO, `/invite/${token}`, { cookie })), await post()]) {
    assert.equal(r.status, 404);
    const html = await r.text();
    assert.match(html, /data-gate="used"/);
    // There `/` is the list of clients, and the page says so.
    assert.match(html, /<a class="go" href="\/">Open the clients<\/a>/);
    assert.match(html, /If this device is already signed in, open the clients\./);
    assert.doesNotMatch(html, /prototypes/);
  }
  // A client's host keeps its own words: there `/` is the prototypes.
  const used = await site.gate(pageAt(ACME, `/invite/${'u'.repeat(43)}`));
  assert.match(await used.text(), /<a class="go" href="\/">Open the prototypes<\/a>/);
  const late = await review().newStudioLink(root, ed.id);
  clock += 15 * DAY_MS;
  const expired = await site.gate(pageAt(STUDIO, `/invite/${late.token}`));
  assert.equal(expired.status, 404);
  assert.match(await expired.text(), /data-gate="used"/);
});

test('studio host: a handoff that cannot start is a gate page for a browser, with the way back, and text for anything else', async () => {
  const { site, ed, cookie } = await studioHostSite();
  const r = await site.gate(openOn(cookie, 'client=nobody'));
  assert.equal(r.status, 404);
  assert.match(r.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const html = await r.text();
  assert.match(html, /data-gate="stopped"/);
  assert.match(html, /cannot be opened now/);
  assert.match(html, /<a class="go" href="\/">Back to the clients<\/a>/);
  assert.equal(html, (await gatePreview('stopped')).html);
  // A fetch gets the same words as text.
  const fetched = await site.gate(openOn(cookie, 'client=nobody', { 'sec-fetch-dest': 'empty' }));
  assert.equal(fetched.status, 404);
  assert.match(fetched.headers.get('content-type') ?? '', /text\/plain/);
  assert.match(await fetched.text(), /^This client or project cannot be opened now/);
  // No form at all: the same page, 400.
  const bare = await site.gate(openOn(cookie, 'client=acme', { 'content-type': 'text/plain' }));
  assert.equal(bare.status, 400);
  assert.match(await bare.text(), /data-gate="stopped"/);
  // A store that does not answer: the page, 503, to try again.
  store.down();
  const down = await site.gate(openOn(cookie, 'client=acme'));
  assert.equal(down.status, 503);
  assert.equal(down.headers.get('retry-after'), '30');
  assert.match(await down.text(), /data-gate="stopped"[\s\S]*did not answer/);
  store.up();
  // Revoked since the cookie was stamped: the sign-in page, and the cookie cleared.
  await review().revoke({ client: 'acme' }, root, ed.id);
  const revoked = await site.gate(openOn(cookie, 'client=acme'));
  await assertSignInPage(revoked.clone());
  assert.ok(cleared(revoked));
});

test('studio host: its proof answers only its own ask, on a GET, before any session; anything else is the plain 404', async () => {
  const { site } = await studioHostSite();
  const { ask, answer } = await review().startStudioProof(root);
  const proofAt = (host: string, given: string, init: RequestInit = {}) =>
    new Request(`https://${host}/_gate/proof/${given}`, { headers: { accept: '*/*' }, ...init });
  const proved = await site.gate(proofAt(STUDIO, ask));
  assert.equal(proved.status, 200);
  assert.equal(await proved.text(), answer);
  const unknown = await site.gate(at(STUDIO, '/robots.txt'));
  for (const [r, what] of [
    [await site.gate(proofAt(STUDIO, 'x'.repeat(43))), 'wrong ask'],
    [await site.gate(proofAt(STUDIO, answer)), 'the answer as an ask'],
    [await site.gate(proofAt(STUDIO, ask, { method: 'POST', body: '' })), 'POST'],
  ] as const)
    await sameAnswer(r, unknown, what);
  // Not on a client's host: there it is a hub path, which a client's proof alone answers.
  const signedOut = await site.through(at(ACME, '/_gate/nothing-here'));
  await sameAnswer(await site.through(proofAt(ACME, ask)), signedOut, 'on acme');
  await review().endStudioProof(root);
  assert.equal(await review().studioHostProven(root), true);
  await sameAnswer(await site.gate(proofAt(STUDIO, ask)), unknown, 'ended');
});

// ── People on the studio hub ────────────────────────────────────────────────

/** A review API command, as the hub sends one: same-origin JSON. */
const post = (host: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Request(`https://${host}/api/review`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
      origin: `https://${host}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
type Answer = { person: Person; link: string; people: Person[]; access: string; error: string };
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Answer });
/** A request as the deployment runs it: the gate, then the review function, which /api/review at the root reaches as it is. */
async function viaGate(site: ReturnType<typeof studioSite>, r: Request): Promise<Response> {
  const g = await site.through(r.clone());
  return g.headers.get('x-pass') === 'next' ? site.api.fetch(r) : g;
}

test('studio host: a Studio person manages each client’s people and the studio’s own, each link on the host it signs in on', async () => {
  const { site, cookie } = await studioHostSite();
  const go = (body: Record<string, unknown>) => viaGate(site, post(STUDIO, body, { cookie })).then(read);
  const ask = (query: string) => viaGate(site, at(STUDIO, `/api/review?${query}`, { cookie })).then(read);
  // A Client of acme, from acme's section: their link is on acme's host, and signs in there only.
  const oz = await go({ op: 'people.add', client: 'acme', name: 'Oz', kind: 'client' });
  assert.equal(oz.status, 200);
  assert.equal(oz.body.person.client, 'acme');
  assert.equal(oz.body.person.team, 'Acme');
  assert.match(oz.body.link, new RegExp(`^https://${ACME.replaceAll('.', '\\.')}/invite/[\\w-]{43}$`));
  const token = oz.body.link.split('/invite/')[1];
  assert.equal((await site.gate(pageAt(STUDIO, `/invite/${token}`))).status, 404);
  assert.equal((await site.gate(pageAt(BRAVO, `/invite/${token}`))).status, 404);
  assert.equal((await site.gate(pageAt(ACME, `/invite/${token}`))).status, 200);
  // acme's section lists acme's people alone, and its default access; bravo's has none of them.
  const acme = await ask('op=people&client=acme');
  assert.deepEqual(
    acme.body.people.map((p) => [p.name, p.client]),
    [['Oz', 'acme']],
  );
  assert.equal(
    acme.body.people.some((p) => 'epoch' in p),
    false,
  );
  assert.deepEqual((await ask('op=people&client=bravo')).body.people, []);
  assert.equal((await ask('op=access&client=acme')).body.access, '3m');
  // Every People control, for acme's person.
  const id = oz.body.person.id;
  for (const op of ['people.link', 'people.signOut']) {
    const r = await go({ op, client: 'acme', id });
    assert.equal(r.status, 200, op);
    assert.match(r.body.link, new RegExp(`^https://${ACME.replaceAll('.', '\\.')}/invite/`), op);
  }
  assert.notEqual(
    (await go({ op: 'people.access', client: 'acme', id, access: '6m' })).body.person.accessEndsAt,
    null,
  );
  // From bravo's section, acme's person is no one.
  assert.equal((await go({ op: 'people.revoke', client: 'bravo', id })).status, 404);
  assert.ok((await go({ op: 'people.revoke', client: 'acme', id })).body.person.revokedAt);
  // The studio's own people: no client named. A Studio person's link is on the studio's host.
  const sam = await go({ op: 'people.add', name: 'Sam', kind: 'studio' });
  assert.equal(sam.status, 200);
  assert.equal(sam.body.person.client, null);
  assert.match(sam.body.link, new RegExp(`^https://${STUDIO.replaceAll('.', '\\.')}/invite/[\\w-]{43}$`));
  assert.equal(
    (await site.gate(pageAt(STUDIO, `/invite/${sam.body.link.split('/invite/')[1]}`))).status,
    200,
  );
  assert.deepEqual(
    (await ask('op=people')).body.people.map((p) => p.name),
    ['Ed', 'Sam'],
  );
  const again = await go({ op: 'people.link', id: sam.body.person.id });
  assert.match(again.body.link, new RegExp(`^https://${STUDIO.replaceAll('.', '\\.')}/invite/`));
  // A Client needs a client; none named is refused, and nothing is made.
  assert.equal((await go({ op: 'people.add', name: 'Pat', kind: 'client' })).status, 422);
  // Commands outside the people stay unknown here.
  for (const op of ['access.set', 'comment.add', 'prototype.audience'])
    assert.equal((await go({ op, client: 'acme', access: '6m' })).status, 400, op);
});

test('studio host: a client unknown, still waiting for its address or archived is refused on every people op as an unknown one', async () => {
  const { site, cookie } = await studioHostSite();
  await review().addClient(root, { slug: 'carol', host: 'carol.studio.test', name: 'Carol' });
  await review().archiveClient({ client: 'bravo' }, root);
  const sent = watchStore();
  const asks = (client: unknown): Request[] => [
    at(STUDIO, `/api/review?op=people&client=${encodeURIComponent(String(client))}`, { cookie }),
    at(STUDIO, `/api/review?op=access&client=${encodeURIComponent(String(client))}`, { cookie }),
    post(STUDIO, { op: 'people.add', client, name: 'Oz', kind: 'client' }, { cookie }),
    post(STUDIO, { op: 'people.link', client, id: 'x' }, { cookie }),
    post(STUDIO, { op: 'people.signOut', client, id: 'x' }, { cookie }),
    post(STUDIO, { op: 'people.revoke', client, id: 'x' }, { cookie }),
    post(STUDIO, { op: 'people.access', client, id: 'x', access: '6m' }, { cookie }),
  ];
  const unknown = await Promise.all(asks('zeta').map((r) => viaGate(site, r)));
  for (const r of unknown) assert.equal(r.status, 404);
  assert.deepEqual(await unknown[0].clone().json(), { error: 'No such client.', problems: [] });
  for (const client of ['carol', 'bravo', 'studio', 'site', '', '../acme', 'ACME']) {
    const answers = await Promise.all(asks(client).map((r) => viaGate(site, r)));
    for (const [i, r] of answers.entries()) await sameAnswer(r, unknown[i], `${client} #${i}`);
  }
  for (const client of [42, ['acme'], { slug: 'acme' }]) {
    const r = await viaGate(
      site,
      post(STUDIO, { op: 'people.add', client, name: 'Oz', kind: 'client' }, { cookie }),
    );
    await sameAnswer(r, unknown[2], JSON.stringify(client));
  }
  // Nothing was written anywhere.
  assert.deepEqual(
    sent.filter((c) => !/^(HGET|HGETALL|SMEMBERS) /.test(c)),
    [],
  );
});

test('studio host: a Client, a Studio cookie of a client host, or no cookie gets nothing from any people op, from the gate or the review function alone', async () => {
  const { site } = await studioHostSite();
  const client = await signInAt(site, ACME, 'acme');
  const studioOnAcme = (await signInAt(site, ACME, 'acme', 'studio')).cookie;
  const before = (await review().listPeople({ client: 'acme' }, root)).length;
  const requests = (headers: Record<string, string>) => [
    at(STUDIO, '/api/review?op=people&client=acme', headers),
    at(STUDIO, '/api/review?op=people', headers),
    at(STUDIO, '/api/review?op=access&client=acme', headers),
    post(STUDIO, { op: 'people.add', client: 'acme', name: 'Oz', kind: 'client' }, headers),
    post(STUDIO, { op: 'people.add', name: 'Oz', kind: 'studio' }, headers),
    post(STUDIO, { op: 'people.link', client: 'acme', id: client.person.id }, headers),
    post(STUDIO, { op: 'people.signOut', client: 'acme', id: client.person.id }, headers),
    post(STUDIO, { op: 'people.revoke', client: 'acme', id: client.person.id }, headers),
    post(STUDIO, { op: 'people.access', client: 'acme', id: client.person.id, access: 'open' }, headers),
  ];
  for (const [who, headers] of [
    ['signed out', {}],
    ['a Client', { cookie: client.cookie }],
    ['Studio signed in on acme', { cookie: studioOnAcme }],
  ] as const) {
    for (const r of requests(headers)) {
      const where = `${who} ${r.method} ${r.url}`;
      assert.equal((await viaGate(site, r.clone())).status, 401, `${where}, through the gate`);
      const alone = await site.api.fetch(r);
      assert.equal(alone.status, 401, `${where}, the review function alone`);
      assert.deepEqual(await alone.json(), { error: 'Sign in with the link the studio sent you.' });
    }
  }
  assert.equal((await review().listPeople({ client: 'acme' }, root)).length, before);
  assert.equal((await review().sessionPerson({ client: 'acme' }, client.person.id, 0))?.id, client.person.id);
});

test('a client host never reads a client parameter: every people op acts in its own client, as before', async () => {
  const { site } = await studioHostSite();
  const { cookie } = await signInAt(site, ACME, 'acme', 'studio');
  const bravos = async () =>
    (await review().listPeople({ client: 'bravo' }, root))
      .filter((p) => p.client === 'bravo')
      .map((p) => p.id);
  const bravoBefore = await bravos();
  const go = (body: Record<string, unknown>) => viaGate(site, post(ACME, body, { cookie })).then(read);
  for (const query of ['op=people', 'op=access'])
    for (const client of ['bravo', 'zeta', 'studio'])
      await sameAnswer(
        await viaGate(site, at(ACME, `/api/review?${query}&client=${client}`, { cookie })),
        await viaGate(site, at(ACME, `/api/review?${query}`, { cookie })),
        `${query} client=${client}`,
      );
  // An add naming bravo makes a person of acme's, their link at acme's own root, as a client host always answered.
  const oz = await go({ op: 'people.add', client: 'bravo', name: 'Oz', kind: 'client' });
  assert.equal(oz.status, 200);
  assert.equal(oz.body.person.client, 'acme');
  assert.match(oz.body.link, /^\/invite\/[\w-]{43}$/);
  for (const op of ['people.link', 'people.signOut']) {
    const r = await go({ op, client: 'bravo', id: oz.body.person.id });
    assert.match(r.body.link, /^\/invite\/[\w-]{43}$/, op);
  }
  // A Studio person added there is linked at acme's root too: a client host answers as it always did.
  const sam = await go({ op: 'people.add', client: 'zeta', name: 'Sam', kind: 'studio' });
  assert.match(sam.body.link, /^\/invite\/[\w-]{43}$/);
  // bravo's id named with client=bravo is still no one on acme's host.
  const bee = await review().addPerson({ client: 'bravo' }, root, { name: 'Bee', team: 'Bravo' });
  const missing = await go({ op: 'people.revoke', client: 'bravo', id: bee.person.id });
  assert.equal(missing.status, 404);
  // bravo has gained no one but Bee, whom the test itself added.
  assert.deepEqual((await bravos()).sort(), [...bravoBefore, bee.person.id].sort());
  assert.equal((await review().person({ client: 'bravo' }, bee.person.id))?.revokedAt, null);
});

// ── Email sign-in (email.md, slice 3a): the code at the gate ─────────────────

/** The mailer of the test that is running (`onMail`). */
let mailer: FakeMailer;
/** A gate test on acme's host with a mailer: a fresh studio site with both clients. */
const onMail = (name: string, fn: () => Promise<void>) =>
  test(name, async () => {
    later = [];
    mailer = fakeMailer('Studio & Co');
    acme = studioSite(undefined, 'Studio <Hub>', { mailer });
    await twoClients(acme);
    await fn();
    await afterResponses();
  });

/** A same-origin form POST of `fields`, as a gate page's form sends it. */
const submit = (
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  host = ACME,
) =>
  new Request(`https://${host}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'document',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  });
const askFor = (email: string, extra: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  submit('/_gate/code', { email, next: '/', ...extra }, headers);
const tryCode = (
  email: string,
  code: string,
  extra: Record<string, string> = {},
  headers: Record<string, string> = {},
) =>
  submit('/_gate/code/use', { email, code, next: '/', sent: String(clock), tries: '0', ...extra }, headers);

/** The code the last mail carried, as typed: its eight digits. */
function codeIn(mail = mailer.sent.at(-1)): string {
  const found = mail?.text.match(/\n(\d{4}) (\d{4})\n/);
  assert.ok(found, 'a code mail');
  return `${found[1]}${found[2]}`;
}

/** A person of acme with an address. */
const withEmail = async (email = 'rae@acme.example', input: Record<string, unknown> = {}) =>
  (await review().addPerson(S, root, { name: 'Rae', team: 'Acme', email, ...input })).person;

/** A response with the typed address and the `try` cookie's random value taken out: what must match between addresses. */
async function shape(r: Response, email: string) {
  const headers = [...r.headers].map(([k, v]) =>
    k === 'set-cookie' ? [k, v.replace(/=[\w-]{43};/, '=…;')] : [k, v],
  );
  const body = (await r.clone().text())
    .replaceAll(escapeHtml(email), '…')
    .replace(/name="sent" value="\d+"/, '');
  return { status: r.status, headers, body };
}

onMail(
  'a client gets back in alone: the form, the code page, the mail after it, then the page they asked for',
  async () => {
    const rae = await withEmail();
    const signedOut = await proxy(page('/rebrand/open-plan/?v=2'));
    assert.equal(signedOut.status, 401);
    const html = await signedOut.text();
    assert.match(html, /data-gate="sign-in"/);
    assert.match(
      html,
      /<form method="post" action="\/_gate\/code"><input type="hidden" name="next" value="\/rebrand\/open-plan\/\?v=2">/,
    );
    assert.match(html, /<input id="email" name="email" type="email" autocomplete="email"/);
    assert.doesNotMatch(html, /autofocus|Acme/);
    // The link is the one line under the form.
    assert.match(html, /Have a link from the studio\? Open it instead\./);

    const asked = await proxy(askFor('  Rae@Acme.example ', { next: '/rebrand/open-plan/?v=2' }));
    assert.equal(asked.status, 200);
    const codePage = await asked.text();
    assert.match(codePage, /data-gate="code"/);
    assert.match(codePage, /If <strong>Rae@Acme\.example<\/strong> has access, a code is on its way\./);
    assert.match(codePage, /autocomplete="one-time-code"/);
    assert.match(codePage, /name="next" value="\/rebrand\/open-plan\/\?v=2"/);
    assert.doesNotMatch(codePage, /autofocus|Acme</);
    await afterResponses();
    assert.equal(mailer.sent.length, 1);
    const [mail] = mailer.sent;
    assert.equal(mail.to, 'rae@acme.example');
    assert.match(mail.subject, /^\d{4} \d{4} is your sign-in code for Studio & Co$/);
    assert.match(mail.key, new RegExp(`^code-${rae.id}-[0-9a-f]{64}$`));

    // Typed with a space, as the mail shows it.
    const code = codeIn();
    const used = await proxy(
      tryCode('rae@acme.example', `${code.slice(0, 4)} ${code.slice(4)}`, {
        next: '/rebrand/open-plan/?v=2',
      }),
    );
    assert.equal(used.status, 303);
    assert.equal(used.headers.get('location'), '/rebrand/open-plan/?v=2');
    assert.match(used.headers.get('set-cookie') ?? '', /^__Host-hub_person=p5\./);
    assert.ok(passed(await proxy(page('/', { cookie: cookieOf(used) }))));
    // Used: the same code again, from another browser, is refused.
    assert.equal((await proxy(tryCode('rae@acme.example', code))).status, 401);
  },
);

onAcme('with no mailer: no form, and the code paths answer as any unknown path does', async () => {
  await withEmail();
  const signedOut = await proxy(page('/'));
  await assertSignInPage(signedOut);
  // A path of the hub no route names, beside each code path, byte for byte, signed out and signed in.
  const { cookie } = await signIn();
  for (const path of ['/_gate/code', '/_gate/code/use']) {
    await sameAnswer(await proxy(form(path)), await proxy(form('/_gate/other')), `POST ${path}`);
    await sameAnswer(await proxy(page(path)), await proxy(page('/_gate/other')), `GET ${path}`);
    await sameAnswer(
      await proxy(form(path, { cookie })),
      await proxy(form('/_gate/other', { cookie })),
      path,
    );
    await sameAnswer(
      await proxy(page(path, { cookie })),
      await proxy(page('/_gate/other', { cookie })),
      path,
    );
  }
});

test('studio host, no mailer: no form, and the code paths are the plain 404 every unknown path is', async () => {
  const { site } = await studioHostSite();
  const signedOut = await site.gate(pageAt(STUDIO, '/'));
  await assertSignInPage(signedOut);
  for (const path of ['/_gate/code', '/_gate/code/use'])
    await sameAnswer(
      await site.gate(submit(path, { email: 'ed@studio.example' }, {}, STUDIO)),
      await site.gate(submit('/_gate/nothing', { email: 'ed@studio.example' }, {}, STUDIO)),
      path,
    );
});

onMail('links still work with email on, and a mailer that fails or hangs changes no answer', async () => {
  await withEmail();
  const { cookie } = await signIn();
  assert.ok(passed(await proxy(page('/', { cookie }))));
  const answers = [];
  for (const failing of ['sent', 'refused', 'down', 'throw', 'hang'] as const) {
    mailer.answer = failing;
    clock += 61_000;
    answers.push(await shape(await proxy(askFor('rae@acme.example')), 'rae@acme.example'));
    if (failing !== 'hang') await afterResponses();
  }
  for (const a of answers.slice(1)) assert.deepEqual(a, answers[0]);
  assert.equal(mailer.sent.length, 5);
  later = [];
  // The code of the mail that hung still signs in: the provider never decides who gets in.
  assert.equal((await proxy(tryCode('rae@acme.example', codeIn()))).status, 303);
});

onMail(
  'nobody learns who is on the list: every address gets the same page, status and headers, and only the known ones mail',
  async () => {
    await withEmail('rae@acme.example');
    const gone = await withEmail('gone@acme.example');
    await review().revoke(S, root, gone.id);
    await withEmail('ended@acme.example', { access: '3m' });
    await review().addPerson({ client: 'bravo' }, root, {
      name: 'Bo',
      team: 'Bravo',
      email: 'bo@bravo.example',
    });
    await review().addPerson(S, root, {
      name: 'Ed',
      team: 'Studio',
      kind: 'studio',
      email: 'ed@studio.example',
    });
    clock += 92 * DAY_MS;
    await withEmail('rae2@acme.example');
    const addresses = [
      'rae2@acme.example',
      'nobody@acme.example',
      'gone@acme.example',
      'ended@acme.example',
      'bo@bravo.example',
      'ed@studio.example',
      'not an address',
    ];
    const shapes = [];
    for (const email of addresses) shapes.push(await shape(await proxy(askFor(email)), email));
    for (const [i, s] of shapes.entries()) assert.deepEqual(s, shapes[0], addresses[i]);
    await afterResponses();
    assert.deepEqual(
      mailer.sent.map((m) => m.to),
      ['rae2@acme.example', 'ed@studio.example'],
    );
    // A wrong code reads the same for each of them too.
    const tried = [];
    for (const email of addresses) tried.push(await shape(await proxy(tryCode(email, '12345678')), email));
    for (const [i, s] of tried.entries()) assert.deepEqual(s, tried[0], addresses[i]);
    assert.equal(tried[0].status, 401);
  },
);

onMail(
  'a Studio address on a client’s host gets a code, and signs in there as Studio, back on the page asked for',
  async () => {
    await review().addPerson(S, root, {
      name: 'Ed',
      team: 'Studio',
      kind: 'studio',
      email: 'ed@studio.example',
    });
    assert.equal((await proxy(askFor('ed@studio.example'))).status, 200);
    await afterResponses();
    assert.deepEqual(
      mailer.sent.map((m) => m.to),
      ['ed@studio.example'],
    );
    const wrong = await proxy(
      tryCode('ed@studio.example', codeIn() === '00000000' ? '11111111' : '00000000'),
    );
    assert.equal(wrong.status, 401);
    assert.doesNotMatch(wrong.headers.get('set-cookie') ?? '', /hub_person/);
    const used = await proxy(tryCode('ed@studio.example', codeIn(), { next: '/rebrand/open-plan/' }));
    assert.equal(used.status, 303);
    assert.equal(used.headers.get('location'), '/rebrand/open-plan/');
    assert.ok(passed(await proxy(page('/', { cookie: cookieOf(used) }))));
  },
);

test('a client’s sign-in page links the studio’s people to the studio’s own host; the studio’s own page does not', async () => {
  const LINK = /Work at the studio\? <a href="https:\/\/([^"/]+)\/open\?[^"]*">Sign in here<\/a>\./;
  const { site } = await studioHostSite({ mailer: fakeMailer() });
  const client = await (await site.gate(pageAt(ACME, '/'))).text();
  assert.equal(client.match(LINK)?.[1], STUDIO);
  assert.doesNotMatch(await (await site.gate(pageAt(STUDIO, '/'))).text(), /Work at the studio/);
});

/** The studio link on a client host's sign-in page, as a browser follows it. */
const studioLinkOn = (html: string) => {
  const href = html.match(/Work at the studio\? <a href="([^"]+)"/)?.[1].replaceAll('&amp;', '&');
  assert.ok(href, 'the studio link');
  return new URL(href);
};

test('a Studio person who opens a prototype signed out lands on it, signed in on the studio’s host already or not', async () => {
  const studioMailer = fakeMailer();
  const { site, ed, cookie } = await studioHostSite({ mailer: studioMailer });
  await review().setEmail('studio', root, ed.id, 'ed@studio.example');
  const PAGE = '/rebrand/secret-plan/?v=2&a=b';
  const link = studioLinkOn(await (await site.gate(pageAt(ACME, PAGE))).text());
  assert.equal(link.host, STUDIO);
  const landsOn = async (r: Response, path: string) => {
    const claimed = await site.gate(claimAt(ACME, handoffTo(r, ACME)));
    assert.equal(claimed.status, 303);
    assert.equal(claimed.headers.get('location'), path);
    assert.ok((await site.through(pageAt(ACME, path, { cookie: cookieOf(claimed) }))).ok);
  };
  // Signed in there: one press. The screen after `#` comes too, as the page's script adds it.
  await landsOn(await site.gate(pageAt(STUDIO, link.pathname + link.search, { cookie })), PAGE);
  const screen = new URL(link);
  screen.searchParams.set('to', `${PAGE}#/step/2`);
  await landsOn(
    await site.gate(pageAt(STUDIO, screen.pathname + screen.search, { cookie })),
    `${PAGE}#/step/2`,
  );
  // Signed out there too: a code on the studio's host goes on to the same page.
  const asked = await site.gate(pageAt(STUDIO, link.pathname + link.search));
  assert.equal(asked.status, 401);
  const next = (await asked.text()).match(/name="next" value="([^"]*)"/)?.[1].replaceAll('&amp;', '&') ?? '';
  await site.gate(submit('/_gate/code', { email: 'ed@studio.example', next }, {}, STUDIO));
  await afterResponses();
  const code = codeIn(studioMailer.sent.at(-1));
  const used = await site.gate(
    submit('/_gate/code/use', { email: 'ed@studio.example', code, next }, {}, STUDIO),
  );
  const onward = used.headers.get('location') ?? '';
  await landsOn(await site.gate(pageAt(STUDIO, onward, { cookie: cookieOf(used) })), PAGE);
});

test('/open goes to a client’s stored host and a path on it only, for a Studio person the store still knows', async () => {
  const { site, ed, cookie } = await studioHostSite();
  const open = (q: Record<string, string>, headers: Record<string, string> = { cookie }) =>
    site.gate(pageAt(STUDIO, `/open?${new URLSearchParams(q)}`, headers));
  for (const host of ['evil.test', NOWHERE, STUDIO, '', `${ACME}/x`, `${ACME}@evil.test`])
    assert.equal((await open({ at: host, to: '/rebrand/' })).status, 404, host);
  for (const to of [
    'https://evil.test/',
    '//evil.test',
    '/\\evil.test',
    '/.//evil.test',
    '/_gate/code',
    '',
    'x',
  ]) {
    const claimed = await site.gate(claimAt(ACME, handoffTo(await open({ at: ACME, to }), ACME)));
    assert.equal(claimed.headers.get('location'), '/', to);
  }
  const post = new Request(`https://${STUDIO}/open?at=${ACME}&to=/`, { method: 'POST', headers: { cookie } });
  assert.equal((await site.gate(post)).status, 405);
  assert.equal((await site.gate(pageAt(ACME, `/open?at=${ACME}&to=/`))).status, 401);
  assert.equal((await open({ at: ACME, to: '/' }, {})).status, 401);
  await review().revoke({ client: 'acme' }, root, ed.id);
  assert.equal((await open({ at: ACME, to: '/' })).status, 401);
});

onAcme('a one-time link goes on to the page this browser was asked to sign in for, once', async () => {
  const kept = cookieOf(await proxy(page('/rebrand/open-plan/?v=2')));
  assert.match(kept, /^__Host-hub_next=/);
  const use = async (cookie: string) => {
    const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
    return proxy(form(`/invite/${token}`, { cookie, 'sec-fetch-site': 'same-origin' }));
  };
  const used = await use(kept);
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), '/rebrand/open-plan/?v=2');
  assert.match(used.headers.get('set-cookie') ?? '', /__Host-hub_next=; Path=\/; Max-Age=0/);
  // No page kept, or one that is no path here: the hub, as before.
  for (const cookie of ['', '//evil.test', '%E0%A4%A', '/_gate/code'])
    assert.equal((await use(`__Host-hub_next=${cookie}`)).headers.get('location'), '/', cookie);
  // The hub's own page, a file and a fetch keep nothing.
  for (const r of [page('/'), bare('/rebrand/open-plan/', ''), form('/rebrand/open-plan/')])
    assert.equal((await proxy(r)).headers.get('set-cookie'), null);
});

test('studio host: a Studio address gets its code there, a Client address gets no mail and no session', async () => {
  const studioMailer = fakeMailer();
  const { site } = await studioHostSite({ mailer: studioMailer });
  const r = review();
  const ed = await r.addStudioPerson(root, { name: 'Edie', team: 'Studio', email: 'edie@studio.example' });
  await r.addPerson(S, root, { name: 'Rae', team: 'Acme', email: 'rae@acme.example' });
  const signedOut = await site.gate(pageAt(STUDIO, '/'));
  assert.match(await signedOut.text(), /action="\/_gate\/code"/);
  const client = await site.gate(submit('/_gate/code', { email: 'rae@acme.example', next: '/' }, {}, STUDIO));
  const studio = await site.gate(
    submit('/_gate/code', { email: 'edie@studio.example', next: '/' }, {}, STUDIO),
  );
  assert.deepEqual(await shape(client, 'rae@acme.example'), await shape(studio, 'edie@studio.example'));
  await afterResponses();
  assert.deepEqual(
    studioMailer.sent.map((m) => m.to),
    ['edie@studio.example'],
  );
  const code = codeIn(studioMailer.sent[0]);
  const refused = await site.gate(
    submit('/_gate/code/use', { email: 'rae@acme.example', code, next: '/' }, {}, STUDIO),
  );
  assert.equal(refused.status, 401);
  const used = await site.gate(
    submit('/_gate/code/use', { email: 'edie@studio.example', code, next: '/' }, {}, STUDIO),
  );
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), '/');
  const hub = await site.gate(pageAt(STUDIO, '/', { cookie: cookieOf(used) }));
  assert.equal(new URL(hub.headers.get('x-pass-to') ?? '').pathname, '/studio.html');
  assert.ok(ed.id);
  // Its cookie is the studio host's: a client's host does not take it.
  const elsewhere = await site.gate(pageAt(ACME, '/', { cookie: cookieOf(used) }));
  assert.equal(elsewhere.status, 401);
  assert.match(await elsewhere.text(), /data-gate="sign-in"/);
});

test('a link’s page says to sign in with email next time only to someone whose address gets a code on that host', async () => {
  const { site } = await studioHostSite({ mailer: fakeMailer() });
  const r = review();
  const EMAIL = /<p class="help">Next time, sign in with your email\.<\/p>/;
  const ASK = /<p class="help">For another device, ask the studio for a new link\.<\/p>/;
  const helpOf = async (host: string, token: string) => {
    const shown = await site.gate(pageAt(host, `/invite/${token}`));
    assert.equal(shown.status, 200);
    return shown.text();
  };
  const cases: [string, string, string, RegExp, RegExp][] = [
    [
      'a Client with no address',
      ACME,
      (await r.addPerson(S, root, { name: 'Rae', team: 'Acme' })).token,
      ASK,
      EMAIL,
    ],
    [
      'a Client with an address, on their client’s host',
      ACME,
      (await r.addPerson(S, root, { name: 'Ann', team: 'Acme', email: 'ann@acme.example' })).token,
      EMAIL,
      ASK,
    ],
    [
      'a Studio person with an address, on a client’s host',
      ACME,
      (
        await r.addPerson(S, root, {
          name: 'Edie',
          team: 'Studio',
          kind: 'studio',
          email: 'edie@studio.example',
        })
      ).token,
      EMAIL,
      ASK,
    ],
  ];
  const sam = await r.addStudioPerson(root, { name: 'Sam', team: 'Studio', email: 'sam@studio.example' });
  cases.push([
    'a Studio person with an address, on the studio’s host',
    STUDIO,
    (await r.newStudioLink(root, sam.id)).token,
    EMAIL,
    ASK,
  ]);
  for (const [who, host, token, shown, hidden] of cases) {
    const html = await helpOf(host, token);
    assert.match(html, shown, who);
    assert.doesNotMatch(html, hidden, who);
  }
});

test('a Studio person signed out on Open signs in with a code and lands on /, never on a gate route; a page path is kept', async () => {
  const studioMailer = fakeMailer();
  const { site, ed, cookie } = await studioHostSite({ mailer: studioMailer });
  await review().setEmail('studio', root, ed.id, 'ed@studio.example');
  const signIn = async (next: string) => {
    // Past one code a minute and five an hour (E6), so each sign-in gets a code of its own.
    clock += 13 * 60_000;
    await site.gate(submit('/_gate/code', { email: 'ed@studio.example', next }, {}, STUDIO));
    await afterResponses();
    const code = codeIn(studioMailer.sent.at(-1));
    const used = await site.gate(
      submit('/_gate/code/use', { email: 'ed@studio.example', code, next }, {}, STUDIO),
    );
    assert.equal(used.status, 303);
    return used.headers.get('location');
  };
  // Open with the session ended (signed out everywhere): the sign-in page, whose form carries where to go after.
  await review().signOutEverywhere('studio', root, ed.id);
  const open = await site.gate(openOn(cookie, 'client=acme'));
  assert.equal(open.status, 401);
  const next = (await open.text()).match(/name="next" value="([^"]*)"/)?.[1];
  assert.equal(next, '/');
  // Whatever the form was sent with, a gate route is never where a sign-in lands: GET there is 405.
  for (const sent of ['/_gate/handoff', '/_gate/code', '/_gate/code/use', '/_gate/', '/x/../_gate/handoff'])
    assert.equal(await signIn(sent), '/', sent);
  assert.equal(await signIn('/rebrand/x'), '/rebrand/x');
  assert.equal(await signIn('/rebrand/x?state=2'), '/rebrand/x?state=2');
});

onMail(
  'a code POST from another origin is refused, sends nothing and uses nothing; other methods are 405',
  async () => {
    await withEmail();
    const elsewhere: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': '', origin: 'https://evil.example' },
    ];
    for (const headers of elsewhere) {
      assert.equal((await proxy(askFor('rae@acme.example', {}, headers))).status, 403);
      assert.equal((await proxy(tryCode('rae@acme.example', '12345678', {}, headers))).status, 403);
    }
    await afterResponses();
    assert.equal(mailer.sent.length, 0);
    assert.equal((await proxy(page('/_gate/code'))).status, 405);
    assert.equal(
      (await proxy(new Request(`${ORIGIN}/_gate/code/use`, { method: 'PUT' }))).headers.get('allow'),
      'POST',
    );
    // The cross-site tries spent nothing: the code that follows signs in.
    await proxy(askFor('rae@acme.example'));
    await afterResponses();
    assert.equal((await proxy(tryCode('rae@acme.example', codeIn()))).status, 303);
  },
);

onMail('`next` that leaves the host goes to `/`; a path on the host is kept', async () => {
  await withEmail();
  const tries: [string, string][] = [
    ['https://evil.example/x', '/'],
    ['//evil.example/x', '/'],
    ['/\\evil.example/x', '/'],
    ['/\t/evil.example/x', '/'],
    ['javascript:alert(1)', '/'],
    ['rebrand/', '/'],
    ['', '/'],
    ['/rebrand/open-plan/?a=1', '/rebrand/open-plan/?a=1'],
  ];
  for (const [next, to] of tries) {
    // Apart enough that no clock hour holds more than five codes.
    clock += 13 * 60_000;
    const asked = await (await proxy(askFor('rae@acme.example', { next }))).text();
    assert.match(asked, new RegExp(`name="next" value="${escapeHtml(to).replace(/[?.]/g, '\\$&')}"`), next);
    await afterResponses();
    const used = await proxy(tryCode('rae@acme.example', codeIn(), { next }));
    assert.equal(used.status, 303, next);
    assert.equal(used.headers.get('location'), to, next);
  }
});

onMail(
  'a wrong code says so under its field; past five tries or ten minutes the page says to send another',
  async () => {
    await withEmail();
    await proxy(askFor('rae@acme.example'));
    await afterResponses();
    const sent = String(clock);
    let tries = 0;
    for (let i = 1; i <= 5; i++) {
      const r = await proxy(tryCode('rae@acme.example', '00000000', { sent, tries: String(tries) }));
      assert.equal(r.status, 401);
      const html = await r.text();
      assert.match(html, /aria-invalid="true"/);
      tries = Number(html.match(/name="tries" value="(\d+)"/)?.[1]);
      assert.equal(tries, i);
      assert.match(html, i < 5 ? /That code did not work\. Try again\./ : /Too many tries\. Send another\./);
    }
    // Dead: the right code too.
    assert.equal((await proxy(tryCode('rae@acme.example', codeIn(), { sent, tries: '5' }))).status, 401);
    // A new code; ten minutes on it is dead, and the page says so.
    clock += 61_000;
    await proxy(askFor('rae@acme.example'));
    await afterResponses();
    const fresh = codeIn();
    const asked = String(clock);
    clock += 10 * 60_000;
    const late = await proxy(tryCode('rae@acme.example', fresh, { sent: asked }));
    assert.equal(late.status, 401);
    assert.match(await late.text(), /That code expired\. Send another\./);
  },
);

onMail('a code send that fails is recorded for the studio, and the next that is sent clears it', async () => {
  await withEmail();
  assert.deepEqual(await review().mailRecord(), { okAt: null, failedAt: null });
  mailer.answer = 'refused';
  await proxy(askFor('rae@acme.example'));
  await afterResponses();
  const failed = await review().mailRecord();
  assert.equal(failed.okAt, null);
  assert.ok(failed.failedAt);
  clock += 61_000;
  mailer.answer = 'sent';
  await proxy(askFor('rae@acme.example'));
  await afterResponses();
  const ok = await review().mailRecord();
  assert.equal(ok.failedAt, failed.failedAt);
  assert.ok(ok.okAt && ok.okAt > (ok.failedAt ?? ''));
  // An unknown address sends nothing, so it records nothing.
  clock += 61_000;
  mailer.answer = 'down';
  await proxy(askFor('nobody@acme.example'));
  await afterResponses();
  assert.deepEqual(await review().mailRecord(), ok);
});

/** The `try` cookie a gate page set, as a request sends it back. */
const tryOf = (r: Response) => {
  const value = (r.headers.get('set-cookie') ?? '').match(/__Host-hub_try=[\w-]{43}/)?.[0];
  assert.ok(value, 'a try cookie');
  return value;
};

onAcme(
  'the second press: Continue pressed again by the same browser signs it in; another browser, or a minute on, is refused',
  async () => {
    const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
    const mine = tryOf(await proxy(page(`/invite/${token}`)));
    const theirs = tryOf(await proxy(page(`/invite/${token}`)));
    // Both in flight at once, from one browser: both sign it in.
    const both = await Promise.all([
      proxy(form(`/invite/${token}`, { cookie: mine })),
      proxy(form(`/invite/${token}`, { cookie: mine })),
    ]);
    assert.deepEqual(
      both.map((r) => r.status),
      [303, 303],
    );
    for (const r of both) assert.match(r.headers.get('set-cookie') ?? '', /^__Host-hub_person=p5\./);
    // Its answer dropped, pressed again: signed in again.
    assert.equal((await proxy(form(`/invite/${token}`, { cookie: mine }))).status, 303);
    // Another browser, or none, is told it is used.
    for (const cookie of [theirs, '']) {
      const r = await proxy(form(`/invite/${token}`, { cookie }));
      assert.equal(r.status, 404);
      assert.equal(r.headers.get('set-cookie'), null);
    }
    clock += 60_000;
    assert.equal((await proxy(form(`/invite/${token}`, { cookie: mine }))).status, 404);
  },
);

onAcme('the second press: of two browsers pressing Continue at once, one signs in', async () => {
  const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const a = tryOf(await proxy(page(`/invite/${token}`)));
  const b = tryOf(await proxy(page(`/invite/${token}`)));
  const both = await Promise.all([
    proxy(form(`/invite/${token}`, { cookie: a })),
    proxy(form(`/invite/${token}`, { cookie: b })),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [303, 404]);
});

onAcme('the second press holds only while the person may still sign in', async () => {
  const { person, token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
  const mine = tryOf(await proxy(page(`/invite/${token}`)));
  assert.equal((await proxy(form(`/invite/${token}`, { cookie: mine }))).status, 303);
  await review().signOutEverywhere(S, root, person.id);
  assert.equal((await proxy(form(`/invite/${token}`, { cookie: mine }))).status, 404);
});

onMail(
  'the second press: a right code pressed again by the same browser signs it in; another browser, or a minute on, is refused',
  async () => {
    await withEmail();
    const mine = tryOf(await proxy(askFor('rae@acme.example')));
    await afterResponses();
    const code = codeIn();
    const both = await Promise.all([
      proxy(tryCode('rae@acme.example', code, {}, { cookie: mine })),
      proxy(tryCode('rae@acme.example', code, {}, { cookie: mine })),
    ]);
    assert.deepEqual(
      both.map((r) => r.status),
      [303, 303],
    );
    assert.equal((await proxy(tryCode('rae@acme.example', code, {}, { cookie: mine }))).status, 303);
    // Another browser, on its own code page.
    const theirs = tryOf(await proxy(askFor('rae@acme.example')));
    for (const cookie of [theirs, '']) {
      const r = await proxy(tryCode('rae@acme.example', code, {}, { cookie }));
      assert.equal(r.status, 401);
      assert.doesNotMatch(r.headers.get('set-cookie') ?? '', /hub_person/);
    }
    clock += 60_000;
    assert.equal((await proxy(tryCode('rae@acme.example', code, {}, { cookie: mine }))).status, 401);
  },
);

onMail('the second press: of two browsers with the right code at once, one signs in', async () => {
  await withEmail();
  const a = tryOf(await proxy(askFor('rae@acme.example')));
  await afterResponses();
  const b = tryOf(await proxy(askFor('rae@acme.example')));
  const both = await Promise.all([
    proxy(tryCode('rae@acme.example', codeIn(), {}, { cookie: a })),
    proxy(tryCode('rae@acme.example', codeIn(), {}, { cookie: b })),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [303, 401]);
});

const from = (address: string) => ({ address });

onMail(
  'the cap: the 11th sign-in POST in a minute from one address is 429 whatever was typed; another address and the next minute pass',
  async () => {
    await withEmail();
    clock = Math.floor(clock / 60_000) * 60_000 + 5_000;
    const one = from('203.0.113.7');
    const { token } = await review().addPerson(S, root, { name: 'Oz', team: 'Acme' });
    const sends = [
      () => askFor('rae@acme.example'),
      () => tryCode('nobody@acme.example', '12345678'),
      () => form(`/invite/${'x'.repeat(43)}`),
    ];
    for (let i = 0; i < 10; i++)
      assert.notEqual((await acme.gate(sends[i % 3](), one)).status, 429, String(i));
    const over = [
      await acme.gate(askFor('rae@acme.example'), one),
      await acme.gate(askFor('nobody@acme.example'), one),
      await acme.gate(tryCode('rae@acme.example', '12345678'), one),
      await acme.gate(form(`/invite/${token}`), one),
    ];
    for (const r of over) {
      assert.equal(r.status, 429);
      assert.equal(r.headers.get('retry-after'), '55');
      assert.equal(r.headers.get('set-cookie'), null);
    }
    const [known, unknown] = over;
    await sameAnswer(known, unknown, 'known and unknown');
    assert.match(await known.text(), /data-gate="slow"/);
    // Counted before anyone was looked up: the link over the cap was not used.
    assert.equal((await acme.gate(form(`/invite/${token}`), from('198.51.100.1'))).status, 303);
    clock += 60_000;
    assert.equal((await acme.gate(askFor('nobody@acme.example'), one)).status, 200);
    // No address from the host: not counted.
    for (let i = 0; i < 12; i++) assert.equal((await proxy(askFor('nobody@acme.example'))).status, 200);
  },
);

onAcme(
  'the cap: 20 views of a link from one address are not slowed, the 61st is; with no mailer too',
  async () => {
    const { token } = await review().addPerson(S, root, { name: 'Rae', team: 'Acme' });
    clock = Math.floor(clock / 60_000) * 60_000;
    const one = from('2001:db8::1');
    for (let i = 0; i < 60; i++)
      assert.equal((await acme.gate(page(`/invite/${token}`), one)).status, 200, String(i));
    const r = await acme.gate(page(`/invite/${token}`), one);
    assert.equal(r.status, 429);
    assert.equal(r.headers.get('retry-after'), '60');
    assert.match(r.headers.get('content-security-policy') ?? '', /script-src 'none'/);
    // Plain text for anything but a page.
    const bareOver = await acme.gate(new Request(`${ORIGIN}/invite/${token}`), one);
    assert.equal(bareOver.status, 429);
    assert.match(await bareOver.text(), /^Too many tries\. Wait a minute/);
    // Views and POSTs count apart: Continue still works from the same address.
    assert.equal((await acme.gate(form(`/invite/${token}`), one)).status, 303);
  },
);

test('the cap holds on the studio’s host, and a store that fails while counting is 503', async () => {
  const one = from('192.0.2.9');
  const { site } = await studioHostSite();
  clock = Math.floor(clock / 60_000) * 60_000;
  const link = (n: number) => submit(`/invite/${String(n).padStart(43, 'y')}`, {}, {}, STUDIO);
  for (let i = 0; i < 10; i++) assert.equal((await site.gate(link(i), one)).status, 404);
  assert.equal((await site.gate(link(11), one)).status, 429);
  store.down();
  assert.equal((await site.gate(pageAt(ACME, `/invite/${'z'.repeat(43)}`), one)).status, 503);
  store.up();
});

test('the dev preview renders each email page and state with the same policy', async () => {
  const pages: [string, RegExp][] = [
    ['email', /data-gate="sign-in"[\s\S]*action="\/_gate\/code"/],
    ['code', /data-gate="code"[\s\S]*The 8 digits from the email\./],
    ['code-wrong', /That code did not work\./],
    ['code-expired', /That code expired\./],
    ['code-tries', /Too many tries\. Send another\./],
    ['code-long', /rae\.chen-montgomery/],
    ['slow', /data-gate="slow"[\s\S]*Too many tries<\/h1>\n<p class="lead">Wait a minute/],
  ];
  for (const [name, shown] of pages) {
    const preview = await gatePreview(name);
    assert.match(preview.html, shown, name);
    // The sign-in page alone runs a script, the one its policy names by hash: it keeps what follows `#`.
    const script = preview.html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.equal(script !== undefined, name === 'email', name);
    const allowed = script ? `'sha256-${createHash('sha256').update(script).digest('base64')}'` : "'none'";
    assert.ok(preview.csp.includes(`script-src ${allowed};`), name);
    assert.doesNotMatch(preview.html, /autofocus/, name);
  }
});

onMail(
  'a page holding a code form sends a same-origin referrer, so Safari 14 to 16.3 posts a real Origin, not null',
  async () => {
    await withEmail();
    const signedOut = await proxy(page('/'));
    assert.match(await signedOut.clone().text(), /action="\/_gate\/code"/);
    assert.equal(signedOut.headers.get('referrer-policy'), 'same-origin');
    const asked = await proxy(askFor('rae@acme.example'));
    assert.equal(asked.headers.get('referrer-policy'), 'same-origin');
    const wrong = await proxy(tryCode('rae@acme.example', '00000000'));
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get('referrer-policy'), 'same-origin');
    // What such a Safari then posts: its real Origin and no Sec-Fetch-Site. Send code, Send another and Sign in all pass.
    const safari = { 'sec-fetch-site': '', origin: ORIGIN };
    clock += 61_000;
    assert.equal((await proxy(askFor('rae@acme.example', {}, safari))).status, 200);
    await afterResponses();
    assert.equal((await proxy(tryCode('rae@acme.example', codeIn(), {}, safari))).status, 303);
    // The cap's page holds no form: it keeps no-referrer.
    const one = from('203.0.113.50');
    for (let i = 0; i < 10; i++) await acme.gate(askFor('nobody@acme.example'), one);
    assert.equal(
      (await acme.gate(askFor('nobody@acme.example'), one)).headers.get('referrer-policy'),
      'no-referrer',
    );
  },
);

onMail('`next` whose path a URL parser turns into `//host` goes to `/`', async () => {
  await withEmail();
  for (const next of [
    '/.//evil.example/x',
    '/%2e//evil.example/x',
    '/x/..//evil.example/x',
    '/..//evil.example',
    '/./\\evil.example',
  ]) {
    clock += 13 * 60_000;
    const asked = await (await proxy(askFor('rae@acme.example', { next }))).text();
    assert.match(asked, /name="next" value="\/"/, next);
    await afterResponses();
    const used = await proxy(tryCode('rae@acme.example', codeIn(), { next }));
    assert.equal(used.status, 303, next);
    assert.equal(used.headers.get('location'), '/', next);
  }
});

test('the help on the code page and the line over the email field are one short line each', async () => {
  const code = (await gatePreview('code')).html;
  assert.match(code, /<p class="help">No code\? Check spam or ask the studio\.<\/p>/);
  const email = (await gatePreview('email')).html;
  assert.match(email, /<p class="lead">Get a sign-in code by email\.<\/p>/);
});
