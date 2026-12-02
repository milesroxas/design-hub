// `studio email` (email.md, "Turning it on"), on a fake team, a fake DNS and a
// Resend from memory: one test per step of the order, each stopped there and
// finished by the next run; a verified domain that gets no DNS call; no secret
// on the site before the test mail; no key in anything printed; and --off.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEnv } from '../server/env.ts';
import { localStudio } from '../server/local.ts';
import { senderName } from '../server/mailer.ts';
import { type Args, runCommand } from './lib/cli.ts';
import { fakeDeps } from './lib/fake-host.ts';
import { readStudio } from './lib/studios.ts';
import { run, spec } from './studio.ts';

type Flags = Args<typeof spec>['flags'];
const flags = (given: Partial<Flags>): Flags =>
  Object.fromEntries([
    ...Object.keys(spec.flags).map((k) => [k, undefined]),
    ['region', 'iad1'],
    ['off', false],
    ...Object.entries(given),
  ]) as Flags;

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));

const FULL = 're_full_0123456789abcdefghij';
const FROM = 'North Studio <signin@mail.example.com>';
const TEST = 'ed@example.net';

/** The four records Resend answers a new domain with, named relative to the apex (email-findings.md, a). */
const RECORDS = [
  { record: 'DKIM', name: 'resend._domainkey.mail', type: 'TXT', value: 'p=MIGfMA0GCSq' },
  {
    record: 'SPF',
    name: 'send.mail',
    type: 'MX',
    value: 'feedback-smtp.us-east-1.amazonses.com',
    priority: 10,
  },
  { record: 'SPF', name: 'send.mail', type: 'TXT', value: 'v=spf1 include:amazonses.com ~all' },
  { record: 'SPF', name: 'rsend.mail', type: 'CNAME', value: 'send.forge.rmta.net' },
];

type Domain = { id: string; name: string; status: string; records: typeof RECORDS };
type Key = { id: string; name: string; token: string; domain: string; live: boolean };

/**
 * Resend's API from memory, as findings (a) to (f) record it. Each request
 * goes in `calls` beside the host's. A refusal names the key it was sent,
 * so a test can say no key reaches what the command prints.
 */
function fakeResend(calls: string[]) {
  let n = 0;
  const r = {
    domains: [] as Domain[],
    keys: [] as Key[],
    sent: [] as { from: string; to: string[]; key: string }[],
    /** Looks at a domain after its verify until it is verified; Infinity never verifies. */
    verifyAfter: 1,
    looks: 0,
    /** `METHOD /path` that answers 500 once, or the test mail's refusal. */
    fail: new Set<string>(),
    refuseMail: false,
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const covers = (d: Domain, address: string) => {
    const at = address.slice(address.indexOf('@') + 1, address.lastIndexOf('>') > 0 ? -1 : undefined);
    return at === d.name || at.endsWith(`.${d.name}`);
  };
  const mail = (auth: string, body: { from: string; to: string[] }) => {
    const key = r.keys.find((k) => k.token === auth && k.live);
    const domain = r.domains.find((d) => d.id === key?.domain);
    if (!key || !domain)
      return reply(401, { name: 'validation_error', message: `API key ${auth} is invalid` });
    if (domain.status !== 'verified' || !covers(domain, body.from) || r.refuseMail)
      return reply(403, { message: `Not authorized to send with ${auth}` });
    r.sent.push({ from: body.from, to: body.to, key: auth });
    return reply(200, { id: `mail_${++n}` });
  };
  const domains = (method: string, path: string, body: { name?: string }) => {
    if (path === '/domains' && method === 'GET')
      return reply(200, { data: r.domains.map(({ records: _, ...d }) => d) });
    if (path === '/domains' && method === 'POST') {
      if (r.domains.some((d) => d.name === body.name))
        return reply(403, { name: 'validation_error', message: 'The domain has been registered already.' });
      const d = { id: `dom_${++n}`, name: String(body.name), status: 'not_started', records: RECORDS };
      r.domains.push(d);
      return reply(201, d);
    }
    const domain = r.domains.find((d) => path.startsWith(`/domains/${d.id}`));
    if (!domain) return null;
    if (path.endsWith('/verify')) {
      domain.status = domain.status === 'verified' ? 'verified' : 'pending';
      r.looks = 0;
      return reply(200, { object: 'domain', id: domain.id });
    }
    if (domain.status === 'pending' && ++r.looks >= r.verifyAfter) domain.status = 'verified';
    return reply(200, domain);
  };
  const keys = (method: string, path: string, body: { name?: string; domain_id?: string }) => {
    if (path === '/api-keys' && method === 'GET')
      return reply(200, { data: r.keys.filter((k) => k.live).map(({ id, name }) => ({ id, name })) });
    if (path === '/api-keys' && method === 'POST') {
      const token = `re_send_${++n}_abcdefghijkl`;
      const key = {
        id: `key_${n}`,
        name: String(body.name),
        token,
        domain: String(body.domain_id),
        live: true,
      };
      r.keys.push(key);
      return reply(201, { id: key.id, token });
    }
    const key = r.keys.find((k) => path === `/api-keys/${k.id}` && k.live);
    if (!key || method !== 'DELETE') return null;
    key.live = false;
    return reply(200, { deleted: true });
  };
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const path = new URL(input).pathname;
    const method = init.method ?? 'GET';
    const auth = String((init.headers as Record<string, string>).authorization).replace(/^Bearer /, '');
    calls.push(`resend ${method} ${path}`);
    if (r.fail.delete(`${method} ${path.replace(/\/[a-z]+_\d+/, '/<id>')}`))
      return reply(500, { statusCode: 500, name: 'application_error', message: `Down for ${auth}` });
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/emails') return mail(auth, body);
    if (auth !== FULL) return reply(401, { name: 'restricted_api_key', message: `${auth} cannot read` });
    return (
      domains(method, path, body) ??
      keys(method, path, body) ??
      reply(404, { name: 'not_found', message: 'Not found' })
    );
  }) as unknown as typeof fetch;
  return Object.assign(r, { fetcher });
}

