/// <reference types="node" />
// The DNS port: how a new client's host comes to point at the studio site,
// and how the records a mail domain needs reach the apex's zone (records,
// for `studio email`). Three adapters (studios-findings.md, sections 2 and 3):
//
//   wildcard   Vercel DNS: `*.<apex>` is on the studio project once, at
//              `studio create`, so every host already resolves; no call.
//   per-host   Cloudflare by its API: one DNS-only CNAME per host, looked up
//              first and never overwritten; on archive, removed only when it
//              is exactly the record this adapter made.
//   manual     any other provider: the record, for a person to add, and on
//              archive, to remove.
//
// A mail domain's records are written by Cloudflare's API alone; Vercel DNS
// and manual print them for a person to add (email.md, E11: Vercel DNS
// writes only once a real run there is recorded).
//
// The Cloudflare token edits one zone's DNS. It lives in the studio folder's
// gitignored `.env` and is sent only in the Authorization header; no error
// here repeats it.
import { CliError } from './cli.ts';
import type { Host } from './host.ts';
import type { Names } from './names.ts';
import type { DnsMode } from './studios.ts';

export type Ensured = 'added' | 'exists' | { record: string };
/** What came off a host on archive: the records removed and the ones left, each `TYPE name content`; or the record for a person to remove. */
export type Released = { removed: string[]; left: string[] } | { record: string };

/** A record a mail domain needs, its name in full (`send.mail.example.com`). */
export type DnsRecord = { type: 'TXT' | 'MX' | 'CNAME'; name: string; value: string; priority?: number };
/** What came of the records: all written, all there already, or each `TYPE name [priority] value` for a person to add. */
export type Recorded = 'added' | 'exists' | { records: string[] };

export interface Dns {
  mode: DnsMode;
  ensure(host: string): Promise<Ensured>;
  /** Takes the host's record off, once its client is archived: only one this studio made. */
  release(host: string): Promise<Released>;
  /** Puts these records in the apex's zone, or names them for a person to add. Never overwrites a record. */
  records(wanted: DnsRecord[]): Promise<Recorded>;
}

/** A wanted record as a person adds it: `MX send.mail.example.com 10 feedback-smtp.example.net`. */
const recordLine = (r: DnsRecord): string =>
  [r.type, r.name, ...(r.priority === undefined ? [] : [String(r.priority)]), r.value].join(' ');
const printed = async (wanted: DnsRecord[]): Promise<Recorded> => ({ records: wanted.map(recordLine) });

/**
 * How a command that sets up a host says what to do next: `run` is the
 * command to run again ("run this again with the same flags"), `stop` the
 * sentence after it, and `instead` what else a person may do about a host
 * that already has records (`client add` takes another --host).
 */
export type Again = { run: string; stop: string; instead?: string };

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Points a host at the studio site: its DNS record and, unless the wildcard
 * serves it, its domain on the project (verified). Each step is safe to
 * repeat, so a run that stopped part way is finished by the next one; one a
 * person must take stops the command with what to do. A client's host and
 * the studio's own host are set up the same way.
 */
export async function pointHost(host: Host, dns: Dns, name: string, again: Again): Promise<Ensured> {
  const ensured = await ensureNamed(dns, name, again);
  if (dns.mode !== 'wildcard') {
    const domain = await host.addDomain(name);
    if (!domain.verified)
      throw new CliError(`Vercel asks for proof that the studio may use ${name}.`, {
        records: domain.verification.map((v) => `${v.type} ${v.domain} ${v.value}`),
        fix: `Add each record at the DNS provider, then ${again.run}.`,
      });
  }
  return ensured;
}

