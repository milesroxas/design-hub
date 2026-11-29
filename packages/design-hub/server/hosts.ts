// Which client a studio site's host serves. The gate and every studio
// function ask on each request, so the answer is kept in memory for a minute
// per instance: archiving a client, or adding one, takes effect within
// HOST_SECONDS. A store that does not answer is never kept, so an outage ends
// when the store is back.
import type { Client } from '../core/review/model.ts';

const HOST_SECONDS = 60;
/** Hosts kept at once: a wildcard domain sends any made-up name to the gate, so the map is bounded. */
const MAX_HOSTS = 500;

export type HostLookup = (
  host: string,
  load: (host: string) => Promise<Client | null>,
) => Promise<Client | null>;

/** One instance's cache of host answers, the unknown ones included. `now` is its clock, so tests need not wait. */
export function hostCache(now: () => Date = () => new Date()): HostLookup {
  const seen = new Map<string, { client: Client | null; at: number }>();
  return async (host, load) => {
    const at = now().getTime();
    const hit = seen.get(host);
    if (hit && at - hit.at < HOST_SECONDS * 1000) return hit.client;
    const client = await load(host);
    seen.delete(host);
    if (seen.size >= MAX_HOSTS) seen.delete(seen.keys().next().value as string);
    seen.set(host, { client, at });
    return client;
  };
}

/**
 * The host a request was sent to, as the platform hands it on: the forwarded
 * host, else Host, else the URL's (a function's URL can carry the deployment's
 * own host). A client may send any of these; the cookie it holds is signed to
 * one client, so naming another host opens nothing.
 */
export const hostOf = (request: Request): string =>
  request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
