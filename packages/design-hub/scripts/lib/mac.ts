/// <reference types="node" />
// A Mac's side of the Mac door (`/api/mac`, server/mac.ts): one call, which
// sends this CLI's API number and reads the range the site serves (M14), and
// the token for a studio this Mac joined, read from the Keychain and sent
// only to the address `join` recorded for it (M16).
import { hostName } from '../../core/prototype.ts';
import { MAC_API, UNKNOWN_OP } from '../../core/review/model.ts';
import { CliError } from './cli.ts';
import { readItem, type Security } from './keychain.ts';
import { joinedOf } from './studios.ts';

/** A studio's address as `join` takes it: its host, with or without `https://` and a trailing slash. */
export function studioAddress(given: string): string {
  const host = given
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/$/, '');
  if (hostName(host) !== host)
    throw new CliError(`${given} is not a studio's address.`, {
      fix: 'Give the address from the invite, such as studio.example.com.',
    });
  return host;
}

/** What one Mac call answered: its status and its JSON. */
export type MacAnswer = { status: number; body: Record<string, unknown> };

/**
 * The stop for a site older than this CLI (M14): the steps the person
 * passes on to the studio's owner, since a plain deploy keeps the version
 * the studio folder names.
 */
export const siteTooOld = (owner: string | null) =>
  new CliError(`The studio needs updating: ask ${owner ?? 'its owner'}.`, {
    code: 'studio_outdated',
    fix: 'Pass this on: in the studio folder, run pnpm add @milesroxas/design-hub@latest, then design-hub studio deploy. Once it is deployed, try again.',
  });

/** How long a call waits for the studio before it stops. */
const ANSWER_WITHIN = 20_000;

/** The stop for a studio that did not answer in time, could not be reached, or failed (section 4: the site is down). */
const notAnswered = (host: string) =>
  new CliError(`The studio at ${host} did not answer.`, {
    code: 'studio_down',
    fix: 'Check the address, then try again in a minute.',
  });

/**
 * One call to the studio at `host`: the op, this CLI's API number and the
 * fields, and the token when there is one; `within`, how long it waits.
 * Stops when either side is too old for the other, a site without the Mac door included (a 404 with no
 * range: a studio not deployed on this version yet), or when the studio
 * does not answer. A redirect is never followed (M16): it would send the
 * body, a join's secret included, on to wherever it points.
 */
export async function macCall(
  fetcher: typeof fetch,
  host: string,
  op: string,
  fields: Record<string, unknown> = {},
  {
    token,
    owner = null,
    within = ANSWER_WITHIN,
  }: { token?: string; owner?: string | null; within?: number } = {},
): Promise<MacAnswer> {
  let response: Response;
  try {
    response = await fetcher(`https://${host}/api/mac`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ ...fields, op, api: MAC_API }),
      redirect: 'manual',
      signal: AbortSignal.timeout(within),
    });
  } catch {
    throw notAnswered(host);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
    throw new CliError(`The studio at ${host} sent this Mac to another address; nothing was sent there.`, {
      fix: 'Check the address in the invite, then try again.',
    });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const range = body?.api as { min?: unknown; max?: unknown } | undefined;
  if (!body || typeof range?.min !== 'number' || typeof range.max !== 'number') {
    if (response.status === 404) throw siteTooOld(owner);
    if (response.status >= 500) throw notAnswered(host);
    throw new CliError(`${host} is not a Design Hub studio.`, {
      fix: 'Check the address, then try again.',
    });
  }
  if (MAC_API < range.min)
    throw new CliError('Update Design Hub first.', { code: 'cli_outdated', fix: 'Run design-hub upgrade.' });
  if (MAC_API > range.max) throw siteTooOld(owner);
  // A door on this API number that lacks an op is older than this CLI: ops are added without raising the number.
  if (response.status === 400 && body.error === UNKNOWN_OP) throw siteTooOld(owner);
  return { status: response.status, body };
}

/**
 * The token and address of a studio this Mac joined, for a later call:
 * read from the Keychain by the studio's id, and the address `join`
 * recorded, never one a project names. A studio never joined stops.
 */
export function macToken(
  sec: Security,
  home: string,
  id: string,
): { host: string; token: string; owner: string | null } {
  const joined = joinedOf(home, id);
  const token = joined ? readItem(sec, 'token', id) : null;
  if (!joined || !token)
    throw new CliError('This Mac has not joined that studio.', {
      fix: 'Run design-hub join --studio <the address in the invite>.',
    });
  return { host: joined.address, token, owner: joined.owner };
}
