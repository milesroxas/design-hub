import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, cloudflareDns, type DnsRecord, manualDns, wildcardDns } from './dns.ts';

const TARGET = 'abc123.vercel-dns-016.com';
const ZONE = 'a'.repeat(32);
const HOST = 'acme.example.com';
const TOKEN = 'cf-token-0123456789abcdef';

type Rec = {
  id?: string;
  type: string;
  name: string;
  content: string;
  priority?: number;
  proxied?: boolean;
  comment?: string;
};

/** Cloudflare's DNS API from memory: one zone, its records, and every request kept. */
function cloudflare(
  initial: Rec[] = [],
  { failPost = false, zones = [{ id: ZONE, status: 'active' }] } = {},
) {
  const records = [...initial];
  const seen: { method: string; url: string; auth: string; body?: string }[] = [];
  const reply = (result: unknown, success = true) =>
    new Response(
      JSON.stringify({ success, result, errors: success ? [] : [{ code: 81053, message: 'exists' }] }),
    );
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    seen.push({
      method,
      url: url.pathname + url.search,
      auth: String((init.headers as Record<string, string>).authorization),
      body: init.body as string | undefined,
    });
    if (url.pathname === '/client/v4/zones') return reply(zones);
    if (method === 'GET') return reply(records.filter((r) => r.name === url.searchParams.get('name.exact')));
    if (method === 'DELETE') {
      const id = url.pathname.split('/').pop();
      const i = records.findIndex((r) => r.id === id);
      if (i >= 0) records.splice(i, 1);
      return reply({ id }, i >= 0);
    }
    if (failPost) return reply(null, false);
    records.push(JSON.parse(String(init.body)) as Rec);
    return reply({});
  }) as unknown as typeof fetch;
  return { records, seen, fetcher };
}

const dns = (cf: ReturnType<typeof cloudflare>, zone: string | null = ZONE) =>
  cloudflareDns({
    token: TOKEN,
    apex: 'example.com',
    zone,
    studio: 'north',
    target: async () => `${TARGET}.`,
    fetcher: cf.fetcher,
  });

test('wildcard needs no record and makes no call; manual names the record for a person to add, and to remove', async () => {
  assert.equal(await wildcardDns().ensure(HOST), 'exists');
  assert.deepEqual(await wildcardDns().release(HOST), { removed: [], left: [] });
  assert.equal(wildcardDns().mode, 'wildcard');
  const manual = manualDns(async (h) => `${h}.target.test`);
  assert.equal(manual.mode, 'manual');
  assert.deepEqual(await manual.ensure(HOST), { record: `CNAME ${HOST} ${HOST}.target.test` });
  assert.deepEqual(await manual.release(HOST), { record: `CNAME ${HOST} ${HOST}.target.test` });
});

test('Cloudflare: a host with no record gets one DNS-only CNAME to Vercel, looked up first', async () => {
  const cf = cloudflare();
  assert.equal(await dns(cf).ensure(HOST), 'added');
  assert.deepEqual(cf.records, [
    {
      type: 'CNAME',
      name: HOST,
      content: TARGET,
      proxied: false,
      ttl: 60,
      comment: 'design-hub studio north',
    },
  ]);
  assert.deepEqual(
    cf.seen.map((s) => `${s.method} ${s.url}`),
    [
      `GET /client/v4/zones/${ZONE}/dns_records?name.exact=${HOST}`,
      `POST /client/v4/zones/${ZONE}/dns_records`,
    ],
  );
  // The token goes in the header and nowhere else.
  for (const s of cf.seen) {
    assert.equal(s.auth, `Bearer ${TOKEN}`);
    assert.equal(s.url.includes(TOKEN) || (s.body ?? '').includes(TOKEN), false);
  }
  // Run again, the record is there: nothing is written.
  assert.equal(await dns(cf).ensure(HOST), 'exists');
  assert.equal(cf.records.length, 1);
});