/** A studio on Cloudflare DNS, made by `studio create` on the fakes, with a Resend beside it. */
async function studio(given: Partial<Flags> = {}) {
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  const cf = join(tmp('t'), 'cf-token');
  writeFileSync(cf, 'cf_0123456789abcdefghijklmn\n');
  await run(
    {
      positionals: ['create'],
      flags: flags({
        slug: 'north',
        apex: 'example.com',
        name: 'North Studio',
        owner: 'Ed Example',
        team: 'north-team',
        dns: 'cloudflare',
        'cloudflare-token-file': cf,
        dir,
        ...given,
      }),
    },
    f.deps,
  );
  const resend = fakeResend(f.fake.calls);
  f.deps.fetcher = resend.fetcher;
  const keyFile = join(tmp('k'), 'resend-key');
  writeFileSync(keyFile, `${FULL}\n`);
  f.fake.calls.length = 0;
  const email = (more: Partial<Flags> = {}) =>
    run(
      {
        positionals: ['email'],
        flags: flags({ studio: 'north', from: FROM, test: TEST, 'resend-key-file': keyFile, ...more }),
      },
      f.deps,
    );
  return { ...f, home, dir, resend, keyFile, email };
}

/** The send-only keys Resend holds for the studio, live. */
const liveKeys = (resend: ReturnType<typeof fakeResend>) => resend.keys.filter((k) => k.live);

