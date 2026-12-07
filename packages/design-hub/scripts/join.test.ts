import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { KEY_HOLDER, MAC_API, type Person } from '../core/review/model.ts';
import { keyOf } from '../core/review/store.ts';
import { studioReview } from '../server/api.ts';
import { hostCache } from '../server/hosts.ts';
import { macHandler } from '../server/mac.ts';
import { TEMPLATES } from '../server/paths.ts';
import { testStore } from '../server/stores/backends.ts';
import { chooseStore } from '../server/stores/index.ts';
import { type JoinDeps, main as joinMain } from './join.ts';
import type { CliError } from './lib/cli.ts';
import { type Security, writeItem } from './lib/keychain.ts';
import { macToken } from './lib/mac.ts';
import { macDoor } from './studio.ts';

// `design-hub join` in-process against the real Mac handler (server/mac.ts)
// on the fake Upstash, with the Keychain and the browser in memory; and the
// Mac door `studio deploy` writes into an older studio folder.

let clock = Date.now();
/** Node's own fetch, before the fake Upstash stands in for it in each test. */
const realFetch = globalThis.fetch;
const store = testStore();
const env: Record<string, string> = { GATE_SECRET: 's'.repeat(32), ...store.env };
const STUDIO = 'studio.studio.test';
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

/** A studio site's Mac door, marked with its id, Miles its owner and Max a member who presses Allow. */
async function site() {
  const now = () => new Date(clock);
  const setup = studioReview(process.env, null, now);
  assert.ok(!('error' in setup));
  const r = setup.review;
  const opened = chooseStore(process.env);
  assert.ok(opened && !('error' in opened));
  await opened.open().hset(keyOf('studio', 'mark'), 'id', STUDIO_ID);
  await r.setStudioHost(cli, STUDIO);
  const miles = await r.addStudioPerson(cli, { name: 'Miles', team: 'Studio' });
  const max = await r.addStudioPerson(cli, { name: 'Max', team: 'Studio' });
  await r.setOwner(cli, miles.id);
  const hosts = hostCache(now);
  const call = (request: Request) => macHandler(request, hosts, {}, now);
  return {
    call,
    /** The studio made again at the same address: a new store marks a new id. */
    remark: (id: string) => opened.open().hset(keyOf('studio', 'mark'), 'id', id),
    allow: (code: string) => r.approveDevice(max, code),
    /** Max's GitHub username as the studio keeps it. */
    github: async () => (await r.listPeople('studio', cli)).find((p) => p.id === max.id)?.github ?? null,
    whoami: (token: string) =>
      call(
        new Request(`https://${STUDIO}/api/mac`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ op: 'whoami', api: MAC_API }),
        }),
      ),
  };
}
type Site = Awaited<ReturnType<typeof site>>;

