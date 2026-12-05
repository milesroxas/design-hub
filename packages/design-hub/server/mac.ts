// The Mac door (M15): `/api/mac`, on the studio's own host only, the one
// way a Mac reaches the studio. It takes a Mac token (`Authorization:
// Bearer`) and never reads a cookie, so a page cannot ride a Mac's access.
// It has three ops: `devices.start` and `devices.collect`, which take no
// token (`join` asking to come in, then collecting its token with its
// secret), and `whoami`. Nothing here approves a Mac or touches the
// studio's people: that is the browser's door, `/api/review` and the
// /connect page, behind the session cookie. Every answer is JSON, never
// cached, and says the range of API numbers the site serves (M14); every
// request says the CLI's.
import { MAC_APIS, STUDIO_SITE, showCode } from '../core/review/model.ts';
import { type Review, ReviewError } from '../core/review/service.ts';
import { hostSite, readJson, STATUS, studioReview } from './api.ts';
import type { HostLookup } from './hosts.ts';

const STORE_DOWN = 'The studio did not answer. Try again in a minute.';
/** What a Mac with no token that holds is told: removed, its person revoked or ended, or unused too long. */
const NOT_LET_IN = 'This Mac cannot reach the studio now. Run design-hub join again.';

const json = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ ...body, api: MAC_APIS }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

/** The token a Mac sends, from `Authorization: Bearer <token>` alone; never a cookie, never the URL. */
const tokenOf = (request: Request): string | null =>
  request.headers.get('authorization')?.match(/^Bearer ([\w-]{20,200})$/)?.[1] ?? null;

/** The CLI's API number against the range served: null when it is in it, else the answer. */
function apiMismatch(api: unknown): Response | null {
  if (typeof api !== 'number' || !Number.isSafeInteger(api))
    return json(400, { error: 'Send the API number.' });
  if (api < MAC_APIS.min)
    return json(409, { error: 'Update Design Hub first.', fix: 'Run design-hub upgrade, then try again.' });
  if (api > MAC_APIS.max) return json(409, { error: 'The studio needs updating.' });
  return null;
}

/** What the network address the cap counts is: the adapter's, never a header read here. */
export type MacFrom = { address?: string | null };

async function op(review: Review, request: Request, body: Record<string, unknown>, from: MacFrom) {
  switch (body.op) {
    case 'devices.start': {
      if (from.address && !(await review.hit('join', from.address)))
        return json(
          429,
          { error: 'Too many tries. Wait a minute, then try again.' },
          { 'retry-after': '60' },
        );
      const studio = await review.studioId();
      if (!studio) return json(503, { error: 'This studio is not set up yet.' });
      const started = await review.startDevice(body.name);
      return json(200, { ...started, code: showCode(started.code), studio });
    }
    case 'devices.collect': {
      // `earlier`: the token this Mac already holds for this studio, whose row the new one replaces.
      const collected = await review.collectDevice(body.secret, body.earlier);
      if (!collected) return json(404, { error: 'This code no longer works. Run design-hub join again.' });
      return json(collected.state === 'waiting' ? 202 : 200, collected);
    }
    case 'whoami': {
      const held = await review.deviceActor(tokenOf(request));
      if (!held) return json(401, { error: NOT_LET_IN });
      const { person, device } = held;
      return json(200, {
        person: { id: person.id, name: person.name },
        role: await review.role(person),
        mac: { id: device.id, name: device.name, lastUsedAt: device.lastUsedAt },
      });
    }
    default:
      return json(400, { error: 'Unknown op.' });
  }
}

/**
 * A studio site's `/api/mac` (api/mac.ts): the studio's own host only, any
 * other host the plain 404. `from` is the caller's network address, from
 * the platform (ipAddress on Vercel), for the cap on `devices.start`; `now`
 * the service's clock, which tests move.
 */
export async function macHandler(
  request: Request,
  hosts: HostLookup,
  from: MacFrom = {},
  now?: () => Date,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Send a POST.' }, { allow: 'POST' });
  const setup = studioReview(process.env, null, now);
  if ('error' in setup) return json(503, { error: setup.error });
  const body = await readJson(request);
  if (!body) return json(400, { error: 'Send a JSON object.' });
  const mismatch = apiMismatch(body.api);
  if (mismatch) return mismatch;
  try {
    const found = await hostSite(request, setup.review, hosts);
    if (found?.site !== STUDIO_SITE) return json(404, { error: 'Not found.' });
    return await op(setup.review, request, body, from);
  } catch (error) {
    if (error instanceof ReviewError) return json(STATUS[error.code], { error: error.message });
    console.error('[mac]', error instanceof Error ? error.message : 'unknown error');
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
}
