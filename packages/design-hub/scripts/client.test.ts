import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { clientPrefix, filePath } from '../core/files.ts';
import { REUSE_SECONDS } from '../core/review/service.ts';
import { type KV, keyOf } from '../core/review/store.ts';
import { localStudio } from '../server/local.ts';
import { run as client, spec } from './client.ts';
import type { Args } from './lib/cli.ts';
import { fakeDeps, fakeSite } from './lib/fake-host.ts';
import { readStudio } from './lib/studios.ts';
import { vercelHost } from './lib/vercel-host.ts';
import { run as studio, spec as studioSpec } from './studio.ts';

type Flags = Args<typeof spec>['flags'];
const flags = (given: Partial<Flags>): Flags =>
  Object.fromEntries([
    ...Object.keys(spec.flags).map((k) => [k, undefined]),
    ...Object.entries(given),
  ]) as Flags;
const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));

/** A studio made with `studio create` on the fakes, its DNS on `provider`; the deploy's calls, and the studio host's record, are cleared. */
async function aStudio(provider: 'vercel' | 'cloudflare' | 'manual' = 'vercel') {
  const f = fakeDeps(tmp('home'));
  const dir = join(tmp('parent'), 'north');
  const tokenFile = join(tmp('t'), 'token');
  if (provider === 'cloudflare') writeFileSync(tokenFile, 'cf_0123456789abcdefghijklmn');
  const all = Object.fromEntries(Object.keys(studioSpec.flags).map((k) => [k, undefined]));
  await studio(
    {
      positionals: ['create'],
      flags: {
        ...all,
        region: 'iad1',
        dir,
        slug: 'north',
        apex: 'example.com',
        name: 'North Studio',
        owner: 'Ed Example',
        team: 'north-team',
        dns: provider,
        ...(provider === 'cloudflare' ? { 'cloudflare-token-file': tokenFile } : {}),
      } as Args<typeof studioSpec>['flags'],
    },
    f.deps,
  );
  f.fake.calls.length = 0;
  f.ensured.length = 0;
  const add = (slug: string, given: Partial<Flags> = {}) =>
    client(
      {
        positionals: ['add', slug],
        flags: flags({ studio: 'north', name: 'Acme', person: 'Rae Example', team: 'Acme', ...given }),
      },
      f.deps,
    );
  return { ...f, dir, add, owner: String(readStudio(dir).owner) };
}

const tokenOf = (link: unknown) => String(link).split('/invite/')[1];

/** What `vercel api` answers the host port here: a host not on the project yet, added verified, and Vercel's CNAME for it. */
const api = (_cwd: string, args: string[]) => {
  const path = args[1] ?? '';
  if (path.startsWith('/v6/domains/'))
    return {
      status: 0,
      stdout: '{"recommendedCNAME":[{"rank":1,"value":"abc123.vercel-dns-016.com."}]}',
      stderr: '',
    };
  if (args.includes('POST')) return { status: 0, stdout: '{"verified":true}', stderr: '' };
  return { status: 1, stdout: '', stderr: 'Error: Not Found (404)' };
};

/**
 * The studio's commands on the Vercel adapter, each HTTPS fetch to a host
 * answered by `probe.answer` (no DNS for it yet, until a test swaps it), and
 * the adapter's minute of waiting taking no time.
 */
function overHttps(s: Awaited<ReturnType<typeof aStudio>>) {
  const probe = {
    answer: (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch,
    asked: [] as string[],
  };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    probe.asked.push(String(url));
    return probe.answer(url, init);
  }) as typeof fetch;
  s.deps.host = (dir, config) =>
    vercelHost({
      dir,
      team: config.vercel.team,
      project: config.vercel.project,
      run: api,
      fetcher,
      wait: async () => {},
    });
  return probe;
}

/** Nothing anyone could sign in with: no person of the client, no link of it, and the studio's links as they were. */
async function noLinks(
  s: Awaited<ReturnType<typeof aStudio>>,
  slug: string,
  studioLinks: object,
  what: string,
) {
  assert.deepEqual(await s.kv.hgetall(keyOf({ client: slug }, 'people')), {}, what);
  assert.deepEqual(await s.kv.hgetall(keyOf({ client: slug }, 'links')), {}, what);
  assert.deepEqual(await s.kv.hgetall(keyOf('studio', 'links')), studioLinks, what);
}

test('client add makes no sign-in link for a host another server answers, whatever it answers, and runs again without a claim error', async () => {
  for (const [provider, slug] of [
    ['vercel', 'blog'],
    ['manual', 'shop'],
  ] as const) {
    const s = await aStudio(provider);
    const probe = overHttps(s);
    const studioLinks = await s.kv.hgetall(keyOf('studio', 'links'));
    for (const status of [200, 401, 404]) {
      const what = `${provider} ${status}`;
      probe.answer = (async () =>
        new Response('<h1>Welcome</h1>', { status, headers: { server: 'nginx' } })) as typeof fetch;
      await assert.rejects(
        s.add(slug),
        (e: Error & { detail?: Record<string, unknown> }) => {
          assert.match(e.message, /does not answer from the studio site.*no sign-in link was made/, what);
          assert.doesNotMatch(JSON.stringify(e.detail), /invite/, what);
          if (provider === 'manual')
            assert.equal(e.detail?.record, `CNAME ${slug}.example.com abc123.vercel-dns-016.com`, what);
          return true;
        },
        what,
      );
      await noLinks(s, slug, studioLinks, what);
    }
    assert.ok(
      probe.asked.every((u) => u.startsWith(`https://${slug}.example.com/`)),
      provider,
    );
  }
});