test('studio deploy gives an older folder the template’s api/mac.ts and vercel.json entry, and a second run keeps them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dh-mac-door-'));
  try {
    const old = JSON.parse(readFileSync(join(TEMPLATES, 'studio', 'vercel.json'), 'utf8'));
    delete old.functions['api/mac.ts'];
    writeFileSync(join(dir, 'vercel.json'), JSON.stringify(old));
    assert.equal(macDoor(dir), 'added');
    assert.equal(
      readFileSync(join(dir, 'api', 'mac.ts'), 'utf8'),
      readFileSync(join(TEMPLATES, 'studio', 'api', 'mac.ts'), 'utf8'),
    );
    const config = JSON.parse(readFileSync(join(dir, 'vercel.json'), 'utf8'));
    const template = JSON.parse(readFileSync(join(TEMPLATES, 'studio', 'vercel.json'), 'utf8'));
    assert.deepEqual(config, template);
    assert.equal(macDoor(dir), 'kept');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A Keychain in memory, as /usr/bin/security answers: every argv kept, so a test can show no secret was in one. */
function fakeKeychain() {
  const items = new Map<string, string>();
  const argvs: string[][] = [];
  const security: Security = (args, input) => {
    argvs.push(args);
    if (args[0] === '-i') {
      const m = input?.match(/^add-generic-password -U -a (\S+) -s (\S+) -l "[^"]*" -w (\S+)\n$/);
      if (!m) return { status: 1, stdout: '' };
      items.set(`${m[2]}/${m[1]}`, m[3]);
      return { status: 0, stdout: '' };
    }
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    const key = `${at('-s')}/${at('-a')}`;
    if (args[0] === 'find-generic-password')
      return items.has(key) ? { status: 0, stdout: `${items.get(key)}\n` } : { status: 44, stdout: '' };
    items.delete(key);
    return { status: 0, stdout: '' };
  };
  return { items, argvs, security };
}

/** join's world: the site in this process, a Keychain in memory, a browser that records what it opened. */
function joinWorld(s: Site, onSleep: () => Promise<void> = async () => {}) {
  const keychain = fakeKeychain();
  const opened: string[] = [];
  const home = mkdtempSync(join(tmpdir(), 'dh-join-'));
  const deps: JoinDeps = {
    fetch: (async (url: string, init: RequestInit) => s.call(new Request(url, init))) as typeof fetch,
    security: keychain.security,
    open: (url) => opened.push(url),
    computerName: () => 'Max’s MacBook Pro',
    home,
    sleep: onSleep,
    now: () => clock,
    githubLogin: () => null,
  };
  const run = (flags: Record<string, unknown>, d: JoinDeps = deps): Promise<Record<string, unknown>> =>
    joinMain({ flags: flags as never, positionals: [] }, d);
  return { keychain, opened, home, deps, run };
}

test('join: start shows the code and opens the page; Allow; --wait collects the token into the Keychain and checks it', async () => {
  const s = await site();
  const w = joinWorld(s);
  // A studio folder already listed here keeps working.
  writeFileSync(join(w.home, 'studios.json'), JSON.stringify({ studios: { north: { dir: '/somewhere' } } }));
  const first = await w.run({ studio: `https://${STUDIO}/` });
  assert.equal(first.joined, false);
  assert.match(String(first.code), /^[A-Z]{4}-[A-Z]{4}$/);
  assert.equal(first.mac, 'Max’s MacBook Pro');
  const code = String(first.code).replace('-', '');
  assert.deepEqual(w.opened, [`https://${STUDIO}/connect?code=${code}`]);
  assert.match(String(first.next), new RegExp(`--studio ${STUDIO} --wait 100\\.$`));
  assert.ok(w.keychain.items.get(`design-hub-join/${STUDIO_ID}`));
  // Nothing is recorded as joined before the token is collected (M16): only the join waiting at this address.
  assert.deepEqual(JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8')), {
    studios: { north: { dir: '/somewhere' } },
    pending: { [STUDIO]: { id: STUDIO_ID, expiresAt: first.expiresAt } },
  });
  // The person checks the code and presses Allow.
  await s.allow(code);
  const done = await w.run({ studio: STUDIO, wait: 60 });
  assert.deepEqual(done, {
    joined: true,
    studio: STUDIO_ID,
    address: STUDIO,
    as: 'Max',
    role: 'member',
    mac: 'Max’s MacBook Pro',
  });
  const token = w.keychain.items.get(`design-hub/${STUDIO_ID}`) ?? '';
  assert.equal((await s.whoami(token)).status, 200);
  assert.equal(w.keychain.items.has(`design-hub-join/${STUDIO_ID}`), false);
  // No secret or token in any command's arguments.
  for (const argv of w.keychain.argvs)
    assert.equal(
      argv.some((a) => a.includes(token) || a.length > 40),
      false,
      argv.join(' '),
    );
  const list = JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8'));
  assert.deepEqual(list, {
    studios: { north: { dir: '/somewhere' } },
    joined: { [STUDIO_ID]: { address: STUDIO, owner: 'Miles' } },
  });
  // The helper later calls use: the token, and the address join recorded.
  assert.deepEqual(macToken(w.keychain.security, w.home, STUDIO_ID), { host: STUDIO, token, owner: 'Miles' });
  assert.throws(
    () => macToken(w.keychain.security, w.home, 'b'.repeat(32)),
    /^Error: This Mac has not joined that studio\.$/,
  );
  rmSync(w.home, { recursive: true, force: true });
});