/** The DNS port's ensure, a host already holding records named in the words of the host it is for. */
async function ensureNamed(dns: Dns, name: string, again: Again): Promise<Ensured> {
  try {
    return await dns.ensure(name);
  } catch (error) {
    if (!(error instanceof CliError) || error.detail.code !== 'dns_taken') throw error;
    const { found, target } = error.detail;
    throw new CliError(
      `${name} already has DNS records this studio did not make; nothing was changed there.`,
      {
        found,
        fix: `Point ${name} at ${target} with one DNS-only CNAME at Cloudflare, or remove its records, then ${again.run}.${again.instead ? ` ${again.instead}` : ''}`,
      },
    );
  }
}

/**
 * Holds every request for the host back until its DNS serves it. A resolver
 * asked for a name in the seconds before its record is served keeps "no such
 * host" for the zone's negative-cache time, for this machine and everyone
 * behind it; so the host is first asked only of its zone's own nameservers,
 * which never cache, and this machine's resolver once they all serve it. One
 * that already keeps a miss, from before this command or an earlier run,
 * stops it with what to wait for: the proof is never skipped, and without
 * that resolver it cannot be asked.
 */
export async function waitServed(
  names: Names,
  apex: string,
  host: string,
  ensured: Ensured,
  { run, stop }: Again,
): Promise<void> {
  const { state, zone, negative } = await names.served(host, apex);
  const record = typeof ensured === 'object' ? { record: ensured.record } : {};
  if (state === 'unreachable')
    throw new CliError(
      `This network would not let the command ask the nameservers of ${zone ?? apex} whether ${host} is served; no sign-in link was made.`,
      { ...record, fix: `${cap(run)} on a network that lets DNS through to any server. ${stop}` },
    );
  if (state === 'missing')
    throw new CliError(`${host} is not served by its DNS yet; no sign-in link was made.`, {
      ...record,
      fix:
        typeof ensured === 'object'
          ? `Add the record at the DNS provider, then ${run}. ${stop}`
          : `A new record can take a minute to be served: ${run}. ${stop}`,
    });
  if (await names.seen(host)) return;
  const within = negative ? `up to ${Math.ceil(negative / 60)} minutes` : 'some minutes';
  throw new CliError(
    `${host} is set up, and its DNS serves it, but this network does not see it yet; no sign-in link was made.`,
    {
      ...(negative ? { wait: negative } : {}),
      fix: `Nothing is left to set up. This network's resolver keeps an earlier "no such host" for ${within} (the zone's negative-cache time); ${run} once that has passed. ${stop}`,
    },
  );
}

/** Where a host should point, from the host port (Vercel's first-ranked CNAME for it). */
type Target = (host: string) => Promise<string>;

/** The wildcard serves every host and stays: nothing to add or remove per host. */
export const wildcardDns = (): Dns => ({
  mode: 'wildcard',
  ensure: async () => 'exists',
  release: async () => ({ removed: [], left: [] }),
  records: printed,
});

export const manualDns = (target: Target): Dns => {
  const record = async (host: string) => ({ record: `CNAME ${host} ${await target(host)}` });
  return { mode: 'manual', ensure: record, release: record, records: printed };
};

const CF = 'https://api.cloudflare.com/client/v4';
/** What Vercel accepts a host pointing at: its own target, or the generic name. */
const GENERIC = 'cname.vercel-dns.com';
const bare = (name: string) => name.toLowerCase().replace(/\.$/, '');

type CfRecord = {
  id?: string;
  type: string;
  name: string;
  content: string;
  priority?: number;
  proxied?: boolean;
  comment?: string | null;
};
const shown = (r: CfRecord) => `${r.type} ${r.name} ${r.content}`;
/** The comment the adapter writes on each record, naming the studio that made it. */
const madeBy = (studio: string) => `design-hub studio ${studio}`;
type Reply<T> = { success: boolean; result: T; errors?: { code: number; message: string }[] };

/**
 * Whether the records already at a host are the one this studio needs: a
 * single DNS-only CNAME to Vercel. Anything else (an A or AAAA record,
 * another CNAME, a proxied one) is a person's to change, so it is refused
 * with what is there, never overwritten.
 */
