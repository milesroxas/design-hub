import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { KEY_HOLDER, MAC_API, MAC_APIS, type Person, STUDIO_SITE } from '../core/review/model.ts';
import { keyOf } from '../core/review/store.ts';
import { studioReview } from '../server/api.ts';
import { createGate, type Decision, type From, gatePreview } from '../server/gate.ts';
import { fakeMailer } from '../server/mailers/fake.ts';
import { testStore } from '../server/stores/backends.ts';
import { chooseStore } from '../server/stores/index.ts';
import { macFunction, studioReviewFunction } from './index.ts';

// The Mac door (M15) on a studio site in one process: the gate's route for
// /api/mac and /connect, the Mac function and the review function. This
// file runs on the fake Upstash; mac.postgres.test.ts runs it on Postgres.

let clock = Date.now();
const store = testStore();
const env: Record<string, string> = { GATE_SECRET: 's'.repeat(32), ...store.env };
const STUDIO = 'studio.studio.test';
const ACME = 'acme.studio.test';
const STUDIO_ID = 'a'.repeat(32);

const cli = {
  id: KEY_HOLDER,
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

beforeEach(async () => {
  clock = Date.now();
  Object.assign(process.env, env);
  await store.start();
});
afterEach(() => {
  for (const k of [...Object.keys(env), ...Object.keys(store.rival)]) delete process.env[k];
  store.stop();
});

function review() {
  const setup = studioReview(process.env, null, () => new Date(clock));
  assert.ok(!('error' in setup));
  return setup.review;
}

/** The gate's decision as a response: its own as it is, a pass as an empty one saying where it went. */
function answer(decision: Decision): Response {
  if (decision instanceof Response) return decision;
  if ('answer' in decision) return decision.answer;
  const headers = new Headers(decision.headers);
  if (decision.pass === 'rewrite') headers.set('x-pass-to', decision.to.href);
  else headers.set('x-pass', 'next');
  return new Response(null, { headers });
}

const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const DOC = { 'sec-fetch-dest': 'document' };
const SAME = { 'sec-fetch-site': 'same-origin', ...DOC };

/**
 * A studio site with its own host set and marked with its id, a client
 * (acme) added, Miles its owner and Max a member, each signed in on the
 * studio's host. No mailer: links only.
 */
async function site() {
  const now = () => new Date(clock);
  const decide = createGate({ now, mailer: null });
  const gate = async (request: Request, from: From = {}) => answer(await decide(request, from));
  const mac = macFunction(now);
  const api = studioReviewFunction(null, now);
  const r = review();
  const opened = chooseStore(process.env);
  assert.ok(opened && !('error' in opened));
  await opened.open().hset(keyOf('studio', 'mark'), 'id', STUDIO_ID);
  await r.setStudioHost(cli, STUDIO);
  await r.addClient(cli, { slug: 'acme', host: ACME, name: 'Acme' });
  await r.endProof({ client: 'acme' }, cli);
  const signIn = async (name: string) => {
    const person = await r.addStudioPerson(cli, { name, team: 'Studio' });
    const { token } = await r.newStudioLink(cli, person.id);
    const used = await gate(
      new Request(`https://${STUDIO}/invite/${token}`, { method: 'POST', headers: SAME }),
    );
    assert.equal(used.status, 303);
    return { person, cookie: cookieOf(used) };
  };
  const miles = await signIn('Miles');
  const max = await signIn('Max');
  await r.setOwner(cli, miles.person.id);
  return { gate, mac, api, miles, max };
}
type Site = Awaited<ReturnType<typeof site>>;

/** A call to /api/mac as `join` makes it: this CLI's API number unless told otherwise. */
const macRequest = (body: Record<string, unknown>, headers: Record<string, string> = {}, host = STUDIO) =>
  new Request(`https://${host}/api/mac`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ api: MAC_API, ...body }),
  });

/** A Mac call as the deployment runs it: through the gate, then the function. */
async function call(s: Site, request: Request, from: From = {}): Promise<Response> {
  const passed = await s.gate(request.clone(), from);
  return passed.headers.get('x-pass') === 'next' ? s.mac.fetch(request) : passed;
}

const connectPage = (cookie: string, code: string) =>
  new Request(`https://${STUDIO}/connect?code=${code}`, { headers: { cookie, ...DOC } });