test('studio email on a new domain: the seven steps in order, Cloudflare writing the records, and the site’s secrets only after the test mail', async () => {
  const s = await studio();
  const out = await s.email();
  const id = String(readStudio(s.dir).id).slice(0, 8);
  const key = liveKeys(s.resend);
  assert.equal(key.length, 1);
  assert.equal(key[0].name, `design-hub-north-${id}`);
  assert.deepEqual(
    s.fake.calls.filter((c) => !c.startsWith('pnpm')),
    [
      'resend GET /domains',
      'resend POST /domains',
      'dns records 4',
      `resend POST /domains/${s.resend.domains[0].id}/verify`,
      `resend GET /domains/${s.resend.domains[0].id}`,
      'resend POST /api-keys',
      'resend POST /emails',
      'removeSecret RESEND_API_KEY',
      'setSecret RESEND_API_KEY',
      'removeSecret MAIL_FROM',
      'setSecret MAIL_FROM',
      'deploy',
      'deployments',
      'removeDeployment dpl_new1',
      'deployments',
      'resend GET /api-keys',
    ],
  );
  // The records go to the apex's zone, named in full.
  assert.deepEqual(
    s.recorded[0].map((r) => `${r.type} ${r.name}`),
    [
      'TXT resend._domainkey.mail.example.com',
      'MX send.mail.example.com',
      'TXT send.mail.example.com',
      'CNAME rsend.mail.example.com',
    ],
  );
  assert.equal(s.recorded[0][1].priority, 10);
  // The test mail went from the sender, with the key the site now holds.
  assert.deepEqual(s.resend.sent, [{ from: FROM, to: [TEST], key: key[0].token }]);
  assert.equal(s.fake.env.get('RESEND_API_KEY'), key[0].token);
  assert.equal(s.fake.env.get('MAIL_FROM'), FROM);
  const env = readEnv(s.dir);
  assert.equal(env.RESEND_FULL_KEY, FULL);
  assert.equal(env.RESEND_API_KEY, key[0].token);
  assert.equal(env.MAIL_FROM, FROM);
  assert.equal(out.dns, 'added');
  assert.equal(out.domain, 'mail.example.com');
  assert.equal(out.test, 'sent');
  assert.equal(out.keysRemoved, 0);
  assert.equal(JSON.stringify(out).includes(FULL) || JSON.stringify(out).includes(key[0].token), false);
});

test('a domain the account has verified, or a verified parent, gets no DNS call at all, and no domain made or verified', async () => {
  for (const name of ['mail.example.com', 'example.com']) {
    const s = await studio();
    s.resend.domains.push({ id: 'dom_9', name, status: 'verified', records: RECORDS });
    let asked = 0;
    const dns = s.deps.dns;
    s.deps.dns = (...args) => {
      asked++;
      return dns(...args);
    };
    const out = await s.email();
    assert.equal(asked, 0, name);
    assert.deepEqual(s.recorded, []);
    assert.equal(out.dns, 'none');
    assert.equal(out.domain, name);
    assert.equal(
      s.fake.calls.some(
        (c) => c === 'resend POST /domains' || c.endsWith('/verify') || c.startsWith('resend GET /domains/'),
      ),
      false,
    );
    assert.equal(liveKeys(s.resend)[0].domain, 'dom_9');
  }
});