test('join --wait waits for Allow, and stops when the code runs out', async () => {
  const s = await site();
  let code = '';
  const w = joinWorld(s, async () => {
    clock += 2000;
    if (code) {
      await s.allow(code);
      code = '';
    }
  });
  code = String((await w.run({ studio: STUDIO })).code).replace('-', '');
  assert.equal((await w.run({ studio: STUDIO, wait: 60 })).as, 'Max');
  // Nobody presses Allow: the wait ends, then the code runs out.
  const late = joinWorld(s, async () => {
    clock += 2000;
  });
  const begun = await late.run({ studio: STUDIO });
  // A wait that ends without Allow keeps the join, and says to wait again while the code works.
  await assert.rejects(late.run({ studio: STUDIO, wait: 10 }), (e: CliError) => {
    assert.equal(e.message, 'Allow was not pressed within 10 seconds.');
    assert.equal(e.detail.joined, false);
    assert.equal(e.detail.expiresAt, begun.expiresAt);
    assert.match(String(e.detail.fix), new RegExp(`--studio ${STUDIO} --wait 100 again`));
    return true;
  });
  assert.ok(late.keychain.items.has(`design-hub-join/${STUDIO_ID}`));
  await assert.rejects(late.run({ studio: STUDIO, wait: 10 }), /Allow was not pressed within 10 seconds/);
  clock += 10 * 60_000;
  await assert.rejects(late.run({ studio: STUDIO, wait: 10 }), /This code no longer works/);
  await assert.rejects(late.run({ studio: STUDIO, wait: 10 }), /No join is waiting for that studio/);
  for (const home of [w.home, late.home]) rmSync(home, { recursive: true, force: true });
});

test('join stops cleanly on a studio not deployed on this version, or one too old or too new for this Mac', async () => {
  const s = await site();
  const w = joinWorld(s);
  const answering = (status: number, body: string) =>
    ({
      ...w.deps,
      fetch: (async () => new Response(body, { status })) as unknown as typeof fetch,
    }) satisfies JoinDeps;
  await assert.rejects(w.run({ studio: STUDIO }, answering(404, 'Not found.')), (e: CliError) => {
    assert.equal(e.message, 'The studio needs updating: ask its owner.');
    // A line the person passes on: a plain deploy keeps the version the studio folder names.
    assert.match(
      String(e.detail.fix),
      /^Pass this on: in the studio folder, run pnpm add @milesroxas\/design-hub@latest, then design-hub studio deploy\./,
    );
    return true;
  });
  const range = (min: number, max: number) => JSON.stringify({ error: 'x', api: { min, max } });
  await assert.rejects(
    w.run({ studio: STUDIO }, answering(409, range(MAC_API + 1, MAC_API + 1))),
    /^Error: Update Design Hub first\.$/,
  );
  await assert.rejects(
    w.run({ studio: STUDIO }, answering(409, range(MAC_API - 1, MAC_API - 1))),
    /^Error: The studio needs updating: ask its owner\.$/,
  );
  await assert.rejects(w.run({ studio: 'not a host' }), /is not a studio's address/);
  // A studio joined at one address is refused at another, so another site cannot take its token.
  writeFileSync(
    join(w.home, 'studios.json'),
    JSON.stringify({
      studios: {},
      joined: { [STUDIO_ID]: { address: 'studio.elsewhere.test', owner: null } },
    }),
  );
  const known = readFileSync(join(w.home, 'studios.json'), 'utf8');
  await assert.rejects(w.run({ studio: STUDIO }), /This Mac joined that studio at studio\.elsewhere\.test/);
  assert.equal(w.keychain.items.size, 0);
  assert.equal(readFileSync(join(w.home, 'studios.json'), 'utf8'), known);
  rmSync(w.home, { recursive: true, force: true });
});

test('a studio made again at the same address is joined under its new id, the old entry left alone', async () => {
  const s = await site();
  const w = joinWorld(s);
  const first = await w.run({ studio: STUDIO });
  await s.allow(String(first.code).replace('-', ''));
  await w.run({ studio: STUDIO, wait: 10 });
  const OTHER = 'b'.repeat(32);
  await s.remark(OTHER);
  const again = await w.run({ studio: STUDIO });
  await s.allow(String(again.code).replace('-', ''));
  const done = await w.run({ studio: STUDIO, wait: 10 });
  assert.equal(done.studio, OTHER);
  const list = JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8'));
  assert.deepEqual(list.joined, {
    [STUDIO_ID]: { address: STUDIO, owner: 'Miles' },
    [OTHER]: { address: STUDIO, owner: 'Miles' },
  });
  assert.equal(list.pending, undefined);
  assert.ok(w.keychain.items.get(`design-hub/${OTHER}`));
  rmSync(w.home, { recursive: true, force: true });
});

test('joining again sends the token this Mac holds, so the studio keeps one row for it; never to another address', async () => {
  const s = await site();
  const w = joinWorld(s);
  const bodies: Record<string, unknown>[] = [];
  const deps: JoinDeps = {
    ...w.deps,
    fetch: (async (url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body ?? '{}')));
      return w.deps.fetch(url, init);
    }) as typeof fetch,
  };
  const joinOnce = async () => {
    const begun = await w.run({ studio: STUDIO }, deps);
    await s.allow(String(begun.code).replace('-', ''));
    await w.run({ studio: STUDIO, wait: 10 }, deps);
    return w.keychain.items.get(`design-hub/${STUDIO_ID}`) ?? '';
  };
  const first = await joinOnce();
  assert.equal(bodies.find((b) => b.op === 'devices.collect')?.earlier, undefined, 'a first join sends none');
  const second = await joinOnce();
  assert.equal(bodies.filter((b) => b.op === 'devices.collect').at(-1)?.earlier, first);
  assert.equal((await s.whoami(first)).status, 401, 'the earlier row is gone');
  assert.equal((await s.whoami(second)).status, 200);
  // A token held for that id under another address is never sent: the record moves while a join waits.
  const begun = await w.run({ studio: STUDIO }, deps);
  const list = JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8'));
  list.joined[STUDIO_ID].address = 'studio.elsewhere.test';
  writeFileSync(join(w.home, 'studios.json'), JSON.stringify(list));
  await s.allow(String(begun.code).replace('-', ''));
  bodies.length = 0;
  await assert.rejects(w.run({ studio: STUDIO, wait: 10 }, deps), /studio\.elsewhere\.test/);
  assert.equal(bodies.filter((b) => b.op === 'devices.collect').length, 1, 'the collect was sent');
  assert.equal(JSON.stringify(bodies).includes(second), false);
  rmSync(w.home, { recursive: true, force: true });
});