export function classify(found: CfRecord[], target: string): 'exists' {
  const [only] = found;
  const ok =
    found.length === 1 &&
    only.type === 'CNAME' &&
    [target, GENERIC].includes(bare(only.content)) &&
    only.proxied !== true;
  if (ok) return 'exists';
  // pointHost names the host and what to run again; this says only what is there.
  throw new CliError('The host already has DNS records this studio did not make.', {
    code: 'dns_taken',
    found: found.map((r) => ({ type: r.type, content: r.content, proxied: r.proxied ?? false })),
    target,
    fix: `Point it at ${target} with one DNS-only CNAME at Cloudflare.`,
  });
}

/** A value as Cloudflare holds it and as Resend gives it, read alike: a TXT without its quotes, any other without its last dot, in lower case. */
const readValue = (type: string, value: string) =>
  type === 'TXT' ? value.replace(/^"(.*)"$/s, '$1') : bare(value);
/** The record at the name is the wanted one: its type, its value and, for an MX, its priority. */
const same = (want: DnsRecord, have: CfRecord) =>
  have.type === want.type &&
  readValue(have.type, have.content) === readValue(want.type, want.value) &&
  (want.type !== 'MX' || have.priority === want.priority);
/** A record the wanted one would stand beside wrongly: another of its type, a CNAME, or anything where a CNAME is wanted. */
const clashes = (want: DnsRecord, have: CfRecord) =>
  !same(want, have) && (want.type === 'CNAME' || have.type === 'CNAME' || have.type === want.type);

/** A mail record as Cloudflare takes it (email-findings.md, b): automatic TTL, a TXT in quotes, DNS-only, marked with the studio. */
const cfBody = (r: DnsRecord, studio: string) => ({
  type: r.type,
  name: r.name,
  content: r.type === 'TXT' ? `"${r.value}"` : r.value,
  ttl: 1,
  ...(r.priority === undefined ? {} : { priority: r.priority }),
  ...(r.type === 'CNAME' ? { proxied: false } : {}),
  comment: madeBy(studio),
});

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
  const look = async (id: string, host: string): Promise<CfRecord[]> => {
    const reply = await cf<CfRecord[]>(`/zones/${id}/dns_records?name.exact=${encodeURIComponent(host)}`);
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
      const made = await cf<CfRecord>(`/zones/${id}/dns_records`, {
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
      const ours = (r: CfRecord) =>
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
    /**
     * Adds each wanted record the zone lacks, after every name is looked up.
     * A name holding a record that differs (another of the type, or a CNAME)
     * stops it before anything is written: that record is a person's to
     * change, never overwritten here, even one this studio made.
     */
    async records(wanted) {
      const id = await zoneId();
      const found = new Map<string, CfRecord[]>();
      for (const name of new Set(wanted.map((w) => bare(w.name)))) found.set(name, await look(id, name));
      const at = (w: DnsRecord) => found.get(bare(w.name)) ?? [];
      const clashing = new Set(
        wanted.flatMap((w) =>
          at(w)
            .filter((h) => clashes(w, h))
            .map(shown),
        ),
      );
      if (clashing.size)
        throw new CliError(
          'The mail domain already has DNS records that differ from what Resend asks for; nothing was changed.',
          {
            found: [...clashing],
            wanted: wanted.map(recordLine),
            fix: 'Remove those records at Cloudflare, or send from another domain under the apex, then run this again.',
          },
        );
      const missing = wanted.filter((w) => !at(w).some((h) => same(w, h)));
      for (const w of missing) {
        const made = await cf<CfRecord>(`/zones/${id}/dns_records`, {
          method: 'POST',
          body: JSON.stringify(cfBody(w, studio)),
        });
        if (!made.success)
          throw new CliError('Cloudflare would not add a mail record.', {
            record: recordLine(w),
            errors: made.errors ?? [],
            fix: 'Check that the token has DNS edit on the zone, then run this again.',
          });
      }
      return missing.length ? 'added' : 'exists';
    },
  };
}