const allow = (cookie: string, code: string, headers: Record<string, string> = SAME) =>
  new Request(`https://${STUDIO}/connect`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: `code=${code}`,
  });

/** A Mac let in by `who` through the page: its token. */
async function joinAs(s: Site, who: { cookie: string }, name = 'Max’s MacBook Pro') {
  const started = await (await call(s, macRequest({ op: 'devices.start', name }))).json();
  const code = started.code.replace('-', '');
  assert.equal((await s.gate(allow(who.cookie, code))).status, 200);
  const done = await (await call(s, macRequest({ op: 'devices.collect', secret: started.secret }))).json();
  return done.token as string;
}

const whoami = (s: Site, token: string) =>
  call(s, macRequest({ op: 'whoami' }, { authorization: `Bearer ${token}` }));

test('the gate passes a POST to /api/mac on the studio’s host with no session and no headers; any other method is 405', async () => {
  const s = await site();
  for (const cookie of [undefined, s.max.cookie]) {
    const r = await s.gate(macRequest({ op: 'whoami' }, cookie ? { cookie } : {}));
    assert.equal(r.headers.get('x-pass'), 'next');
    assert.deepEqual(
      [...r.headers].map(([k]) => k),
      ['x-pass'],
    );
  }
  const get = await s.gate(new Request(`https://${STUDIO}/api/mac`));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
});

test('on a client’s host /api/mac reaches no function: signed out 401, signed in 404', async () => {
  const s = await site();
  const r = await s.gate(macRequest({ op: 'devices.start' }, {}, ACME));
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('x-pass'), null);
  // The function itself answers only the studio's host.
  const direct = await s.mac.fetch(macRequest({ op: 'devices.start' }, {}, ACME));
  assert.equal(direct.status, 404);
});

test('every Mac answer carries the API range and is never cached; too old a Mac, or too new, is told so', async () => {
  const s = await site();
  const cases: [Record<string, unknown>, number, RegExp | null][] = [
    [{ op: 'devices.start', api: MAC_APIS.min - 1 }, 409, /^Update Design Hub first\.$/],
    [{ op: 'devices.start', api: MAC_APIS.max + 1 }, 409, /^The studio needs updating\.$/],
    [{ op: 'devices.start', api: 'one' }, 400, /API number/],
    [{ op: 'nope' }, 400, /Unknown op/],
    [{ op: 'whoami' }, 401, /Run design-hub join again/],
    [{ op: 'devices.start' }, 200, null],
  ];
  for (const [body, status, error] of cases) {
    const r = await call(s, macRequest(body));
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const json = await r.json();
    assert.deepEqual(json.api, MAC_APIS);
    if (error) assert.match(json.error, error);
  }
  const get = await s.mac.fetch(new Request(`https://${STUDIO}/api/mac`));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('cache-control'), 'no-store');
});

test('a Mac joins: start, the connect page, Allow, collect once, whoami', async () => {
  const s = await site();
  const started = await (
    await call(s, macRequest({ op: 'devices.start', name: 'Max’s MacBook Pro' }))
  ).json();
  assert.equal(started.studio, STUDIO_ID);
  assert.match(started.code, /^[A-Z]{4}-[A-Z]{4}$/);
  const code = started.code.replace('-', '');
  // Before Allow, collect waits.
  const waiting = await call(s, macRequest({ op: 'devices.collect', secret: started.secret }));
  assert.equal(waiting.status, 202);
  // The page: the code, the Mac's name, who it will work as, and the script by its hash only.
  const shown = await s.gate(connectPage(s.max.cookie, code));
  assert.equal(shown.status, 200);
  const html = await shown.text();
  assert.match(html, /data-gate="connect"/);
  assert.ok(html.includes(started.code));
  assert.match(html, /Max’s MacBook Pro/);
  assert.match(html, /Allow this Mac to work as Max\?/);
  assert.match(html, /Only if Claude on this Mac shows this code now\./);
  const csp = shown.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'sha256-[\w+/=]+'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(shown.headers.get('referrer-policy') ?? '', /same-origin/);
  const done = await s.gate(allow(s.max.cookie, code));
  assert.equal(done.status, 200);
  assert.match(await done.text(), /This Mac can now work as Max[\s\S]*Go back to Claude\./);
  const collected = await call(s, macRequest({ op: 'devices.collect', secret: started.secret }));
  assert.equal(collected.status, 200);
  const body = await collected.json();
  assert.deepEqual(body.person, { id: s.max.person.id, name: 'Max' });
  assert.equal(body.owner, 'Miles');
  // Once: the same secret again is 404, and so is the page for the used code.
  assert.equal((await call(s, macRequest({ op: 'devices.collect', secret: started.secret }))).status, 404);
  assert.equal((await s.gate(connectPage(s.max.cookie, code))).status, 404);
  const me = await whoami(s, body.token);
  assert.equal(me.status, 200);
  const who = await me.json();
  assert.deepEqual(who.person, { id: s.max.person.id, name: 'Max' });
  assert.equal(who.role, 'member');
});