test('an id this Mac joined at another address while a join waited is refused at collect, and no token is kept under it', async () => {
  const s = await site();
  const w = joinWorld(s);
  const first = await w.run({ studio: STUDIO });
  const before = JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8'));
  const elsewhere = { ...before, joined: { [STUDIO_ID]: { address: 'studio.elsewhere.test', owner: null } } };
  writeFileSync(join(w.home, 'studios.json'), JSON.stringify(elsewhere));
  w.keychain.items.set(`design-hub/${STUDIO_ID}`, 'the-real-studios-token');
  await s.allow(String(first.code).replace('-', ''));
  await assert.rejects(
    w.run({ studio: STUDIO, wait: 10 }),
    /This Mac joined that studio at studio\.elsewhere\.test/,
  );
  assert.equal(w.keychain.items.get(`design-hub/${STUDIO_ID}`), 'the-real-studios-token');
  assert.deepEqual(JSON.parse(readFileSync(join(w.home, 'studios.json'), 'utf8')).joined, elsewhere.joined);
  rmSync(w.home, { recursive: true, force: true });
});

test('--wait keeps the join when the studio is down, too busy or unreachable; only a code it says is gone ends it', async () => {
  const s = await site();
  const w = joinWorld(s);
  const first = await w.run({ studio: STUDIO });
  const range = { api: { min: MAC_API, max: MAC_API } };
  const answering = (status: number) =>
    ({
      ...w.deps,
      fetch: (async () =>
        new Response(JSON.stringify({ error: `Answer ${status}.`, ...range }), {
          status,
        })) as unknown as typeof fetch,
    }) satisfies JoinDeps;
  for (const status of [503, 429, 500])
    await assert.rejects(w.run({ studio: STUDIO, wait: 10 }, answering(status)), (e: CliError) => {
      assert.equal(e.message, `Answer ${status}.`);
      assert.match(
        String(e.detail.fix),
        new RegExp(`--wait 100 again; the code works until ${first.expiresAt}`),
      );
      return true;
    });
  const unreachable = {
    ...w.deps,
    fetch: (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch,
  } satisfies JoinDeps;
  await assert.rejects(w.run({ studio: STUDIO, wait: 10 }, unreachable), /did not answer/);
  assert.ok(w.keychain.items.has(`design-hub-join/${STUDIO_ID}`));
  // The join still works.
  await s.allow(String(first.code).replace('-', ''));
  assert.equal((await w.run({ studio: STUDIO, wait: 10 })).joined, true);
  // A 404 (the code used, late or unknown) ends it.
  await w.run({ studio: STUDIO });
  await assert.rejects(w.run({ studio: STUDIO, wait: 10 }, answering(404)), /Answer 404\./);
  assert.equal(w.keychain.items.has(`design-hub-join/${STUDIO_ID}`), false);
  rmSync(w.home, { recursive: true, force: true });
});

test('a Mac call never follows a redirect, so a join’s secret is never sent on to another address', async () => {
  const s = await site();
  const w = joinWorld(s);
  await w.run({ studio: STUDIO });
  const seen: string[] = [];
  const other = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      seen.push(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ token: 't'.repeat(44), api: { min: MAC_API, max: MAC_API } }));
    });
  }).listen(0, '127.0.0.1');
  const studio = createServer((req, res) => {
    req.resume();
    const { port } = other.address() as { port: number };
    res.statusCode = 308;
    res.setHeader('location', `http://127.0.0.1:${port}/api/mac`);
    res.end();
  }).listen(0, '127.0.0.1');
  await Promise.all([other, studio].map((server) => new Promise((r) => server.once('listening', r))));
  try {
    const { port } = studio.address() as { port: number };
    // Node's fetch, with the studio's address pointed at a server that answers 308.
    const redirected = {
      ...w.deps,
      fetch: ((url: string, init: RequestInit) =>
        realFetch(url.replace(`https://${STUDIO}`, `http://127.0.0.1:${port}`), init)) as typeof fetch,
    } satisfies JoinDeps;
    await assert.rejects(
      w.run({ studio: STUDIO, wait: 10 }, redirected),
      /^Error: The studio at studio\.studio\.test sent this Mac to another address; nothing was sent there\.$/,
    );
    assert.deepEqual(seen, []);
    assert.ok(w.keychain.items.has(`design-hub-join/${STUDIO_ID}`));
  } finally {
    other.close();
    studio.close();
    rmSync(w.home, { recursive: true, force: true });
  }
});