test('Cloudflare: the zone is found from the apex when studio.json has none, and must be one active zone', async () => {
  const cf = cloudflare();
  assert.equal(await dns(cf, null).ensure(HOST), 'added');
  assert.equal(cf.seen[0].url, '/client/v4/zones?name=example.com');
  for (const zones of [
    [],
    [{ id: ZONE, status: 'pending' }],
    [
      { id: ZONE, status: 'active' },
      { id: 'b'.repeat(32), status: 'active' },
    ],
  ])
    await assert.rejects(dns(cloudflare([], { zones }), null).ensure(HOST), /no one active zone/);
});

test('Cloudflare: a record someone else made is refused with what is there, never overwritten', async () => {
  const theirs: Rec[][] = [
    [{ type: 'A', name: HOST, content: '192.0.2.1' }],
    [{ type: 'CNAME', name: HOST, content: 'elsewhere.example.net' }],
    [{ type: 'CNAME', name: HOST, content: TARGET, proxied: true }],
    [
      { type: 'CNAME', name: HOST, content: TARGET },
      { type: 'TXT', name: HOST, content: 'x' },
    ],
  ];
  for (const records of theirs) {
    const cf = cloudflare(records);
    await assert.rejects(dns(cf).ensure(HOST), /records this studio did not make/);
    assert.equal(
      cf.seen.some((s) => s.method !== 'GET'),
      false,
      JSON.stringify(records),
    );
  }
  // Vercel's generic name, any case, with a trailing dot, is the record it needs.
  assert.equal(classify([{ type: 'CNAME', name: HOST, content: 'CNAME.vercel-dns.com.' }], TARGET), 'exists');
});

test('Cloudflare: a failed add looks again, so a record that landed anyway counts; else it fails', async () => {
  const raced = cloudflare([], { failPost: true });
  const lookups = { n: 0 };
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    if ((init.method ?? 'GET') === 'GET' && input.includes('dns_records') && ++lookups.n === 2)
      raced.records.push({ type: 'CNAME', name: HOST, content: TARGET, proxied: false });
    return raced.fetcher(input, init);
  }) as unknown as typeof fetch;
  const ensured = await cloudflareDns({
    token: TOKEN,
    apex: 'example.com',
    zone: ZONE,
    studio: 'north',
    target: async () => TARGET,
    fetcher,
  }).ensure(HOST);
  assert.equal(ensured, 'exists');
  await assert.rejects(
    dns(cloudflare([], { failPost: true })).ensure(HOST),
    /would not add the host’s record/,
  );
});

test('Cloudflare: archive removes the record the adapter made, and names every other record at the host, untouched', async () => {
  const id = (c: string) => c.repeat(32);
  const ours = {
    type: 'CNAME',
    name: HOST,
    content: TARGET,
    proxied: false,
    comment: 'design-hub studio north',
  };
  const others: Rec[] = [
    { id: id('b'), type: 'TXT', name: HOST, content: 'keep-me' },
    {
      id: id('c'),
      type: 'CNAME',
      name: HOST,
      content: 'elsewhere.example.net',
      comment: 'design-hub studio north',
    },
    { id: id('d'), type: 'CNAME', name: HOST, content: TARGET, comment: 'design-hub studio south' },
    { id: id('e'), type: 'CNAME', name: HOST, content: TARGET },
    { id: id('f'), type: 'A', name: HOST, content: '192.0.2.1', comment: 'design-hub studio north' },
  ];
  const cf = cloudflare([
    { ...ours, id: id('a') },
    ...others,
    { ...ours, id: id('9'), name: 'other.example.com' },
  ]);
  assert.deepEqual(await dns(cf).release(HOST), {
    removed: [`CNAME ${HOST} ${TARGET}`],
    left: [
      `TXT ${HOST} keep-me`,
      `CNAME ${HOST} elsewhere.example.net`,
      `CNAME ${HOST} ${TARGET}`,
      `CNAME ${HOST} ${TARGET}`,
      `A ${HOST} 192.0.2.1`,
    ],
  });
  assert.deepEqual(
    cf.seen.filter((x) => x.method === 'DELETE').map((x) => x.url),
    [`/client/v4/zones/${ZONE}/dns_records/${id('a')}`],
  );
  assert.deepEqual(
    cf.records.map((r) => r.id),
    [...others.map((r) => r.id), id('9')],
  );
  // Run again: nothing of the adapter's is left, nothing is deleted.
  const before = cf.seen.length;
  assert.deepEqual(await dns(cf).release(HOST), {
    removed: [],
    left: others.map((r) => `${r.type} ${r.name} ${r.content}`),
  });
  assert.equal(
    cf.seen.slice(before).some((x) => x.method === 'DELETE'),
    false,
  );
  // A Cloudflare that will not delete stops the archive, to run again.
  const stuck = cloudflare([{ ...ours, id: id('a') }]);
  const refusing = (async (input: string, init: RequestInit = {}) =>
    init.method === 'DELETE'
      ? new Response(
          JSON.stringify({ success: false, result: null, errors: [{ code: 10000, message: 'no' }] }),
        )
      : stuck.fetcher(input, init)) as unknown as typeof fetch;
  await assert.rejects(
    cloudflareDns({
      token: TOKEN,
      apex: 'example.com',
      zone: ZONE,
      studio: 'north',
      target: async () => TARGET,
      fetcher: refusing,
    }).release(HOST),
    /would not remove the host’s record/,
  );
});

