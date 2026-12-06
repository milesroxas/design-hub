// The Mac door (M15): `/api/mac`, on the studio's own host only, the one
// way a Mac reaches the studio. It takes a Mac token (`Authorization:
// Bearer`) and never reads a cookie, so a page cannot ride a Mac's access.
// `devices.start` and `devices.collect` take no token (`join` asking to come
// in, then collecting its token with its secret); `whoami` and the ops of a
// linked project's commands (`comments`, `people`, `project link`) take one.
// Each of those runs as the person the token belongs to, through the same
// service method the panel and `/api/review` call, so the service's own
// scope and owner-only checks decide, in the client and project the request
// names, checked against the store as the studio hub checks a client. Nothing
// here approves a Mac, reads or changes another person's Macs, the studio's
// access default, or any of the studio's own people but to list them: that
// is the browser's door, `/api/review` and the /connect page, behind the
// session cookie, so a stolen token can never mint another (M15). Every
// answer is JSON, never cached, and says the range of API numbers the site
// serves (M14); every request says the CLI's.
import { isProjectSlug } from '../core/prototype.ts';
import {
  type Client,
  MAC_APIS,
  NOT_THE_STUDIO,
  type Person,
  type Scope,
  STUDIO_SITE,
  showCode,
  UNKNOWN_OP,
} from '../core/review/model.ts';
import { NO_PROJECT, type Review, ReviewError } from '../core/review/service.ts';
import { hostSite, peopleCommand, prototypeOf, readJson, STATUS, str, studioReview, visible } from './api.ts';
import type { HostLookup } from './hosts.ts';
import { chooseMailer, type Mailer } from './mailer.ts';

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

const tooMany = () =>
  json(429, { error: 'Too many tries. Wait a minute, then try again.' }, { 'retry-after': '60' });

/** Counts one call from the caller's address against `kind`'s cap: true while it is within (no address, no cap). */
const within = async (review: Review, kind: 'join' | 'mac', from: MacFrom) =>
  !from.address || (await review.hit(kind, from.address));

/** What a Mac is told it cannot do here: the studio's own people are the browser's (M15). */
const studioPeople = (host: string) =>
  `A Mac cannot add or change the studio’s own people. The owner does that under Studio people on ${host}.`;

/** Where a project op runs, once the store agrees: the person, the client live and added, and the scope. */
type At = {
  review: Review;
  actor: Person;
  client: Client;
  scope: Scope;
  body: Record<string, unknown>;
  /** The studio's own host, this request's. */
  host: string;
  mailer: Mailer | null;
};

/**
 * A people op over one client's people, as the studio hub runs it, each
 * link whole on the host it signs in on and an invite mailed by the site.
 * Never on a Studio person: one the request adds, or the one it names.
 */
async function clientPeople(op: string, { review, actor, client, body, host, mailer }: At) {
  const target = op === 'people.add' ? null : await review.person({ client: client.slug }, str(body.id));
  if (op === 'people.add' ? body.kind === 'studio' : target?.kind === 'studio')
    throw new ReviewError('forbidden', studioPeople(host));
  const homeOf = (p: Person) => (p.client === null ? host : client.host);
  return peopleCommand(op, body, {
    review,
    actor,
    at: { client: client.slug },
    link: (r) => ({ person: visible(r.person), link: `https://${homeOf(r.person)}/invite/${r.token}` }),
    invites: { mailer, homeOf },
  });
}

/** A new project of the client, or the one it has by that slug, with the client's host for its address. */
async function createProject({ review, actor, client, body }: At) {
  const slug = body.project;
  const kept = isProjectSlug(slug) ? await review.projectOf({ client: client.slug, project: slug }) : null;
  const made =
    kept ?? (await review.addProject({ client: client.slug }, actor, { slug, name: body.name ?? slug }));
  return {
    project: { slug: made.slug, name: made.name },
    record: kept ? 'kept' : 'created',
    host: client.host,
  };
}

const people = (op: string) => (at: At) => clientPeople(op, at);

/**
 * The ops of a linked project's commands. Each names `client`, and all but
 * `projects.create` a `project` of it; each runs as the token's person.
 */
const PROJECT_OPS: Record<string, (at: At) => Promise<unknown>> = {
  'comments.list': async ({ review, actor, scope }) => ({ comments: await review.allComments(scope, actor) }),
  'comments.locate': async ({ review, actor, scope, body }) => ({
    found: await review.locate(scope, actor, str(body.id)),
  }),
  'comment.resolve': async ({ review, actor, scope, body }) => ({
    comment: await review.resolve(scope, actor, {
      prototype: prototypeOf(body.prototype),
      id: str(body.id),
      resolved: body.resolved === true,
    }),
  }),
  'comment.triage': async ({ review, actor, scope, body }) => ({
    comment: await review.retriage(scope, actor, {
      prototype: prototypeOf(body.prototype),
      id: str(body.id),
      triage: body.triage,
      states: body.states,
    }),
  }),
  'people.list': async ({ review, actor, client }) => ({
    people: (await review.listPeople({ client: client.slug }, actor)).map(visible),
  }),
  'people.add': people('people.add'),
  'people.link': people('people.link'),
  'people.signOut': people('people.signOut'),
  'people.revoke': people('people.revoke'),
  'people.access': people('people.access'),
  'people.email': people('people.email'),
  'access.get': async ({ review, actor, client }) => ({
    access: await review.defaultAccess({ client: client.slug }, actor),
  }),
  'access.set': async ({ review, actor, client, body }) => ({
    access: await review.setDefaultAccess({ client: client.slug }, actor, body.access),
  }),
  'projects.create': createProject,
};

