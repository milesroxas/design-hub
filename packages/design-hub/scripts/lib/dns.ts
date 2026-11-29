/// <reference types="node" />
// The DNS port: how a new client's host comes to point at the studio site.
// Three adapters (studios-findings.md, sections 2 and 3):
//
//   wildcard   Vercel DNS: `*.<apex>` is on the studio project once, at
//              `studio create`, so every host already resolves; no call.
//   per-host   Cloudflare by its API: one DNS-only CNAME per host, looked up
//              first and never overwritten; on archive, removed only when it
//              is exactly the record this adapter made.
//   manual     any other provider: the record, for a person to add, and on
//              archive, to remove.
//
// The Cloudflare token edits one zone's DNS. It lives in the studio folder's
// gitignored `.env` and is sent only in the Authorization header; no error
// here repeats it.
import { CliError } from './cli.ts';
import type { DnsMode } from './studios.ts';

export type Ensured = 'added' | 'exists' | { record: string };
/** What came off a host on archive: the records removed and the ones left, each `TYPE name content`; or the record for a person to remove. */
export type Released = { removed: string[]; left: string[] } | { record: string };

export interface Dns {
  mode: DnsMode;
  ensure(host: string): Promise<Ensured>;
  /** Takes the host's record off, once its client is archived: only one this studio made. */
  release(host: string): Promise<Released>;
}

/** Where a host should point, from the host port (Vercel's first-ranked CNAME for it). */
type Target = (host: string) => Promise<string>;

/** The wildcard serves every host and stays: nothing to add or remove per host. */
export const wildcardDns = (): Dns => ({
  mode: 'wildcard',
  ensure: async () => 'exists',
  release: async () => ({ removed: [], left: [] }),
});

export const manualDns = (target: Target): Dns => {
  const record = async (host: string) => ({ record: `CNAME ${host} ${await target(host)}` });
  return { mode: 'manual', ensure: record, release: record };
};

const CF = 'https://api.cloudflare.com/client/v4';
/** What Vercel accepts a host pointing at: its own target, or the generic name. */
const GENERIC = 'cname.vercel-dns.com';
const bare = (name: string) => name.toLowerCase().replace(/\.$/, '');

type DnsRecord = {
  id?: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
  comment?: string | null;
};
const shown = (r: DnsRecord) => `${r.type} ${r.name} ${r.content}`;
/** The comment the adapter writes on each record, naming the studio that made it. */
const madeBy = (studio: string) => `design-hub studio ${studio}`;
type Reply<T> = { success: boolean; result: T; errors?: { code: number; message: string }[] };

/**
 * Whether the records already at a host are the one this studio needs: a
 * single DNS-only CNAME to Vercel. Anything else (an A or AAAA record,
 * another CNAME, a proxied one) is a person's to change, so it is refused
 * with what is there, never overwritten.
 */
export function classify(found: DnsRecord[], target: string): 'exists' {
  const [only] = found;
  const ok =
    found.length === 1 &&
    only.type === 'CNAME' &&
    [target, GENERIC].includes(bare(only.content)) &&
    only.proxied !== true;
  if (ok) return 'exists';
  throw new CliError('The host already has DNS records this studio did not make.', {
    found: found.map((r) => ({ type: r.type, content: r.content, proxied: r.proxied ?? false })),
    fix: `Point it at ${target} with one DNS-only CNAME at Cloudflare, or pick another --host.`,
  });
}

type CloudflareOptions = {
  token: string;
  apex: string;
  /** The zone id from studio.json, which saves a lookup; else found by the apex. */
  zone: string | null;
  /** Written on each record, so a person can tell which studio made it. */
  studio: string;
  target: Target;
  fetcher?: typeof fetch;
};

export function cloudflareDns({
  token,
  apex,
  zone,
  studio,
  target,
  fetcher = fetch,
}: CloudflareOptions): Dns {
  async function cf<T>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
    const res = await fetcher(`${CF}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    return (await res.json().catch(() => ({ success: false, result: null }))) as Reply<T>;
  }
  async function zoneId(): Promise<string> {
    if (zone) return zone;
    const reply = await cf<{ id: string; status: string }[]>(`/zones?name=${encodeURIComponent(apex)}`);
    const active = (reply.result ?? []).filter((z) => z.status === 'active');
    if (!reply.success || active.length !== 1)
      throw new CliError(`Cloudflare has no one active zone for ${apex} that this token can read.`, {
        errors: reply.errors ?? [],
        fix: 'Give the studio a token with DNS edit on that zone (studio link --cloudflare-token-file), or set dns.zone in studio.json.',
      });
    return active[0].id;
  }
  const look = async (id: string, host: string): Promise<DnsRecord[]> => {
    const reply = await cf<DnsRecord[]>(`/zones/${id}/dns_records?name.exact=${encodeURIComponent(host)}`);
    if (!reply.success)
      throw new CliError('Cloudflare would not list the host’s records.', {
        errors: reply.errors ?? [],
        fix: 'Check that the token has DNS edit on the zone.',
      });
    return reply.result ?? [];
  };
  return {
    mode: 'per-host',
    async ensure(host) {
      const to = bare(await target(host));
      const id = await zoneId();
      const found = await look(id, host);
      if (found.length) return classify(found, to);
      const body = {
        type: 'CNAME',
        name: host,
        content: to,
        proxied: false,
        ttl: 60,
        comment: madeBy(studio),
      };
      const made = await cf<DnsRecord>(`/zones/${id}/dns_records`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (made.success) return 'added';
      // Whatever the error, look again: two adds at once, or one that landed before its answer was lost.
      const after = await look(id, host);
      if (after.length) return classify(after, to);
      throw new CliError('Cloudflare would not add the host’s record.', {
        errors: made.errors ?? [],
        fix: 'Check that the token has DNS edit on the zone, then run this again.',
      });
    },
    /**
     * Removes the record ensure made, and nothing else: the same name, type
     * CNAME, the content it would write today and this studio's comment.
     * Every other record at the name is a person's, left alone and named.
     */
    async release(host) {
      const to = bare(await target(host));
      const id = await zoneId();
      const found = await look(id, host);
      const ours = (r: DnsRecord) =>
        typeof r.id === 'string' &&
        /^[a-f0-9]{32}$/.test(r.id) &&
        bare(r.name) === host &&
        r.type === 'CNAME' &&
        bare(r.content) === to &&
        r.comment === madeBy(studio);
      const removed: string[] = [];
      for (const r of found.filter(ours)) {
        const gone = await cf<{ id: string }>(`/zones/${id}/dns_records/${r.id}`, { method: 'DELETE' });
        if (!gone.success)
          throw new CliError('Cloudflare would not remove the host’s record.', {
            errors: gone.errors ?? [],
            fix: 'Check that the token has DNS edit on the zone, then run client archive again.',
          });
        removed.push(shown(r));
      }
      return { removed, left: found.filter((r) => !ours(r)).map(shown) };
    },
  };
}