test('step 1: a key file that cannot be read, or holds no key, stops before anything is written; the next run finishes', async () => {
  const s = await studio();
  const bad = join(tmp('k'), 'bad');
  writeFileSync(bad, 'two keys\nhere');
  await assert.rejects(s.email({ 'resend-key-file': bad }), /does not hold one Resend API key/);
  await assert.rejects(s.email({ 'resend-key-file': join(bad, 'none') }), /could not be read/);
  await assert.rejects(s.email({ 'resend-key-file': undefined }), /No RESEND_FULL_KEY in the studio's .env/);
  assert.equal(readEnv(s.dir).RESEND_FULL_KEY, undefined);
  assert.deepEqual(s.fake.calls, []);
  await s.email();
  assert.equal(s.fake.env.get('MAIL_FROM'), FROM);
});

test('step 2: Resend down when the domains are read stops with the full key kept; the next run, with no key file, finishes', async () => {
  const s = await studio();
  s.resend.fail.add('GET /domains');
  await assert.rejects(s.email(), /Resend refused GET \/domains \(500\)/);
  assert.equal(readEnv(s.dir).RESEND_FULL_KEY, FULL);
  const out = await s.email({ 'resend-key-file': undefined });
  assert.equal(out.test, 'sent');
  assert.equal(s.resend.domains.length, 1);
});

test('step 3: records the DNS refuses stop the run after the domain is made; the next run makes no second domain and finishes', async () => {
  const s = await studio();
  s.records.answer = new Error(
    'The mail domain already has DNS records that differ from what Resend asks for.',
  );
  await assert.rejects(s.email(), /already has DNS records that differ/);
  assert.equal(s.resend.domains.length, 1);
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  s.records.answer = 'exists';
  s.fake.calls.length = 0;
  const out = await s.email();
  assert.equal(s.fake.calls.includes('resend POST /domains'), false);
  assert.equal(s.resend.domains.length, 1);
  assert.equal(out.dns, 'exists');
  // Printed records (Vercel DNS, manual) are named in the stop, and the run goes on once Resend sees them.
  const p = await studio();
  p.records.answer = { records: ['TXT resend._domainkey.mail.example.com p=MIGfMA0GCSq'] };
  p.resend.verifyAfter = Number.POSITIVE_INFINITY;
  await assert.rejects(p.email(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.match(
      e.message,
      /Add the records listed at the DNS provider, then run this again; nothing was set on the site/,
    );
    assert.deepEqual(e.detail?.records, ['TXT resend._domainkey.mail.example.com p=MIGfMA0GCSq']);
    assert.match(String(e.detail?.fix), /Add each record at the DNS provider, then run this again/);
    return true;
  });
  p.resend.verifyAfter = 1;
  assert.equal((await p.email()).dns, 'printed');
});

test('step 4: a domain not verified in time stops with “run this again” and nothing on the site; the next run finishes', async () => {
  const s = await studio();
  s.resend.verifyAfter = Number.POSITIVE_INFINITY;
  await assert.rejects(s.email(), /has not verified mail.example.com yet/);
  // It looked twelve times, waiting between them.
  assert.equal(s.fake.calls.filter((c) => c.startsWith('resend GET /domains/')).length, 12);
  assert.deepEqual(liveKeys(s.resend), []);
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  s.resend.verifyAfter = 1;
  await s.email();
  assert.equal(s.resend.domains[0].status, 'verified');
  assert.equal(s.fake.env.get('MAIL_FROM'), FROM);
});

test('step 5: a send-only key Resend will not make stops the run; the next run finishes', async () => {
  const s = await studio();
  s.resend.fail.add('POST /api-keys');
  await assert.rejects(s.email(), /Resend refused POST \/api-keys/);
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  await s.email();
  assert.equal(liveKeys(s.resend).length, 1);
});

test('step 6: a test mail Resend refuses sets no secret on the site or in .env; the next run finishes and removes the key the stopped run made', async () => {
  const s = await studio();
  s.resend.refuseMail = true;
  await assert.rejects(s.email(), /Resend refused the test mail; nothing was set on the site/);
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  assert.equal(s.fake.env.has('MAIL_FROM'), false);
  assert.equal(readEnv(s.dir).RESEND_API_KEY, undefined);
  assert.equal(readEnv(s.dir).MAIL_FROM, undefined);
  assert.equal(
    s.fake.calls.some((c) => c.startsWith('setSecret') || c === 'deploy'),
    false,
  );
  assert.equal(liveKeys(s.resend).length, 1);
  s.resend.refuseMail = false;
  const out = await s.email();
  assert.equal(out.keysRemoved, 1);
  const live = liveKeys(s.resend);
  assert.equal(live.length, 1);
  assert.equal(s.fake.env.get('RESEND_API_KEY'), live[0].token);
});

test('step 7: a deploy that fails after the secrets are set keeps the earlier key alive; the next run deploys and only then removes both', async () => {
  const s = await studio();
  await s.email();
  const first = liveKeys(s.resend)[0];
  const deploy = s.fake.host.deploy;
  s.fake.host.deploy = async () => ({ id: 'dpl_bad', state: 'ERROR' });
  await assert.rejects(s.email(), /not ready; nothing older was removed/);
  // The live site still sends with the first key: it is not removed.
  assert.equal(first.live, true);
  assert.equal(liveKeys(s.resend).length, 2);
  s.fake.host.deploy = deploy;
  s.fake.calls.length = 0;
  const out = await s.email();
  assert.equal(out.keysRemoved, 2);
  const live = liveKeys(s.resend);
  assert.equal(live.length, 1);
  assert.equal(s.fake.env.get('RESEND_API_KEY'), live[0].token);
  assert.equal(readEnv(s.dir).RESEND_API_KEY, live[0].token);
  // The new key is on the site and deployed before any earlier one goes.
  const deployed = s.fake.calls.indexOf('deploy');
  const deletes = s.fake.calls.flatMap((c, i) => (c.startsWith('resend DELETE /api-keys/') ? [i] : []));
  assert.equal(deletes.length, 2);
  assert.ok(deletes.every((i) => i > deployed));
});

test('no secret is set on the site before the test mail is accepted, on any run', async () => {
  const s = await studio();
  await s.email();
  await s.email();
  const mails = s.fake.calls.flatMap((c, i) => (c === 'resend POST /emails' ? [i] : []));
  const sets = s.fake.calls.flatMap((c, i) => (c.startsWith('setSecret') ? [i] : []));
  assert.equal(mails.length, 2);
  assert.equal(sets.length, 4);
  assert.ok(sets.slice(0, 2).every((i) => i > mails[0] && i < mails[1]));
  assert.ok(sets.slice(2).every((i) => i > mails[1]));
});

test('only the studio’s own send-only keys are removed: never the full key, nor another studio’s', async () => {
  const s = await studio();
  s.resend.keys.push(
    { id: 'key_901', name: 'design-hub', token: FULL, domain: '', live: true },
    {
      id: 'key_902',
      name: 'design-hub-south-12345678',
      token: 're_other_abcdefghijk',
      domain: '',
      live: true,
    },
  );
  await s.email();
  await s.email();
  assert.deepEqual(
    liveKeys(s.resend)
      .map((k) => k.id)
      .slice(0, 2),
    ['key_901', 'key_902'],
  );
  assert.equal(liveKeys(s.resend).length, 3);
});

test('the sender must be a name and an address at the apex or below it, and no host the studio serves', async () => {
  const s = await studio();
  for (const [from, said] of [
    ['signin@mail.example.com', /takes a name and an address/],
    ['North <not an address>', /takes a name and an address/],
    ['North <signin@example.net>', /at example.com or below it/],
    ['North <signin@notexample.com>', /at example.com or below it/],
    ['North <signin@studio.example.com>', /studio.example.com is a host this studio serves/],
  ] as const)
    await assert.rejects(s.email({ from }), said, from);
  // A client whose host is mail.<apex>, from before `mail` was kept, keeps it: the sender goes elsewhere.
  await s.review.addClient(localStudio('cli', 'CLI'), {
    slug: 'acme',
    host: 'mail.example.com',
    name: 'Acme',
  });
  await assert.rejects(s.email(), /mail.example.com is a host this studio serves/);
  await assert.rejects(s.email({ test: 'nobody' }), /--test takes an email address/);
  assert.equal(
    s.fake.calls.some((c) => c.startsWith('resend')),
    false,
  );
});

test('studio email --off takes the two secrets off the site and deploys; links never change, and the full key stays', async () => {
  const s = await studio();
  await s.email();
  s.fake.calls.length = 0;
  const out = await s.email({ off: true, from: undefined, test: undefined, 'resend-key-file': undefined });
  assert.deepEqual(out.secrets, { RESEND_API_KEY: 'removed', MAIL_FROM: 'removed' });
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  assert.equal(s.fake.env.has('MAIL_FROM'), false);
  assert.ok(s.fake.env.has('GATE_SECRET'));
  assert.deepEqual(s.fake.calls.filter((c) => !c.startsWith('pnpm')).slice(0, 3), [
    'removeSecret RESEND_API_KEY',
    'removeSecret MAIL_FROM',
    'deploy',
  ]);
  assert.equal(
    s.fake.calls.some((c) => c.startsWith('resend')),
    false,
  );
  const env = readEnv(s.dir);
  assert.equal(env.RESEND_API_KEY, undefined);
  assert.equal(env.MAIL_FROM, undefined);
  assert.equal(env.RESEND_FULL_KEY, FULL);
  // Run again: nothing to take off, and it still deploys.
  const again = await s.email({ off: true, from: undefined, test: undefined, 'resend-key-file': undefined });
  assert.deepEqual(again.secrets, { RESEND_API_KEY: 'absent', MAIL_FROM: 'absent' });
  await assert.rejects(s.email({ off: true }), /--off takes no --from, --test or --resend-key-file/);
});

/** Runs the command as the CLI does, every byte it writes to stdout and stderr kept. */
async function printed(argv: string[], deps: Parameters<typeof run>[1]): Promise<string> {
  const out: string[] = [];
  const keep = (...parts: unknown[]) => {
    out.push(parts.map(String).join(' '));
  };
  const { log, error } = console;
  const write = { out: process.stdout.write, err: process.stderr.write };
  console.log = keep;
  console.error = keep;
  const writes = ((chunk: unknown) => {
    keep(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stdout.write = writes;
  process.stderr.write = writes;
  try {
    await runCommand(spec, (args) => run(args, deps), argv);
  } finally {
    Object.assign(console, { log, error });
    process.stdout.write = write.out;
    process.stderr.write = write.err;
    process.exitCode = 0;
  }
  return out.join('\n');
}

test('no key is printed, on stdout or stderr, on any path: each stop, a run that finishes, and --off', async () => {
  const s = await studio();
  const argv = ['email', '--studio', 'north', '--from', FROM, '--test', TEST, '--resend-key-file', s.keyFile];
  const stops: (() => void)[] = [
    () => s.resend.fail.add('GET /domains'),
    () => s.resend.fail.add('POST /domains'),
    () => {
      s.records.answer = new Error(`Cloudflare said no to ${FULL}`);
    },
    () => {
      s.records.answer = 'added';
      s.resend.verifyAfter = Number.POSITIVE_INFINITY;
    },
    () => {
      s.resend.verifyAfter = 1;
      s.resend.fail.add('POST /api-keys');
    },
    () => {
      s.resend.refuseMail = true;
    },
    () => {
      s.resend.refuseMail = false;
      s.fake.host.setSecret = async () => {
        throw new Error(`vercel env add failed for ${liveKeys(s.resend).at(-1)?.token}`);
      };
    },
  ];
  const outputs: string[] = [];
  for (const stop of stops) {
    stop();
    outputs.push(await printed(argv, s.deps));
    assert.match(outputs.at(-1) ?? '', /"ok": false/);
  }
  s.fake.host.setSecret = async (name, value) => {
    s.fake.env.set(name, value);
    return 'set';
  };
  outputs.push(await printed(argv, s.deps));
  assert.match(outputs.at(-1) ?? '', /"ok": true/);
  s.resend.fail.add('GET /api-keys');
  outputs.push(await printed(argv, s.deps));
  outputs.push(await printed(['email', '--studio', 'north', '--off'], s.deps));
  const all = outputs.join('\n');
  const keys = [FULL, ...s.resend.keys.map((k) => k.token)];
  assert.ok(keys.length >= 5);
  for (const key of keys) assert.equal(all.includes(key), false, `printed ${key.slice(0, 8)}`);
  assert.match(all, /<key>/, 'the refusals that named a key say <key> in its place');
});

/** Names the Design Hub in the studio folder: what package.json says, and what node_modules holds, or none. */
function hubIn(dir: string, named: string, installed?: string) {
  const file = join(dir, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.dependencies['@milesroxas/design-hub'] = named;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  if (installed === undefined) return;
  const at = join(dir, 'node_modules', '@milesroxas', 'design-hub');
  mkdirSync(at, { recursive: true });
  writeFileSync(
    join(at, 'package.json'),
    JSON.stringify({ name: '@milesroxas/design-hub', version: installed }),
  );
}

test('a studio folder on a Design Hub older than 0.14.0 is refused before anything is written; --off is not', async () => {
  const s = await studio();
  for (const [named, installed] of [
    ['0.13.0', undefined],
    ['^0.13.0', undefined],
    ['0.14.0', '0.13.0'],
    ['file:milesroxas-design-hub-0.13.0.tgz', '0.13.0'],
  ] as const) {
    hubIn(s.dir, named, installed);
    await assert.rejects(
      s.email(),
      (e: Error & { detail?: Record<string, unknown> }) => {
        assert.match(
          e.message,
          /has @milesroxas\/design-hub 0\.13\.0, which has no email sign-in; nothing was changed/,
        );
        assert.match(String(e.detail?.fix), /pnpm add @milesroxas\/design-hub@<version>/);
        assert.match(String(e.detail?.fix), /studio deploy --studio north --package <tgz>/);
        return true;
      },
      named,
    );
  }
  assert.equal(readEnv(s.dir).RESEND_FULL_KEY, undefined);
  assert.deepEqual(s.fake.calls, []);
  // A pack is judged by the version installed from it.
  hubIn(s.dir, 'file:milesroxas-design-hub-0.14.0.tgz', '0.14.0');
  assert.equal((await s.email()).test, 'sent');
  hubIn(s.dir, '0.13.0', '0.13.0');
  const off = await s.email({ off: true, from: undefined, test: undefined, 'resend-key-file': undefined });
  assert.deepEqual(off.secrets, { RESEND_API_KEY: 'removed', MAIL_FROM: 'removed' });
});

test('records a person must add (Vercel DNS, manual) stop the first run at once; the run after they are added waits for Resend', async () => {
  const s = await studio();
  let waits = 0;
  s.deps.wait = async () => {
    waits++;
  };
  s.records.answer = { records: ['TXT resend._domainkey.mail.example.com p=MIGfMA0GCSq'] };
  s.resend.verifyAfter = 3;
  await assert.rejects(s.email(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.match(
      e.message,
      /Add the records listed at the DNS provider, then run this again; nothing was set on the site/,
    );
    assert.deepEqual(e.detail?.records, ['TXT resend._domainkey.mail.example.com p=MIGfMA0GCSq']);
    return true;
  });
  assert.equal(waits, 0);
  assert.equal(
    s.fake.calls.some((c) => c.endsWith('/verify')),
    false,
  );
  assert.equal(s.fake.env.has('RESEND_API_KEY'), false);
  // Run again once they are added: Resend is asked, and the run waits for it.
  const out = await s.email();
  assert.equal(out.dns, 'printed');
  assert.equal(waits, 2);
});

test('a refused test mail names Resend’s status and message, with no key in it', async () => {
  const s = await studio();
  s.resend.refuseMail = true;
  await assert.rejects(s.email(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.match(
      e.message,
      /Resend refused the test mail; nothing was set on the site\. Resend said \(403\): Not authorized to send with <key>/,
    );
    assert.equal(e.detail?.status, 403);
    const all = `${e.message}${JSON.stringify(e.detail)}`;
    for (const k of [FULL, ...s.resend.keys.map((x) => x.token)]) assert.equal(all.includes(k), false);
    return true;
  });
});

test('a sender name with a comma or a period is quoted in MAIL_FROM, and read back without the quotes', async () => {
  const s = await studio();
  const out = await s.email({ from: 'North, Inc. <signin@mail.example.com>' });
  const quoted = '"North, Inc." <signin@mail.example.com>';
  assert.equal(out.from, quoted);
  assert.equal(s.fake.env.get('MAIL_FROM'), quoted);
  assert.equal(readEnv(s.dir).MAIL_FROM, quoted);
  assert.equal(s.resend.sent[0].from, quoted);
  assert.equal(senderName(quoted), 'North, Inc.');
  // Given quoted already, it is the same; a plain name stays unquoted; a backslash is refused.
  assert.equal((await s.email({ from: quoted })).from, quoted);
  assert.equal(
    (await s.email({ from: 'Suits & Sandals <team@mail.example.com>' })).from,
    'Suits & Sandals <team@mail.example.com>',
  );
  await assert.rejects(s.email({ from: 'North\\ <signin@mail.example.com>' }), /takes a name and an address/);
});

test('a key or token typed in place of its file is never echoed back', async () => {
  const s = await studio();
  await assert.rejects(s.email({ 'resend-key-file': FULL }), (e: Error & { detail?: unknown }) => {
    assert.match(e.message, /--resend-key-file could not be read/);
    assert.equal(`${e.message}${JSON.stringify(e.detail)}`.includes(FULL), false);
    return true;
  });
  const token = 'cf_0123456789abcdefghijklmn';
  const f = fakeDeps(tmp('home'));
  const create = flags({
    slug: 'south',
    apex: 'example.org',
    name: 'South',
    owner: 'Ed',
    team: 'south-team',
    dns: 'cloudflare',
    'cloudflare-token-file': token,
    dir: join(tmp('parent'), 'south'),
  });
  await assert.rejects(
    run({ positionals: ['create'], flags: create }, f.deps),
    (e: Error & { detail?: unknown }) => {
      assert.match(e.message, /--cloudflare-token-file could not be read/);
      assert.equal(`${e.message}${JSON.stringify(e.detail)}`.includes(token), false);
      return true;
    },
  );
});