/**
 * The client and project a request names, as the store has them: the client
 * live and added (studioClient, the studio hub's check), and the project one
 * of its own, unless the op makes it. Anything else is not found.
 */
async function placeOf(review: Review, actor: Person, body: Record<string, unknown>, makes: boolean) {
  const client = await review.studioClient(actor, body.client);
  if (makes) return { client, scope: { client: client.slug } };
  const found = isProjectSlug(body.project)
    ? await review.projectOf({ client: client.slug, project: body.project })
    : null;
  if (!found) throw new ReviewError('not_found', NO_PROJECT);
  return { client, scope: { client: client.slug, project: found.slug } };
}

/** A linked project's op: an op it has, a token that holds, then the place the request names. */
async function projectOp(
  review: Review,
  request: Request,
  body: Record<string, unknown>,
  { host, mailer }: { host: string; mailer: Mailer | null },
) {
  const name = str(body.op);
  const run = Object.hasOwn(PROJECT_OPS, name) ? PROJECT_OPS[name] : null;
  if (!run) return json(400, { error: UNKNOWN_OP });
  const held = await review.deviceActor(tokenOf(request));
  if (!held) return json(401, { error: NOT_LET_IN });
  const actor = held.person;
  const place = await placeOf(review, actor, body, name === 'projects.create');
  return json(200, (await run({ review, actor, ...place, body, host, mailer })) as Record<string, unknown>);
}

async function op(
  review: Review,
  request: Request,
  body: Record<string, unknown>,
  from: MacFrom,
  site: { host: string; mailer: Mailer | null },
) {
  switch (body.op) {
    case 'devices.start': {
      if (!(await within(review, 'join', from))) return tooMany();
      const studio = await review.studioId();
      if (!studio) return json(503, { error: 'This studio is not set up yet.' });
      const started = await review.startDevice(body.name);
      return json(200, { ...started, code: showCode(started.code), studio });
    }
    case 'devices.collect': {
      if (!(await within(review, 'mac', from))) return tooMany();
      // `earlier`: the token this Mac already holds for this studio, whose row the new one replaces.
      const collected = await review.collectDevice(body.secret, body.earlier);
      if (!collected) return json(404, { error: 'This code no longer works. Run design-hub join again.' });
      return json(collected.state === 'waiting' ? 202 : 200, collected);
    }
    case 'whoami': {
      if (!(await within(review, 'mac', from))) return tooMany();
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
      return projectOp(review, request, body, site);
  }
}

/**
 * A studio site's `/api/mac` (api/mac.ts): the studio's own host only, any
 * other host the plain 404. `from` is the caller's network address, from
 * the platform (ipAddress on Vercel), for the caps; `now` the service's
 * clock, which tests move; `mailer` the studio's, for a new person's invite,
 * chosen from the env as the review function chooses it.
 */
export async function macHandler(
  request: Request,
  hosts: HostLookup,
  from: MacFrom = {},
  now?: () => Date,
  mailer: Mailer | null = chooseMailer(process.env),
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Send a POST.' }, { allow: 'POST' });
  const setup = studioReview(process.env, null, now);
  if ('error' in setup) return json(503, { error: setup.error });
  return macDoor(request, setup.review, hosts, from, mailer);
}

/**
 * The Mac door over a review service already open: what macHandler runs
 * once the site's store is chosen from its env. The command tests run it
 * on their own store, in process.
 */
export async function macDoor(
  request: Request,
  review: Review,
  hosts: HostLookup,
  from: MacFrom = {},
  mailer: Mailer | null = null,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Send a POST.' }, { allow: 'POST' });
  const body = await readJson(request);
  if (!body) return json(400, { error: 'Send a JSON object.' });
  const mismatch = apiMismatch(body.api);
  if (mismatch) return mismatch;
  try {
    const found = await hostSite(request, review, hosts);
    if (found?.site !== STUDIO_SITE) return json(404, { error: NOT_THE_STUDIO });
    return await op(review, request, body, from, { host: found.host, mailer });
  } catch (error) {
    if (error instanceof ReviewError)
      return json(STATUS[error.code], {
        error: error.message,
        ...(error.problems.length ? { problems: error.problems } : {}),
      });
    console.error('[mac]', error instanceof Error ? error.message : 'unknown error');
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
}