test('client add on manual DNS: the record and no link before it exists; run again once it does, links that open at once and sign in once each', async () => {
  const s = await aStudio('manual');
  const probe = overHttps(s);
  const studioLinks = await s.kv.hgetall(keyOf('studio', 'links'));
  s.dns.served = new Set();
  await assert.rejects(s.add('acme'), (e: Error & { detail?: Record<string, string> }) => {
    assert.match(e.message, /no sign-in link was made/);
    assert.equal(e.detail?.record, 'CNAME acme.example.com abc123.vercel-dns-016.com');
    assert.match(
      String(e.detail?.fix),
      /Add the record at the DNS provider, then run this again with the same flags/,
    );
    return true;
  });
  await noLinks(s, 'acme', studioLinks, 'before the record');
  // Before the record, the host is asked of no resolver but its zone's own nameservers, and never over HTTPS.
  assert.equal(
    s.fake.calls.some((c) => c.startsWith('lookup ')),
    false,
  );
  assert.deepEqual(probe.asked, []);
  // The record is added: the host reaches the studio site, and the same command finishes.
  s.dns.served = 'all';
  const site = fakeSite(s.review);
  probe.answer = site;
  const out = (await s.add('acme')) as Record<string, any>;
  assert.deepEqual(out.dns, { record: 'CNAME acme.example.com abc123.vercel-dns-016.com' });
  assert.deepEqual(Object.keys(out.links), ['client']);
  for (const link of [out.links.client]) {
    assert.match(link, /^https:\/\/acme\.example\.com\/invite\//);
    assert.equal((await site(link)).status, 200, `opens at once: ${link}`);
    assert.equal((await site(link, { method: 'POST' })).status, 303, link);
    assert.equal((await site(link, { method: 'POST' })).status, 404, link);
  }
  // A finished add is not resumed.
  await assert.rejects(s.add('acme'), /Client acme exists/);
});

test('client add on a wildcard: the links open at once on the site that proved the host, and sign in once each', async () => {
  const s = await aStudio('vercel');
  const probe = overHttps(s);
  const site = fakeSite(s.review);
  probe.answer = site;
  const out = (await s.add('acme')) as Record<string, any>;
  for (const link of [out.links.client]) {
    assert.equal((await site(link)).status, 200, `opens at once: ${link}`);
    assert.equal((await site(link, { method: 'POST' })).status, 303, link);
    assert.equal((await site(link, { method: 'POST' })).status, 404, link);
  }
  // The proof asked for nothing that holds a link, and carried no answer out.
  assert.ok(probe.asked.every((u) => !u.includes('/invite/')));
});

test('client add on a wildcard studio: the client person’s link on the client’s own host only, signing in once, and none for Studio', async () => {
  const s = await aStudio('vercel');
  const studioLinks = await s.kv.hgetall(keyOf('studio', 'links'));
  const out = (await s.add('acme')) as Record<string, any>;
  assert.equal(out.host, 'acme.example.com');
  assert.deepEqual(Object.keys(out.links), ['client']);
  assert.match(out.links.client, /^https:\/\/acme\.example\.com\/invite\/[\w-]{43}$/);
  // Studio opens the client from the studio's own host: no Studio link was made here.
  assert.deepEqual(await s.kv.hgetall(keyOf('studio', 'links')), studioLinks);
  assert.match(out.next, /studio\.example\.com/);
  assert.equal(out.notice, undefined);
  // The wildcard serves the host: no record and no domain, only the host's proof before any link.
  assert.deepEqual(s.fake.calls, [
    'served acme.example.com',
    'lookup acme.example.com',
    'reaches acme.example.com',
  ]);
  assert.equal(s.ensured.length, 0);
  const acme = { client: 'acme' };
  const person = await s.review.useLink(acme, tokenOf(out.links.client));
  assert.equal(person?.name, 'Rae Example');
  assert.equal(person?.client, 'acme');
  assert.equal(await s.review.useLink(acme, tokenOf(out.links.client)), null);
  // A second client's link takes nothing from the first's.
  const bravo = (await s.add('bravo', { name: 'Bravo', team: 'Bravo' })) as Record<string, any>;
  assert.equal((await s.review.useLink({ client: 'bravo' }, tokenOf(bravo.links.client)))?.client, 'bravo');
  assert.equal(await s.review.useLink({ client: 'bravo' }, tokenOf(out.links.client)), null);
  assert.equal((await s.review.clientOfHost('acme.example.com'))?.slug, 'acme');
});

test('client add with per-host DNS makes the record and the domain, says the host is public, and takes a codename', async () => {
  const s = await aStudio('cloudflare');
  const out = (await s.add('acme', { host: 'atlas' })) as Record<string, any>;
  assert.equal(out.host, 'atlas.example.com');
  assert.equal(out.dns, 'added');
  assert.match(out.notice, /public in certificate logs.*--host <codename>/);
  assert.deepEqual(s.ensured, ['atlas.example.com']);
  assert.deepEqual(s.fake.calls, [
    'addDomain atlas.example.com',
    'served atlas.example.com',
    'lookup atlas.example.com',
    'reaches atlas.example.com',
  ]);
  assert.match(out.links.client, /^https:\/\/atlas\.example\.com\/invite\//);
  assert.doesNotMatch(JSON.stringify(out), /acme\.example\.com|vercel\.app/);
  assert.match(String(spec.flags.host.description), /certificate logs/);
});

test('client add asks the host for nothing, by any resolver but its zone’s own nameservers, until they serve it; one never served stops with no proof asked, and the run again finishes', async () => {
  for (const [provider, slug] of [
    ['cloudflare', 'acme'],
    ['vercel', 'blog'],
    ['manual', 'shop'],
  ] as const) {
    const s = await aStudio(provider);
    const probe = overHttps(s);
    const host = `${slug}.example.com`;
    const studioLinks = await s.kv.hgetall(keyOf('studio', 'links'));
    // The record was just made (or the wildcard covers the name), but no nameserver serves it yet.
    s.dns.served = new Set();
    await assert.rejects(
      s.add(slug),
      (e: Error & { detail?: Record<string, unknown> }) => {
        assert.match(
          e.message,
          new RegExp(`^${slug}\\.example\\.com is not served by its DNS yet; no sign-in link was made`),
        );
        assert.match(String(e.detail?.fix), /run this again with the same flags/);
        assert.match(String(e.detail?.fix), new RegExp(`client archive ${slug} --studio north`));
        if (provider === 'manual')
          assert.equal(e.detail?.record, `CNAME ${host} abc123.vercel-dns-016.com`, provider);
        return true;
      },
      provider,
    );
    // Only the nameservers were asked: no system lookup, no proof request, nothing to sign in with.
    assert.deepEqual(
      s.fake.calls.filter((c) => /^(served|lookup) /.test(c)),
      [`served ${host}`],
      provider,
    );
    assert.deepEqual(probe.asked, [], provider);
    await noLinks(s, slug, studioLinks, provider);
    // A network that lets the command ask no nameserver is named as that, never as a host not served.
    s.dns.served = 'unreachable';
    await assert.rejects(
      s.add(slug),
      /would not let the command ask the nameservers of example\.com whether .* is served; no sign-in link was made/,
      provider,
    );
    assert.deepEqual(probe.asked, [], provider);
    // Served now: the same command finishes, the nameservers first, then the system, then the proof.
    s.dns.served = 'all';
    s.fake.calls.length = 0;
    const site = fakeSite(s.review);
    probe.answer = (async (url, init) => {
      s.fake.calls.push('proof request');
      return site(url, init);
    }) as typeof fetch;
    const out = (await s.add(slug)) as Record<string, any>;
    assert.match(out.links.client, new RegExp(`^https://${slug}\\.example\\.com/invite/`), provider);
    assert.deepEqual(
      s.fake.calls.filter((c) => /^(served|lookup) |^proof request$/.test(c)),
      [`served ${host}`, `lookup ${host}`, 'proof request'],
      provider,
    );
  }
});

test('client add on a network whose resolver keeps an earlier “no such host” says the host is set up, how long this network may take, and asks it nothing; the run again finishes', async () => {
  const s = await aStudio('cloudflare');
  const probe = overHttps(s);
  const studioLinks = await s.kv.hgetall(keyOf('studio', 'links'));
  s.dns.seen = new Set();
  for (const [negative, within] of [
    [1800, /up to 30 minutes/],
    [null, /some minutes/],
  ] as const) {
    s.dns.negative = negative;
    await assert.rejects(s.add('acme'), (e: Error & { detail?: Record<string, unknown> }) => {
      assert.match(
        e.message,
        /^acme\.example\.com is set up, and its DNS serves it, but this network does not see it yet; no sign-in link was made/,
      );
      assert.equal(e.detail?.wait, negative ?? undefined);
      assert.match(String(e.detail?.fix), within);
      assert.match(String(e.detail?.fix), /run this again with the same flags/);
      return true;
    });
  }
  // The proof was never asked through a resolver that answers "no such host", and nobody can sign in.
  assert.deepEqual(probe.asked, []);
  await noLinks(s, 'acme', studioLinks, 'unseen');
  // The network's resolver lets the miss go: the same command finishes.
  s.dns.seen = 'all';
  probe.answer = fakeSite(s.review);
  const out = (await s.add('acme')) as Record<string, any>;
  assert.match(out.links.client, /^https:\/\/acme\.example\.com\/invite\//);
});

test('client add refuses a reserved slug and a host that is not the client’s to have, before any DNS or domain call', async () => {
  const s = await aStudio('cloudflare');
  for (const slug of ['studio', 'www', 'api', 'site', 'Acme', 'a_b'])
    await assert.rejects(s.add(slug), /cannot be a client/, slug);
  for (const host of [
    'example.com',
    'acme.example.net',
    'studio.example.com',
    'www.example.com',
    'api.example.com',
    'a.studio.example.com',
    'a.www.example.com',
    'a.b.example.com',
    'studio',
    'www',
    'api',
  ])
    await assert.rejects(s.add('acme', { host }), /cannot be a client's host/, host);
  await assert.rejects(s.add('acme', { name: undefined }), /--name is required/);
  await assert.rejects(s.add('acme', { person: undefined }), /--person is required/);
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(s.ensured, []);
  // A slug or a host the studio already has.
  await s.add('acme');
  s.fake.calls.length = 0;
  s.ensured.length = 0;
  await assert.rejects(s.add('acme', { host: 'other' }), /Client acme exists/);
  await assert.rejects(s.add('bravo', { host: 'acme' }), /acme\.example\.com already serves a client/);
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(s.ensured, []);
});

test('client add internal: the studio’s own space on internal.<apex>, named Internal, with no person and no link (internal.md)', async () => {
  const s = await aStudio('vercel');
  // It has no people of its own: a first person is refused before any DNS or domain call.
  await assert.rejects(s.add('internal'), /Internal has no people of its own/);
  assert.deepEqual(s.fake.calls, []);
  const out = (await s.add('internal', { name: undefined, person: undefined, team: undefined })) as Record<
    string,
    any
  >;
  assert.equal(out.host, 'internal.example.com');
  assert.deepEqual(out.client, { slug: 'internal', name: 'Internal' });
  assert.deepEqual(out.links, {});
  assert.match(out.next, /--client internal/);
  // Proven like any client's host, and nobody is in it.
  assert.equal((await s.review.clientOfHost('internal.example.com'))?.slug, 'internal');
  assert.deepEqual(await s.kv.hgetall(keyOf({ client: 'internal' }, 'people')), {});
});

test('client add makes no link until the host proves it is the studio site, and runs again to finish', async () => {
  const s = await aStudio('manual');
  s.fake.up = new Set();
  await assert.rejects(s.add('acme'), (e: Error & { detail?: Record<string, string> }) => {
    assert.match(e.message, /does not answer from the studio site yet; no sign-in link was made/);
    assert.equal(e.detail?.record, 'CNAME acme.example.com abc123.vercel-dns-016.com');
    assert.match(String(e.detail?.fix), /client archive acme --studio north/);
    return true;
  });
  // The client waits for its proof: in the store, so the gate knows the host, with nobody to sign in.
  assert.equal((await s.review.clientOfHost('acme.example.com'))?.slug, 'acme');
  assert.equal((await s.review.clientRecord({ client: 'acme' }, localStudio('cli', 'CLI'))).provenAt, null);
  assert.deepEqual(await s.kv.hgetall(keyOf({ client: 'acme' }, 'links')), {});
  // Run again before the record: the same answer, never a claim error.
  await assert.rejects(s.add('acme'), /no sign-in link was made/);
  // The person adds the record; the same command finishes, and ends the proof.
  s.fake.up = 'all';
  const out = (await s.add('acme')) as Record<string, any>;
  assert.deepEqual(out.dns, { record: 'CNAME acme.example.com abc123.vercel-dns-016.com' });
  assert.match(out.notice, /certificate logs/);
  assert.match(out.next, /opens within a minute/);
  assert.ok((await s.review.clientRecord({ client: 'acme' }, localStudio('cli', 'CLI'))).provenAt);
  assert.deepEqual(await s.kv.hgetall(keyOf({ client: 'acme' }, 'proof')), {});
  // Waiting under another host is not this add: refused, as any client that exists.
  s.fake.up = new Set();
  await assert.rejects(s.add('bravo', { name: 'Bravo' }), /no sign-in link was made/);
  await assert.rejects(s.add('bravo', { name: 'Bravo', host: 'other' }), /Client bravo exists/);
});

test('client add stops with the records Vercel asks for when it cannot verify the host', async () => {
  const s = await aStudio('cloudflare');
  s.fake.verify = [{ type: 'TXT', domain: '_vercel.example.com', value: 'vc-domain-verify=acme' }];
  await assert.rejects(s.add('acme'), (e: Error & { detail?: { records?: string[] } }) => {
    assert.deepEqual(e.detail?.records, ['TXT _vercel.example.com vc-domain-verify=acme']);
    return true;
  });
  assert.equal(s.fake.calls.includes('reaches acme.example.com'), false);
  assert.equal(await s.review.clientOfHost('acme.example.com'), null);
});

test('client archive removes every key and file of the client, so its slug starts clean, then takes the host off the site', async () => {
  const s = await aStudio('cloudflare');
  const first = (await s.add('acme')) as Record<string, any>;
  await s.add('bravo', { name: 'Bravo' });
  const put = (client: string, file: string) =>
    s.files.put(
      filePath({ client, project: 'rebrand' }, 'a'.repeat(16), [file]),
      new Uint8Array([1]),
      'text/plain',
    );
  await put('acme', 'index.html');
  await put('acme', 'app.js');
  await put('bravo', 'index.html');
  s.fake.calls.length = 0;
  const out = await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.deepEqual(out, {
    client: 'acme',
    host: 'acme.example.com',
    domain: 'removed',
    files: 2,
    dns: { removed: ['CNAME acme.example.com abc123.vercel-dns-016.com'], left: [] },
  });
  assert.deepEqual(s.fake.calls, ['removeDomain acme.example.com']);
  assert.deepEqual(s.released, ['acme.example.com']);
  assert.deepEqual(await s.files.list(clientPrefix('acme')), []);
  assert.equal((await s.files.list(clientPrefix('bravo'))).length, 1);
  assert.equal(await s.review.clientOfHost('acme.example.com'), null);
  assert.equal((await s.review.clientOfHost('bravo.example.com'))?.slug, 'bravo');
  // Run again: nothing left to find, no error.
  const again = await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.equal(again.domain, 'unknown');
  // Added again, once every site's cached answer for the host has run out, the slug and host are new:
  // the old link signs nobody in.
  s.clock.at += REUSE_SECONDS * 1000;
  const next = (await s.add('acme')) as Record<string, any>;
  assert.equal(await s.review.useLink({ client: 'acme' }, tokenOf(first.links.client)), null);
  assert.equal((await s.review.useLink({ client: 'acme' }, tokenOf(next.links.client)))?.name, 'Rae Example');
});

test('client archive and client access refuse the single site’s client before anything is asked of the store or the host', async () => {
  const s = await aStudio('cloudflare');
  await s.add('acme');
  const rec = recording(s.kv);
  s.deps.store = () => rec.kv;
  s.fake.calls.length = 0;
  for (const action of ['archive', 'access'])
    await assert.rejects(
      client({ positionals: [action, 'site'], flags: flags({ studio: 'north', access: '6m' }) }, s.deps),
      (e: Error & { detail?: { problems?: string[] } }) => {
        assert.match(e.message, /site cannot be a client/);
        assert.deepEqual(e.detail?.problems, ['slug: kebab-case, and not studio, www, api or site']);
        return true;
      },
      action,
    );
  assert.deepEqual(rec.writes, []);
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(s.released, []);
});

test('client archive whose domain Vercel will not remove fails, with nothing of the client left to read, and runs again', async () => {
  const s = await aStudio('manual');
  const first = (await s.add('acme')) as Record<string, any>;
  await s.files.put(
    filePath({ client: 'acme', project: 'rebrand' }, 'a'.repeat(16), ['index.html']),
    new Uint8Array([1]),
    'text/plain',
  );
  const archive = () =>
    client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  const remove = s.fake.host.removeDomain;
  s.fake.host.removeDomain = async () => {
    throw new Error('vercel api failed.');
  };
  await assert.rejects(archive(), (e: Error & { detail?: Record<string, string> }) => {
    assert.match(e.message, /archived and acme\.example\.com serves nothing, but .* still a domain/);
    assert.equal(e.detail?.host, 'acme.example.com');
    assert.match(
      String(e.detail?.fix),
      /client archive acme --studio north finishes it.*Domains settings on Vercel/,
    );
    return true;
  });
  // Nothing of the client is left: no host, no person, no link, no file.
  assert.equal(await s.review.clientOfHost('acme.example.com'), null);
  assert.equal(await s.review.useLink({ client: 'acme' }, tokenOf(first.links.client)), null);
  assert.deepEqual(await s.files.list(clientPrefix('acme')), []);
  // The slug is not free while the archive is unfinished.
  s.clock.at += REUSE_SECONDS * 1000;
  await assert.rejects(s.add('acme'), /Client acme exists/);
  // Run again: the archived record still names the host, so the domain comes off and the slug is freed.
  s.fake.host.removeDomain = remove;
  const again = await archive();
  assert.equal(again.domain, 'removed');
  assert.deepEqual(again.dns, {
    record: 'CNAME acme.example.com abc123.vercel-dns-016.com',
    fix: 'Remove this record at the DNS provider: CNAME acme.example.com abc123.vercel-dns-016.com',
  });
  assert.equal((await archive()).domain, 'unknown');
  s.clock.at += REUSE_SECONDS * 1000;
  assert.equal(((await s.add('acme')) as Record<string, any>).host, 'acme.example.com');
});

test('client add refuses a slug or host archived inside the hold, saying how long to wait, before any DNS or domain call', async () => {
  const s = await aStudio('cloudflare');
  await s.add('acme');
  await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  s.fake.calls.length = 0;
  s.ensured.length = 0;
  for (const [slug, host] of [
    ['acme', undefined],
    ['acme', 'atlas'],
    ['bravo', 'acme'],
  ] as const)
    await assert.rejects(
      s.add(slug, { host }),
      (e: Error & { detail?: Record<string, unknown> }) => {
        assert.match(e.message, /archived moments ago and cannot be added yet/);
        assert.equal(typeof e.detail?.wait, 'number');
        assert.ok(Number(e.detail?.wait) > 60 && Number(e.detail?.wait) <= REUSE_SECONDS);
        assert.match(String(e.detail?.fix), new RegExp(`Run this again in ${e.detail?.wait} seconds`));
        return true;
      },
      `${slug} ${host}`,
    );
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(s.ensured, []);
  // Another slug on another host is not held.
  assert.equal(((await s.add('bravo', { name: 'Bravo' })) as Record<string, any>).host, 'bravo.example.com');
  s.clock.at += REUSE_SECONDS * 1000;
  assert.equal(((await s.add('acme')) as Record<string, any>).host, 'acme.example.com');
});

test('a host claim an add left with no host entry is freed by client archive of that slug, never one a live client has', async () => {
  const s = await aStudio('cloudflare');
  const claims = keyOf('studio', 'claims');
  const stranded = (slug: string, host: string) =>
    Promise.all([
      s.kv.hincrby(claims, `client:${slug}`, 1),
      s.kv.hincrby(claims, `host:${host}`, 1),
      s.kv.hset(
        keyOf('studio', 'clients'),
        slug,
        JSON.stringify({
          slug,
          host,
          name: slug,
          access: null,
          createdAt: 'x',
          archivedAt: null,
          provenAt: null,
        }),
      ),
    ]);
  // An add of acme that stopped after its claims and its record, before its host entry.
  await stranded('acme', 'acme.example.com');
  await assert.rejects(s.add('bravo', { host: 'acme' }), /That host already serves a client/);
  await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.equal(await s.kv.hget(claims, 'host:acme.example.com'), null);
  assert.equal(await s.kv.hget(claims, 'client:acme'), null);
  s.clock.at += REUSE_SECONDS * 1000;
  assert.equal(
    ((await s.add('bravo', { host: 'acme', name: 'Bravo' })) as Record<string, any>).host,
    'acme.example.com',
  );
  // A stray record naming bravo's host: its archive leaves bravo's host, claim, DNS record and domain alone.
  await s.kv.hset(
    keyOf('studio', 'clients'),
    'carol',
    JSON.stringify({
      slug: 'carol',
      host: 'acme.example.com',
      name: 'Carol',
      access: null,
      createdAt: 'x',
      archivedAt: null,
      provenAt: null,
    }),
  );
  s.fake.calls.length = 0;
  s.released.length = 0;
  const out = await client({ positionals: ['archive', 'carol'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.equal(out.domain, 'kept');
  assert.equal(out.dns, undefined);
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(s.released, []);
  assert.equal(await s.kv.hget(claims, 'host:acme.example.com'), '1');
  assert.equal((await s.review.clientOfHost('acme.example.com'))?.slug, 'bravo');
});

test('client add run again on a waiting client refuses another --name, and finishes with the same one', async () => {
  const s = await aStudio('manual');
  s.fake.up = new Set();
  await assert.rejects(s.add('acme'), /no sign-in link was made/);
  s.fake.up = 'all';
  await assert.rejects(
    s.add('acme', { name: 'Acme Two' }),
    (e: Error & { detail?: Record<string, string> }) => {
      assert.match(e.message, /Client acme is waiting for its host under another --name/);
      assert.equal(e.detail?.name, 'Acme');
      assert.match(String(e.detail?.fix), /--name "Acme"/);
      return true;
    },
  );
  assert.equal((await s.review.clientRecord({ client: 'acme' }, localStudio('cli', 'CLI'))).provenAt, null);
  const out = (await s.add('acme')) as Record<string, any>;
  assert.deepEqual(out.client, { slug: 'acme', name: 'Acme' });
});

test('client add finishes a waiting client by its slug and first person: its name and codename are kept', async () => {
  const s = await aStudio('manual');
  s.fake.up = new Set();
  await assert.rejects(s.add('acme', { name: 'Acme Co', host: 'atlas' }), /no sign-in link was made/);
  s.fake.up = 'all';
  const out = (await s.add('acme', { name: undefined, host: undefined, team: undefined })) as Record<
    string,
    any
  >;
  assert.deepEqual([out.client.name, out.host], ['Acme Co', 'atlas.example.com']);
  const [first] = await s.review.listPeople({ client: 'acme' }, localStudio('cli', 'CLI'));
  assert.equal(first.team, 'Acme Co');
});

test('client add run again on an add that stopped before its host entry says to archive it, and the add after the archive finishes', async () => {
  const s = await aStudio('cloudflare');
  // The add stopped inside addClient: its claims and its record are in, its host entry is not.
  await s.kv.hincrby(keyOf('studio', 'claims'), 'client:acme', 1);
  await s.kv.hincrby(keyOf('studio', 'claims'), 'host:acme.example.com', 1);
  await s.kv.hset(
    keyOf('studio', 'clients'),
    'acme',
    JSON.stringify({
      slug: 'acme',
      host: 'acme.example.com',
      name: 'Acme',
      access: null,
      createdAt: 'x',
      archivedAt: null,
      provenAt: null,
    }),
  );
  for (let i = 0; i < 2; i++)
    await assert.rejects(s.add('acme'), (e: Error & { detail?: Record<string, unknown> }) => {
      assert.match(e.message, /left part way through being added, before its host was set up/);
      assert.match(
        String(e.detail?.fix),
        /^design-hub client archive acme --studio north, then add it again/,
      );
      assert.doesNotMatch(String(e.detail?.fix), /run this again/i);
      return true;
    });
  // Refused before any DNS or domain call.
  assert.deepEqual(s.ensured, []);
  assert.deepEqual(s.fake.calls, []);
  await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  s.clock.at += REUSE_SECONDS * 1000;
  const out = (await s.add('acme')) as Record<string, any>;
  assert.match(out.links.client, /^https:\/\/acme\.example\.com\/invite\//);
});

test('client add run again clears the client’s files only if it is still not added once its host is set up', async () => {
  const s = await aStudio('cloudflare');
  s.fake.up = new Set();
  await assert.rejects(s.add('acme'), /no sign-in link was made/);
  s.fake.up = 'all';
  const live = filePath({ client: 'acme', project: 'rebrand' }, 'a'.repeat(16), ['index.html']);
  const dns = s.deps.dns;
  let raced = false;
  s.deps.dns = (studio, host) => {
    const d = dns(studio, host);
    return {
      ...d,
      async ensure(name) {
        // While this run sets the host up, another run finishes the client and a share goes live.
        if (!raced) {
          raced = true;
          await s.add('acme');
          await s.files.put(live, new TextEncoder().encode('live'), 'text/html');
        }
        return d.ensure(name);
      },
    };
  };
  await s.add('acme');
  assert.ok(raced);
  assert.deepEqual(await s.files.list(clientPrefix('acme')), [live]);
});

test('client archive on a wildcard studio leaves the wildcard alone', async () => {
  const s = await aStudio('vercel');
  await s.add('acme');
  s.fake.calls.length = 0;
  const out = await client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.equal(out.domain, 'wildcard');
  assert.equal(out.dns, undefined);
  assert.deepEqual(s.fake.calls, []);
});

test('client access sets the client’s default; a person’s own, then the client’s, then the studio’s, then 3m', async () => {
  const s = await aStudio('vercel');
  await s.add('acme');
  const access = (slug: string | undefined, value?: string) =>
    client(
      { positionals: ['access', ...(slug ? [slug] : [])], flags: flags({ studio: 'north', access: value }) },
      s.deps,
    );
  assert.deepEqual(await access('acme'), { client: 'acme', access: 'studio', default: '3m' });
  assert.deepEqual(await access(undefined), { access: '3m', default: '3m' });
  assert.deepEqual(await access(undefined, '6m'), { access: '6m', default: '6m' });
  assert.deepEqual(await access('acme'), { client: 'acme', access: 'studio', default: '6m' });
  assert.deepEqual(await access('acme', 'open'), { client: 'acme', access: 'open', default: 'open' });
  const p = await s.review.addPerson({ client: 'acme' }, localStudio('cli', 'CLI'), {
    name: 'Q',
    team: 'Acme',
  });
  assert.equal(p.person.accessEndsAt, null);
  assert.deepEqual(await access('acme', 'studio'), { client: 'acme', access: 'studio', default: '6m' });
  await assert.rejects(access(undefined, 'studio'), /needs a client/);
  await assert.rejects(access('nobody', '6m'), /No such client/);
});

test('client acts only on the studio it is named, or the folder it runs in', async () => {
  const s = await aStudio('vercel');
  const bare = (positionals: string[], given: Partial<Flags>) =>
    client({ positionals, flags: flags(given) }, s.deps);
  await assert.rejects(bare(['add', 'acme'], { name: 'Acme', person: 'Rae' }), /Name the studio/);
  await assert.rejects(
    bare(['add', 'acme'], { studio: 'south', name: 'Acme', person: 'Rae' }),
    /No studio south/,
  );
  const inFolder = await client({ positionals: ['access'], flags: flags({}) }, { ...s.deps, cwd: s.dir });
  assert.equal(inFolder.access, '3m');
  await assert.rejects(bare(['nope'], { studio: 'north' }), /Unknown action nope/);
});

/** A store that passes every call through and records each write, so a test can say a command wrote nothing. */
function recording(kv: KV): { kv: KV; writes: string[] } {
  const writes: string[] = [];
  const log =
    <A extends unknown[], R>(op: string, f: (key: string, ...a: A) => Promise<R>) =>
    (key: string, ...a: A) => {
      writes.push(`${op} ${key}`);
      return f(key, ...a);
    };
  return {
    writes,
    kv: {
      ...kv,
      hset: log('hset', kv.hset),
      hdel: log('hdel', kv.hdel),
      hsetnx: log('hsetnx', kv.hsetnx),
      hincrby: log('hincrby', kv.hincrby),
      sadd: log('sadd', kv.sadd),
      del: log('del', kv.del),
      delPrefix: log('delPrefix', kv.delPrefix),
    },
  };
}

test('a second studio on one database is refused before it writes to it, and its commands never reach the first one’s clients', async () => {
  const north = await aStudio('vercel');
  // South's team has the same database connected: south's commands read and write north's store.
  const south = fakeDeps(tmp('home-south'));
  const shared = recording(north.kv);
  south.deps.store = () => shared.kv;
  const dir = join(tmp('parent'), 'south');
  const all = Object.fromEntries(Object.keys(studioSpec.flags).map((k) => [k, undefined]));
  const create = () =>
    studio(
      {
        positionals: ['create'],
        flags: {
          ...all,
          region: 'iad1',
          dir,
          slug: 'south',
          apex: 'south.example',
          name: 'South Studio',
          owner: 'Sam Example',
          team: 'north-team',
          dns: 'vercel',
          database: 'shared',
        } as Args<typeof studioSpec>['flags'],
      },
      south.deps,
    );
  const notSouths = (e: Error & { detail?: Record<string, unknown> }) => {
    assert.match(e.message, /another studio's; nothing was (written to it|changed)/);
    assert.equal(e.detail?.code, 'database_not_this_studios');
    assert.match(String(e.detail?.fix), /A database serves one studio only/);
    return true;
  };
  await assert.rejects(create(), notSouths);
  assert.equal(readStudio(dir).owner, null);
  assert.equal(south.fake.calls.includes('deploy'), false);
  // North adds its client; each of south's commands then stops before it asks anything of anyone.
  await north.add('acme');
  south.fake.calls.length = 0;
  const bySouth = (positionals: string[], given: Partial<Flags> = {}) =>
    client({ positionals, flags: flags({ studio: 'south', ...given }) }, south.deps);
  await assert.rejects(bySouth(['add', 'bravo'], { name: 'Bravo', person: 'Bo', team: 'Bravo' }), notSouths);
  await assert.rejects(bySouth(['archive', 'acme']), notSouths);
  await assert.rejects(bySouth(['access', 'acme'], { access: 'open' }), notSouths);
  await assert.rejects(bySouth(['access'], { access: 'open' }), notSouths);
  assert.deepEqual(shared.writes, []);
  assert.deepEqual(south.fake.calls, []);
  // North's client, its host, its person and its access are as north left them, and no Studio person is south's.
  assert.equal((await north.review.clientOfHost('acme.example.com'))?.slug, 'acme');
  assert.equal(Object.keys(await north.kv.hgetall(keyOf({ client: 'acme' }, 'people'))).length, 1);
  assert.equal((await north.review.clientRecord({ client: 'acme' }, localStudio('cli', 'CLI'))).access, null);
  assert.deepEqual(Object.keys(await north.kv.hgetall(keyOf('studio', 'people'))), [north.owner]);
  assert.equal(await north.kv.hget(keyOf('studio', 'settings'), 'access'), null);
});

test('a client command on a database marked as no studio’s, or from a studio with no id, is refused and changes nothing', async () => {
  const s = await aStudio('vercel');
  await s.add('acme');
  s.fake.calls.length = 0;
  const mark = await s.kv.hget(keyOf('studio', 'mark'), 'id');
  await s.kv.del(keyOf('studio', 'mark'));
  const archive = () =>
    client({ positionals: ['archive', 'acme'], flags: flags({ studio: 'north' }) }, s.deps);
  await assert.rejects(archive(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.equal(e.detail?.code, 'database_not_marked');
    assert.match(String(e.detail?.fix), /studio create again/);
    return true;
  });
  await s.kv.hset(keyOf('studio', 'mark'), 'id', String(mark));
  const config = readStudio(s.dir);
  delete config.id;
  writeFileSync(join(s.dir, 'studio.json'), JSON.stringify(config));
  await assert.rejects(archive(), (e: Error & { detail?: Record<string, unknown> }) => {
    assert.equal(e.detail?.code, 'studio_without_id');
    return true;
  });
  assert.deepEqual(s.fake.calls, []);
  assert.equal((await s.review.clientOfHost('acme.example.com'))?.slug, 'acme');
});

test('client list names every client with its host, its state and how many projects it has; flags only', async () => {
  const s = await aStudio('cloudflare');
  const list = () => client({ positionals: ['list'], flags: flags({ studio: 'north' }) }, s.deps);
  assert.deepEqual(await list(), { clients: [] });
  await s.add('acme');
  await s.add('bravo', { name: 'Bravo', team: 'Bravo', host: 'atlas' });
  const cli = localStudio('cli', 'CLI');
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'rebrand', name: 'Rebrand' });
  await s.review.addProject({ client: 'acme' }, cli, { slug: 'launch', name: 'Launch' });
  // One whose host never answered: it waits to be added.
  s.dns.served = new Set();
  await assert.rejects(s.add('carol', { name: 'Carol', team: 'Carol' }), /not served by its DNS yet/);
  // One whose archive stopped after its keys went: archived, not finished.
  await s.review.archiveClient({ client: 'bravo' }, cli);
  assert.deepEqual(await list(), {
    clients: [
      { slug: 'acme', name: 'Acme', host: 'acme.example.com', state: 'added', projects: 2 },
      { slug: 'bravo', name: 'Bravo', host: 'atlas.example.com', state: 'archived', projects: 0 },
      { slug: 'carol', name: 'Carol', host: 'carol.example.com', state: 'waiting', projects: 0 },
    ],
  });
  assert.match(String(spec.output), /list: \{ ok, clients/);
});

test('client add names the studio host to open the client from only once it answers; before that, studio deploy first', async () => {
  const s = await aStudio('vercel');
  const ready = (await s.add('acme')) as Record<string, string>;
  assert.match(ready.next, /You open the client from studio\.example\.com\.$/);
  // A studio made before it had a host of its own, not deployed since.
  await s.kv.hdel(keyOf('studio', 'settings'), 'hostProvenAt');
  const older = (await s.add('bravo', { name: 'Bravo', team: 'Bravo' })) as Record<string, string>;
  assert.match(
    older.next,
    /studio\.example\.com, which is not set up yet: run design-hub studio deploy --studio north first\.$/,
  );
});