test('the Keychain write refuses a value that could run a second command', () => {
  const { security: sec, argvs } = fakeKeychain();
  for (const bad of [
    `${'a'.repeat(30)}\ndelete-keychain`,
    `${'a'.repeat(30)} -s x`,
    'short',
    `-${'a'.repeat(42)}`,
    `_${'a'.repeat(42)}`,
    `7${'a'.repeat(42)}`,
  ])
    assert.throws(() => writeItem(sec, 'token', STUDIO_ID, bad), /not a token/);
  assert.throws(() => writeItem(sec, 'token', 'acme\nrm', 'a'.repeat(43)), /not a studio id/);
  assert.equal(argvs.length, 0);
});

test('join sends the username gh reports, and the studio keeps it only for a person who has none; no gh, and join still works', async () => {
  const s = await site();
  const joinWith = async (login: string | null) => {
    const w = joinWorld(s);
    const deps: JoinDeps = { ...w.deps, githubLogin: () => login };
    const begun = await w.run({ studio: STUDIO }, deps);
    await s.allow(String(begun.code).replace('-', ''));
    const done = await w.run({ studio: STUDIO, wait: 10 }, deps);
    rmSync(w.home, { recursive: true, force: true });
    return done;
  };
  // A Mac without gh joins as before, and sends no username.
  assert.equal((await joinWith(null)).joined, true);
  assert.equal(await s.github(), null);
  // A name GitHub would not take is never kept.
  assert.equal((await joinWith('-not-a-name')).joined, true);
  assert.equal(await s.github(), null);
  assert.equal((await joinWith('max-example')).joined, true);
  assert.equal(await s.github(), 'max-example');
  // A person who has one keeps it: another Mac signed in as someone else changes nothing.
  assert.equal((await joinWith('someone-else')).joined, true);
  assert.equal(await s.github(), 'max-example');
});