test('a code used twice, late, or unknown gets the page that says so, and Allow is refused', async () => {
  const s = await site();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const code = started.code.replace('-', '');
  assert.equal((await s.gate(allow(s.max.cookie, code))).status, 200);
  const twice = await s.gate(allow(s.miles.cookie, code));
  assert.equal(twice.status, 404);
  assert.match(await twice.text(), /data-gate="connect-gone"/);
  const late = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  clock += 10 * 60_000;
  assert.equal((await s.gate(connectPage(s.max.cookie, late.code.replace('-', '')))).status, 404);
  assert.equal((await s.gate(allow(s.max.cookie, late.code.replace('-', '')))).status, 404);
  for (const unknown of ['BCDFGHJK', 'nope', ''])
    assert.equal((await s.gate(connectPage(s.max.cookie, unknown))).status, 404, unknown);
});

test('Allow is a same-origin POST by someone signed in; signed out, the page is the sign-in page that comes back here', async () => {
  const s = await site();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const code = started.code.replace('-', '');
  const cross = await s.gate(
    allow(s.max.cookie, code, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' }),
  );
  assert.equal(cross.status, 403);
  const out = await s.gate(new Request(`https://${STUDIO}/connect?code=${code}`, { headers: DOC }));
  assert.equal(out.status, 401);
  const signInPage = await out.text();
  assert.match(signInPage, /data-gate="sign-in"/);
  assert.doesNotMatch(signInPage, /Acme/);
  assert.equal((await s.gate(allow('', code))).status, 401);
  // With email sign-in, the form sends them back to the same /connect?code=.
  const mailed = createGate({ now: () => new Date(clock), mailer: fakeMailer() });
  const asked = await mailed(new Request(`https://${STUDIO}/connect?code=${code}`, { headers: DOC }));
  const page = await answer(asked).text();
  assert.ok(page.includes(`name="next" value="/connect?code=${code}"`), page);
  // Nothing was allowed: the Mac still waits.
  assert.equal((await call(s, macRequest({ op: 'devices.collect', secret: started.secret }))).status, 202);
});

test('signed out on /connect, the code alone is kept in a cookie, and the sign-in that follows comes back to it', async () => {
  const s = await site();
  const r = review();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const code = started.code.replace('-', '');
  const KEPT = `__Host-hub_connect=${code}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict`;
  // The sign-in page is the one / gets, word for word; only the cookie is added.
  const home = await s.gate(new Request(`https://${STUDIO}/`, { headers: DOC }));
  const out = await s.gate(new Request(`https://${STUDIO}/connect?code=${started.code}`, { headers: DOC }));
  assert.equal(out.status, 401);
  assert.equal(await out.text(), await home.text());
  assert.ok(out.headers.getSetCookie().includes(KEPT), String(out.headers.getSetCookie()));
  assert.deepEqual(home.headers.getSetCookie(), []);
  // A code that is no code, a POST, or a client's host: nothing kept.
  for (const request of [
    new Request(`https://${STUDIO}/connect?code=/evil.test`, { headers: DOC }),
    new Request(`https://${STUDIO}/connect`, { headers: DOC }),
    new Request(`https://${ACME}/connect?code=${code}`, { headers: DOC }),
  ])
    assert.equal(
      (await s.gate(request)).headers.getSetCookie().some((c) => c.includes('hub_connect')),
      false,
      request.url,
    );
  // A link used with it signs in and goes back to /connect for that code, the cookie cleared.
  const linkFor = async (name: string, cookie: string) => {
    const person = await r.addStudioPerson(cli, { name, team: 'Studio' });
    const { token } = await r.newStudioLink(cli, person.id);
    return s.gate(
      new Request(`https://${STUDIO}/invite/${token}`, { method: 'POST', headers: { ...SAME, cookie } }),
    );
  };
  const back = await linkFor('Oz', KEPT.split(';')[0]);
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), `/connect?code=${code}`);
  assert.ok(back.headers.getSetCookie().some((c) => /^__Host-hub_connect=; Path=\/; Max-Age=0/.test(c)));
  const shown = await s.gate(connectPage(cookieOf(back), code));
  assert.match(await shown.text(), /data-gate="connect"[\s\S]*Allow this Mac to work as Oz/);
  // Without it, or with one that is not a code, the link goes to / as before.
  for (const cookie of ['', '__Host-hub_connect=%2F%2Fevil.test', '__Host-hub_connect=https://evil.test'])
    assert.equal((await linkFor(`P${cookie.length}`, cookie)).headers.get('location'), '/', cookie);
  // An email code on the studio's host comes back the same way.
  const mailer = fakeMailer();
  const mailed = async (request: Request) =>
    answer(await createGate({ now: () => new Date(clock), mailer })(request));
  const ed = await r.addStudioPerson(cli, { name: 'Ed', team: 'Studio', email: 'ed@studio.example' });
  const asked = await r.askCode(STUDIO_SITE, 'ed@studio.example');
  assert.ok(asked && asked.person.id === ed.id);
  const used = await mailed(
    new Request(`https://${STUDIO}/_gate/code/use`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...SAME, cookie: KEPT.split(';')[0] },
      body: new URLSearchParams({ email: 'ed@studio.example', code: asked.code, next: '/' }).toString(),
    }),
  );
  assert.equal(used.status, 303);
  assert.equal(used.headers.get('location'), `/connect?code=${code}`);
  // A Client's link on their own host never comes back to /connect, cookie or not.
  const rae = await r.addPerson({ client: 'acme' }, cli, { name: 'Rae', team: 'Acme' });
  const onAcme = await s.gate(
    new Request(`https://${ACME}/invite/${rae.token}`, {
      method: 'POST',
      headers: { ...SAME, cookie: KEPT.split(';')[0] },
    }),
  );
  assert.equal(onAcme.status, 303);
  assert.equal(onAcme.headers.get('location'), '/');
  assert.equal(
    onAcme.headers.getSetCookie().some((c) => c.includes('hub_connect')),
    false,
  );
});