test('Cloudflare: the record ensure makes is the one release removes', async () => {
  const cf = cloudflare();
  const ids = (async (input: string, init: RequestInit = {}) => {
    const res = await cf.fetcher(input, init);
    if (init.method === 'POST') cf.records[cf.records.length - 1].id = 'a'.repeat(32);
    return res;
  }) as unknown as typeof fetch;
  const north = cloudflareDns({
    token: TOKEN,
    apex: 'example.com',
    zone: ZONE,
    studio: 'north',
    target: async () => `${TARGET}.`,
    fetcher: ids,
  });
  assert.equal(await north.ensure(HOST), 'added');
  assert.deepEqual(await north.release(HOST), { removed: [`CNAME ${HOST} ${TARGET}`], left: [] });
  assert.deepEqual(cf.records, []);
});

/** The four records Resend asks of a new domain (email-findings.md, a), named in full. */
const MAIL: DnsRecord[] = [
  { type: 'TXT', name: 'resend._domainkey.mail.example.com', value: 'p=MIGfMA0GCSqGSIb3DQEB' },
  { type: 'MX', name: 'send.mail.example.com', value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10 },
  { type: 'TXT', name: 'send.mail.example.com', value: 'v=spf1 include:amazonses.com ~all' },
  { type: 'CNAME', name: 'rsend.mail.example.com', value: 'send.forge.rmta.net' },
];

test('mail records: Vercel DNS and manual print each record for a person to add, and call nothing', async () => {
  const lines = [
    'TXT resend._domainkey.mail.example.com p=MIGfMA0GCSqGSIb3DQEB',
    'MX send.mail.example.com 10 feedback-smtp.us-east-1.amazonses.com',
    'TXT send.mail.example.com v=spf1 include:amazonses.com ~all',
    'CNAME rsend.mail.example.com send.forge.rmta.net',
  ];
  assert.deepEqual(await wildcardDns().records(MAIL), { records: lines });
  const asked: string[] = [];
  const manual = manualDns(async (h) => {
    asked.push(h);
    return 'x';
  });
  assert.deepEqual(await manual.records(MAIL), { records: lines });
  assert.deepEqual(asked, []);
});

