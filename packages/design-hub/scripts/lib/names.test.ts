import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Ask, authoritativeNames } from './names.ts';

const HOST = 'acme.clients.example.com';
const APEX = 'clients.example.com';
const NS = { 'ns1.dns.test': '192.0.2.1', 'ns2.dns.test': '192.0.2.2' } as Record<string, string>;
const fail = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));

/**
 * DNS from memory. The system resolver knows the zone's nameservers (at
 * example.com, not the apex) and their addresses; each nameserver serves the
 * host from the try `from` gives it, or never. Every question is kept, by who
 * was asked.
 */
function world({ from = {} as Record<string, number>, silent = false, minttl = 1800 } = {}) {
  const asked: string[] = [];
  const tries: Record<string, number> = {};
  const system: Ask = {
    resolveNs: async (name) => {
      asked.push(`system NS ${name}`);
      return name === 'example.com' ? Object.keys(NS) : fail('ENODATA');
    },
    resolve4: async (name) => {
      asked.push(`system A ${name}`);
      return NS[name] ? [NS[name]] : fail('ENOTFOUND');
    },
    resolveCname: async (name) => {
      asked.push(`system CNAME ${name}`);
      return fail('ENOTFOUND');
    },
    resolveSoa: async (name) => {
      asked.push(`system SOA ${name}`);
      return fail('ENOTFOUND');
    },
  };
  const server = (ip: string): Ask => {
    const has = (name: string) => name === HOST && tries[ip] >= (from[ip] ?? Infinity);
    return {
      resolveNs: async () => fail('ENODATA'),
      resolve4: async (name) => {
        asked.push(`${ip} A ${name}`);
        return silent ? fail('ETIMEOUT') : fail(has(name) ? 'ENODATA' : 'ENOTFOUND');
      },
      resolveCname: async (name) => {
        asked.push(`${ip} CNAME ${name}`);
        tries[ip] = (tries[ip] ?? 0) + 1;
        if (silent) return fail('ETIMEOUT');
        return has(name) ? ['abc123.vercel-dns-016.com'] : fail('ENOTFOUND');
      },
      resolveSoa: async (name) => {
        asked.push(`${ip} SOA ${name}`);
        return silent ? fail('ETIMEOUT') : { minttl };
      },
    };
  };
  const ask = (servers?: string[]) => (servers ? server(servers[0]) : system);
  return { asked, tries, ask };
}

const lookups: string[] = [];
const names = (w: ReturnType<typeof world>, waits: number[] = []) =>
  authoritativeNames({
    ask: w.ask,
    lookup: async (host) => lookups.push(host),
    wait: async (ms) => waits.push(ms),
  });

test('a host is asked of its zone’s own nameservers, each one directly, and never of the system resolver', async () => {
  const w = world({ from: { '192.0.2.1': 1, '192.0.2.2': 3 } });
  const waits: number[] = [];
  lookups.length = 0;
  assert.deepEqual(await names(w, waits).served(HOST, APEX), {
    state: 'served',
    zone: 'example.com',
    negative: 1800,
  });
  // The zone is found above the apex; the system resolver is asked for it and its nameservers only.
  assert.deepEqual(
    w.asked.filter((a) => a.startsWith('system')),
    [
      'system NS clients.example.com',
      'system NS example.com',
      'system A ns1.dns.test',
      'system A ns2.dns.test',
    ],
  );
  assert.equal(
    w.asked.some((a) => a.startsWith('system') && a.endsWith(HOST)),
    false,
  );
  // Served only once both nameservers serve it: the second from its third try, waited for behind the port.
  assert.deepEqual(w.tries, { '192.0.2.1': 3, '192.0.2.2': 3 });
  assert.deepEqual(waits, [3000, 3000]);
  assert.deepEqual(lookups, []);
});

test('a host a nameserver never serves is missing after a bounded wait, and was asked of no system resolver', async () => {
  const w = world({ from: { '192.0.2.1': 1 } });
  const waits: number[] = [];
  lookups.length = 0;
  assert.equal((await names(w, waits).served(HOST, APEX)).state, 'missing');
  assert.deepEqual(w.tries, { '192.0.2.1': 20, '192.0.2.2': 20 });
  assert.equal(waits.length, 19);
  assert.equal(
    w.asked.some((a) => a.startsWith('system') && a.endsWith(HOST)),
    false,
  );
  assert.deepEqual(lookups, []);
});

test('nameservers that do not answer, or a zone with none, are unreachable, never "served"', async () => {
  const silent = world({ silent: true });
  assert.deepEqual(await names(silent).served(HOST, APEX), {
    state: 'unreachable',
    zone: 'example.com',
    negative: null,
  });
  assert.deepEqual(await names(world()).served('acme.example.net', 'example.net'), {
    state: 'unreachable',
    zone: null,
    negative: null,
  });
});

test('this machine’s resolver is asked only by seen, once, as an HTTPS request would ask it', async () => {
  lookups.length = 0;
  assert.equal(await names(world()).seen(HOST), true);
  assert.deepEqual(lookups, [HOST]);
  const missing = authoritativeNames({ lookup: async () => fail('ENOTFOUND') });
  assert.equal(await missing.seen(HOST), false);
});