test('only a /connect page the person opened themselves keeps the code: not a link or an image from another site or a client’s host', async () => {
  const s = await site();
  const r = review();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const code = started.code.replace('-', '');
  const home = await (await s.gate(new Request(`https://${STUDIO}/`, { headers: DOC }))).text();
  const visit = (headers: Record<string, string>) =>
    s.gate(new Request(`https://${STUDIO}/connect?code=${code}`, { headers }));
  const kept = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith('__Host-hub_connect='));
  const planted: Record<string, string>[] = [
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document' },
    { 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'document' },
    { 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'image', accept: 'image/*' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', accept: 'image/*' },
    { 'sec-fetch-dest': 'image', accept: 'text/html' },
  ];
  for (const headers of planted) {
    const out = await visit(headers);
    assert.equal(out.status, 401, JSON.stringify(headers));
    assert.equal(kept(out), undefined, JSON.stringify(headers));
    if (headers['sec-fetch-dest'] === 'document') assert.equal(await out.text(), home);
  }
  // Opened by join (none), from this origin, or by a browser that sends no Fetch Metadata: kept, and the sign-in comes back.
  const opened: Record<string, string>[] = [
    { 'sec-fetch-site': 'none', 'sec-fetch-dest': 'document' },
    { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' },
    { accept: 'text/html' },
  ];
  for (const [i, headers] of opened.entries()) {
    const out = await visit(headers);
    assert.equal(out.status, 401);
    const cookie = kept(out);
    assert.ok(cookie, JSON.stringify(headers));
    const person = await r.addStudioPerson(cli, {
      name: `Opened ${i}`,
      team: 'Studio',
    });
    const { token } = await r.newStudioLink(cli, person.id);
    const back = await s.gate(
      new Request(`https://${STUDIO}/invite/${token}`, {
        method: 'POST',
        headers: { ...SAME, cookie: cookie.split(';')[0] },
      }),
    );
    assert.equal(back.headers.get('location'), `/connect?code=${code}`);
  }
});

test('a cookie does nothing on /api/mac, and the Mac door has no approve and no people op', async () => {
  const s = await site();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const code = started.code.replace('-', '');
  const asCookie = await call(s, macRequest({ op: 'whoami' }, { cookie: s.max.cookie }));
  assert.equal(asCookie.status, 401);
  const token = await joinAs(s, s.max);
  for (const op of ['devices.approve', 'people.add', 'people.revoke', 'devices.revoke', 'devices.list']) {
    const r = await call(
      s,
      macRequest(
        { op, code, name: 'Oz', team: 'Studio', kind: 'studio', id: s.miles.person.id },
        {
          authorization: `Bearer ${token}`,
          cookie: s.miles.cookie,
        },
      ),
    );
    assert.equal(r.status, 400, op);
  }
});

test('a Mac token is refused on /api/review, on a client’s host, and for approving a Mac', async () => {
  const s = await site();
  const token = await joinAs(s, s.max);
  const bearer = { authorization: `Bearer ${token}` };
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const approve = (host: string) =>
    new Request(`https://${host}/api/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...SAME, ...bearer },
      body: JSON.stringify({ op: 'devices.approve', code: started.code }),
    });
  for (const host of [STUDIO, ACME]) {
    assert.equal((await s.gate(approve(host))).status, 401, `gate on ${host}`);
    assert.equal((await s.api.fetch(approve(host))).status, 401, `function on ${host}`);
  }
  assert.equal((await s.gate(macRequest({ op: 'whoami' }, bearer, ACME))).status, 401);
  assert.equal((await s.gate(allow('', started.code.replace('-', ''), { ...SAME, ...bearer }))).status, 401);
  assert.equal((await call(s, macRequest({ op: 'devices.collect', secret: started.secret }))).status, 202);
});

test('Allow through /api/review: the session cookie, same origin', async () => {
  const s = await site();
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const approve = (headers: Record<string, string>) =>
    s.api.fetch(
      new Request(`https://${STUDIO}/api/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: s.max.cookie, ...headers },
        body: JSON.stringify({ op: 'devices.approve', code: started.code }),
      }),
    );
  assert.equal((await approve({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' })).status, 403);
  const ok = await approve({ 'sec-fetch-site': 'same-origin' });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { mac: { name: 'A Mac' } });
});

test('a token works for nothing after its Mac is removed, or its person revoked', async () => {
  const s = await site();
  const token = await joinAs(s, s.max);
  // Another name: the same name again would replace the first Mac (one row a Mac).
  const other = await joinAs(s, s.max, 'Max’s iMac');
  const mine = (await (await whoami(s, token)).json()).mac.id;
  const list = await s.api.fetch(
    new Request(`https://${STUDIO}/api/review?op=devices.list`, { headers: { cookie: s.max.cookie } }),
  );
  const { devices } = await list.json();
  assert.equal(devices.length, 2);
  assert.equal(JSON.stringify(devices).includes(token), false);
  const removed = await s.api.fetch(
    new Request(`https://${STUDIO}/api/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: s.max.cookie },
      body: JSON.stringify({ op: 'devices.revoke', id: mine }),
    }),
  );
  assert.equal(removed.status, 200);
  assert.equal((await whoami(s, token)).status, 401);
  assert.equal((await whoami(s, other)).status, 200);
  await review().revoke('studio', cli, s.max.person.id);
  assert.equal((await whoami(s, other)).status, 401);
});

test('a member is refused another person’s Macs through /api/review; the owner is not', async () => {
  const s = await site();
  await joinAs(s, s.miles);
  const asks = (cookie: string, person: string) =>
    s.api.fetch(
      new Request(`https://${STUDIO}/api/review?op=devices.list&person=${person}`, { headers: { cookie } }),
    );
  const refused = await asks(s.max.cookie, s.miles.person.id);
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /^Only Miles can see another person’s Macs\. Ask Miles\.$/);
  const [mac] = (await (await asks(s.miles.cookie, s.miles.person.id)).json()).devices;
  const revoke = await s.api.fetch(
    new Request(`https://${STUDIO}/api/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: s.max.cookie },
      body: JSON.stringify({ op: 'devices.revoke', id: mac.id }),
    }),
  );
  assert.equal(revoke.status, 403);
  await joinAs(s, s.max);
  assert.equal((await asks(s.miles.cookie, s.max.person.id)).status, 200);
  // Every person's at once (`person=*`): the owner's alone.
  const all = (await (await asks(s.miles.cookie, '*')).json()).devices as { person: string }[];
  assert.deepEqual(all.map((d) => d.person).sort(), [s.max.person.id, s.miles.person.id].sort());
  assert.equal((await asks(s.max.cookie, '*')).status, 403);
});

test('devices.start is capped per network address, as sign-in is, the address read by the function', async () => {
  const s = await site();
  clock = Math.floor(clock / 60_000) * 60_000;
  const start = (address: string) =>
    s.mac.fetch(macRequest({ op: 'devices.start' }, { 'x-real-ip': address }));
  for (let i = 0; i < 10; i++) assert.equal((await start('192.0.2.7')).status, 200, String(i));
  const over = await start('192.0.2.7');
  assert.equal(over.status, 429);
  assert.match((await over.json()).error, /^Too many tries\. Wait a minute, then try again\.$/);
  assert.equal((await start('192.0.2.8')).status, 200);
  // A new minute starts again.
  clock += 60_000;
  assert.equal((await start('192.0.2.7')).status, 200);
});

test('no token or secret reaches a log, even when the store fails', async () => {
  const s = await site();
  const token = await joinAs(s, s.max);
  const started = await (await call(s, macRequest({ op: 'devices.start' }))).json();
  const logged: string[] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));
  try {
    store.down();
    assert.equal((await whoami(s, token)).status, 503);
    assert.equal((await call(s, macRequest({ op: 'devices.collect', secret: started.secret }))).status, 503);
  } finally {
    store.up();
    console.error = error;
  }
  assert.ok(logged.length > 0);
  for (const line of logged) {
    assert.equal(line.includes(token), false, line);
    assert.equal(line.includes(started.secret), false, line);
  }
});

test('the dev preview renders each connect state; only the pages with Allow run a script, and only by its hash', async () => {
  const pages: [string, RegExp, boolean][] = [
    ['connect', /data-gate="connect"[\s\S]*BCDF-GHJK[\s\S]*>Allow</, true],
    ['connect-sending', /aria-busy="true">Allowing…</, true],
    ['connect-long', /Design Review Room/, true],
    ['connected', /This Mac can now work as Rae Chen[\s\S]*Go back to Claude\./, false],
    [
      'connect-gone',
      /data-gate="connect-gone"[\s\S]*This code no longer works[\s\S]*Ask Claude on your Mac for a new one\./,
      false,
    ],
    ['connect-refused', /You cannot allow this Mac[\s\S]*Only the studio’s own people can\./, false],
  ];
  for (const [name, shown, script] of pages) {
    const preview = await gatePreview(name);
    assert.match(preview.html, shown, name);
    assert.doesNotMatch(preview.html, /—|autofocus/, name);
    assert.equal(preview.html.includes('<script>'), script, name);
    assert.match(preview.csp, script ? /script-src 'sha256-[\w+/=]+';/ : /script-src 'none'/, name);
  }
});

test('Allow shows it is sending, ignores a second press, and shows Allow again when Back brings the page back', async () => {
  const source = /<script>([\s\S]*?)<\/script>/.exec((await gatePreview('connect')).html)?.[1] ?? '';
  const attributes = new Map<string, string>();
  const button = {
    textContent: 'Allow',
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  };
  const on: Record<string, (e: { persisted?: boolean; preventDefault?: () => void }) => void> = {};
  const form = {
    querySelector: () => button,
    addEventListener: (type: string, f: (typeof on)[string]) => {
      on[type] = f;
    },
  };
  runInNewContext(source, {
    document: { querySelectorAll: () => [form] },
    addEventListener: (type: string, f: (typeof on)[string]) => {
      on[type] = f;
    },
  });
  let stopped = 0;
  const press = () =>
    on.submit({
      preventDefault: () => {
        stopped++;
      },
    });
  press();
  assert.equal(button.textContent, 'Allowing…');
  assert.equal(stopped, 0);
  press();
  assert.equal(stopped, 1);
  on.pageshow({ persisted: false });
  assert.equal(button.textContent, 'Allowing…');
  on.pageshow({ persisted: true });
  assert.equal(button.textContent, 'Allow');
  assert.equal(button.getAttribute('aria-busy'), null);
  press();
  assert.equal(stopped, 1);
});