test('mail records: Cloudflare adds the four as findings (b) did, every name looked up first, and a second run writes nothing', async () => {
  const cf = cloudflare();
  assert.equal(await dns(cf).records(MAIL), 'added');
  const posts = cf.seen.filter((s) => s.method === 'POST');
  assert.equal(cf.seen.indexOf(posts[0]), 3, 'three names looked up before the first write');
  assert.deepEqual(cf.records, [
    {
      type: 'TXT',
      name: 'resend._domainkey.mail.example.com',
      content: '"p=MIGfMA0GCSqGSIb3DQEB"',
      ttl: 1,
      comment: 'design-hub studio north',
    },
    {
      type: 'MX',
      name: 'send.mail.example.com',
      content: 'feedback-smtp.us-east-1.amazonses.com',
      ttl: 1,
      priority: 10,
      comment: 'design-hub studio north',
    },
    {
      type: 'TXT',
      name: 'send.mail.example.com',
      content: '"v=spf1 include:amazonses.com ~all"',
      ttl: 1,
      comment: 'design-hub studio north',
    },
    {
      type: 'CNAME',
      name: 'rsend.mail.example.com',
      content: 'send.forge.rmta.net',
      ttl: 1,
      proxied: false,
      comment: 'design-hub studio north',
    },
  ]);
  for (const s of cf.seen) assert.equal(s.auth, `Bearer ${TOKEN}`);
  const before = cf.seen.length;
  assert.equal(await dns(cf).records(MAIL), 'exists');
  assert.equal(
    cf.seen.slice(before).some((s) => s.method !== 'GET'),
    false,
  );
});

test('mail records: Cloudflare adds only what is missing, beside records of other types, as Cloudflare or a person wrote them', async () => {
  const cf = cloudflare([
    // A person added the DKIM record by hand, without quotes, and the domain has an A record of its own at send.
    { type: 'TXT', name: 'resend._domainkey.mail.example.com', content: 'p=MIGfMA0GCSqGSIb3DQEB' },
    { type: 'A', name: 'send.mail.example.com', content: '192.0.2.1' },
    { type: 'CNAME', name: 'rsend.mail.example.com', content: 'SEND.forge.rmta.net.' },
  ]);
  assert.equal(await dns(cf).records(MAIL), 'added');
  assert.deepEqual(
    cf.records.slice(3).map((r) => `${r.type} ${r.name}`),
    ['MX send.mail.example.com', 'TXT send.mail.example.com'],
  );
});

test('mail records: Cloudflare never overwrites a record that differs, even one this studio made, and writes nothing at all', async () => {
  const clashes: Rec[][] = [
    // An older DKIM key at the name.
    [
      {
        type: 'TXT',
        name: 'resend._domainkey.mail.example.com',
        content: '"p=OLD"',
        comment: 'design-hub studio north',
      },
    ],
    // Another SPF record where Resend's goes.
    [{ type: 'TXT', name: 'send.mail.example.com', content: '"v=spf1 include:_spf.google.com ~all"' }],
    // Another mail server, or another priority.
    [
      {
        type: 'MX',
        name: 'send.mail.example.com',
        content: 'feedback-smtp.us-east-1.amazonses.com',
        priority: 20,
      },
    ],
    // A CNAME where a TXT and an MX go, and anything where the CNAME goes.
    [{ type: 'CNAME', name: 'send.mail.example.com', content: 'elsewhere.example.net' }],
    [{ type: 'A', name: 'rsend.mail.example.com', content: '192.0.2.1' }],
  ];
  for (const records of clashes) {
    const cf = cloudflare(records);
    await assert.rejects(dns(cf).records(MAIL), (e: Error & { detail?: Record<string, unknown> }) => {
      assert.match(e.message, /already has DNS records that differ/);
      assert.deepEqual((e.detail?.found as string[] | undefined)?.length, 1);
      return true;
    });
    assert.equal(
      cf.seen.some((s) => s.method !== 'GET'),
      false,
      JSON.stringify(records),
    );
    assert.deepEqual(cf.records, records);
  }
});

test('mail records: a write Cloudflare refuses stops with the record, to run again', async () => {
  await assert.rejects(
    dns(cloudflare([], { failPost: true })).records(MAIL),
    (e: Error & { detail?: Record<string, unknown> }) => {
      assert.match(e.message, /would not add a mail record/);
      assert.equal(e.detail?.record, 'TXT resend._domainkey.mail.example.com p=MIGfMA0GCSqGSIb3DQEB');
      return true;
    },
  );
});
