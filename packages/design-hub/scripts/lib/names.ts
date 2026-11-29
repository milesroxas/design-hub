/// <reference types="node" />
// Whether a client's new host is served by its DNS yet, found without
// poisoning any cache. A recursive resolver asked for a name in the seconds
// before its record is served keeps "no such name" for the zone's
// negative-cache time (its SOA minimum: 1800 seconds on the zone of the first
// real client add), and this machine, with everyone else behind that
// resolver, cannot open the host until it runs out. So the host is first
// asked only of the zone's own nameservers, which never cache, directly; the
// system resolver is asked for the apex's nameservers and their addresses,
// never for the host, until every one of them serves it. Only then does the
// command look the host up through the system, once, and ask it for its proof.
import { promises as dns } from 'node:dns';

/**
 * served: every nameserver that answered has the host. missing: one says it
 * has no such name (or nothing at it). unreachable: none answered, or the
 * zone's nameservers could not be found.
 */
export type Served = {
  state: 'served' | 'missing' | 'unreachable';
  /** The zone the host is in, as found above the apex. */
  zone: string | null;
  /** The zone's negative-cache seconds (its SOA minimum), or null when it gave none. */
  negative: number | null;
};

export interface Names {
  /** Waits, up to about a minute, until every nameserver of the apex's zone serves the host; never asks the system resolver for the host. */
  served(host: string, apex: string): Promise<Served>;
  /** Whether this machine's own resolver finds the host, as an HTTPS request would. Asked only once it is served. */
  seen(host: string): Promise<boolean>;
}

/** The parts of node's DNS resolver used here: the system's with no servers, else only the servers named. */
export type Ask = {
  resolveNs(name: string): Promise<string[]>;
  resolve4(name: string): Promise<string[]>;
  resolveCname(name: string): Promise<string[]>;
  resolveSoa(name: string): Promise<{ minttl: number }>;
};

type Options = {
  ask?: (servers?: string[]) => Ask;
  lookup?: (host: string) => Promise<unknown>;
  wait?: (ms: number) => Promise<unknown>;
};

const TRIES = 20;
const GAP_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nodeAsk(servers?: string[]): Ask {
  const r = new dns.Resolver({ timeout: 2000, tries: 2 });
  if (servers) r.setServers(servers);
  return r;
}

const code = (error: unknown) => (error as { code?: string })?.code;
/** No such name, or nothing at it: a nameserver's own answer, which it never caches. */
const NO_NAME = new Set(['ENOTFOUND', 'ENODATA']);

/** One nameserver's answer for the host: a CNAME (per-host, manual) or an address (a wildcard on Vercel DNS). */
async function answer(ask: Ask, host: string): Promise<'served' | 'missing' | 'silent'> {
  const asked = await Promise.allSettled([ask.resolveCname(host), ask.resolve4(host)]);
  if (asked.some((a) => a.status === 'fulfilled' && a.value.length > 0)) return 'served';
  return asked.some((a) => a.status === 'rejected' && NO_NAME.has(code(a.reason) ?? ''))
    ? 'missing'
    : 'silent';
}

/** The zone at or above the apex and its nameservers' addresses, from the system resolver, which is never asked for the host. */
async function zoneOf(system: Ask, apex: string): Promise<{ zone: string; servers: string[] } | null> {
  for (let name = apex; name.includes('.'); name = name.slice(name.indexOf('.') + 1)) {
    const ns = await system.resolveNs(name).catch(() => [] as string[]);
    if (!ns.length) continue;
    const found = await Promise.all(ns.map((n) => system.resolve4(n).catch(() => [] as string[])));
    const servers = [...new Set(found.flat())];
    return servers.length ? { zone: name, servers } : null;
  }
  return null;
}

/** The DNS adapter: the zone's nameservers asked directly, then the system resolver once. */
export function authoritativeNames({
  ask = nodeAsk,
  lookup = (host) => dns.lookup(host),
  wait = sleep,
}: Options = {}): Names {
  return {
    async served(host, apex) {
      const found = await zoneOf(ask(), apex);
      if (!found) return { state: 'unreachable', zone: null, negative: null };
      const each = found.servers.map((s) => ask([s]));
      const negative = await each[0]
        .resolveSoa(found.zone)
        .then((soa) => soa.minttl)
        .catch(() => null);
      let state: Served['state'] = 'unreachable';
      for (let i = 0; i < TRIES; i++) {
        if (i) await wait(GAP_MS);
        const answers = await Promise.all(each.map((a) => answer(a, host)));
        state = answers.includes('missing')
          ? 'missing'
          : answers.includes('served')
            ? 'served'
            : 'unreachable';
        if (state === 'served') break;
      }
      return { state, zone: found.zone, negative };
    },
    async seen(host) {
      return lookup(host).then(
        () => true,
        () => false,
      );
    },
  };
}
