// The review API: one endpoint, /api/review, shaped as queries (GET ?op=)
// and commands (POST { op, ... }). One handler serves the Vercel function
// (vercel/review.ts) and the Vite dev server (server/dev.ts); only how each
// finds the store and the signed-in person differs. A single endpoint keeps
// the routing in code and out of vercel.json rewrites. Every op runs in the
// scope the adapter gives it, never one the request names: on a studio site
// that is the host's client, and the `project` parameter only when it names
// one of that client's projects.
import type { Checks } from '../core/checks.ts';
import { SLUG } from '../core/feature.ts';
import { hostName, isProjectSlug } from '../core/prototype.ts';
import type { Client, Person, Project, Scope } from '../core/review/model.ts';
import { createReview, NO_PROJECT, type Review, ReviewError } from '../core/review/service.ts';
import { jevTriager } from '../core/review/triage.ts';
import { type HostLookup, hostOf } from './hosts.ts';
import {
  clearedCookie,
  type Gate,
  PERSON_COOKIE,
  readCookie,
  readGate,
  readPersonToken,
  SITE_SCOPE,
  sameOrigin,
} from './session.ts';
import { storeConfig, upstashKV } from './upstash.ts';

export const API_PATH = '/api/review';
const MAX_BODY_BYTES = 64 * 1024;
const STORE_DOWN = 'The review store did not answer. Try again.';

const STATUS: Record<ReviewError['code'], number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 422,
};

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

/** What the browser may see of a person: everything but the session epoch. */
const visible = ({ epoch: _epoch, ...p }: Person) => p;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
function prototypeOf(v: unknown): string {
  const s = str(v);
  if (!SLUG.test(s)) throw new ReviewError('invalid', 'Name the prototype.', ['prototype: a prototype slug']);
  return s;
}

/** One request: the service, who is signed in, and the scope every op runs in. */
export type ApiContext = { review: Review; actor: Person | null; scope: Scope };

/** The scope of an op about prototypes and comments, which needs a project: without one, there is none to find. */
function projectScope(scope: Scope): Scope {
  if (!scope.project) throw new ReviewError('not_found', NO_PROJECT);
  return scope;
}

/** What a client's hub shows of a project: its slug, for the link, and its name. */
const listed = ({ slug, name }: Project) => ({ slug, name });

async function query(
  op: string,
  params: URLSearchParams,
  { review, actor, scope }: ApiContext,
): Promise<unknown> {
  switch (op) {
    case 'me':
      return { person: actor ? visible(actor) : null };
    case 'comments':
      // viewAs=client is Studio's Client view; the service checks the value and never widens a Client's view.
      return {
        comments: await review.listComments(
          projectScope(scope),
          actor,
          prototypeOf(params.get('prototype')),
          params.get('viewAs') ?? undefined,
        ),
      };
    case 'prototypes':
      // The index's read: the view the caller gets and the client-facing slugs. viewAs is checked as comments checks it.
      return await review.visiblePrototypes(projectScope(scope), actor, params.get('viewAs') ?? undefined);
    case 'controls':
      // A prototype page's read: the caller's view, and what Studio marked on its dials and variants.
      return await review.controlsOf(projectScope(scope), actor, params.get('prototype'));
    case 'projects':
      // A client's hub: every project of the scope's client with a build to open.
      return { projects: (await review.listProjects(scope, actor)).map(listed) };
    case 'people':
      return { people: (await review.listPeople(scope, actor)).map(visible) };
    case 'access':
      return { access: await review.defaultAccess(scope, actor) };
    default:
      return undefined;
  }
}

const link = (r: { person: Person; token: string }) => ({
  person: visible(r.person),
  link: `/invite/${r.token}`,
});

/** Studio's commands over people, their links and how long they keep access. */
async function peopleCommand(
  op: string,
  b: Record<string, unknown>,
  { review, actor, scope }: ApiContext,
): Promise<unknown> {
  switch (op) {
    case 'people.add':
      return link(
        await review.addPerson(scope, actor, { name: b.name, team: b.team, kind: b.kind, access: b.access }),
      );
    case 'people.link':
      return link(await review.newLink(scope, actor, str(b.id)));
    case 'people.signOut':
      return link(await review.signOutEverywhere(scope, actor, str(b.id)));
    case 'people.revoke':
      return { person: visible(await review.revoke(scope, actor, str(b.id))) };
    case 'people.access':
      return { person: visible(await review.setAccess(scope, actor, str(b.id), b.access)) };
    case 'access.set':
      return { access: await review.setDefaultAccess(scope, actor, b.access) };
    default:
      return undefined;
  }
}

/** The commands about a project's prototypes and comments; the rest are the client's people. */
const PROJECT_COMMANDS: readonly string[] = [
  'comment.add',
  'comment.reply',
  'comment.edit',
  'comment.remove',
  'comment.resolve',
  'comment.triage',
  'prototype.audience',
  'control.audience',
];

async function command(op: string, b: Record<string, unknown>, ctx: ApiContext): Promise<unknown> {
  if (!PROJECT_COMMANDS.includes(op)) return peopleCommand(op, b, ctx);
  const { review, actor } = ctx;
  const scope = projectScope(ctx.scope);
  const at = () => ({ prototype: prototypeOf(b.prototype), id: str(b.id) });
  switch (op) {
    case 'comment.add':
      return {
        comment: await review.add(scope, actor, {
          body: b.body,
          anchor: b.anchor,
          states: b.states,
          audience: b.audience,
        }),
      };
    case 'comment.reply':
      return {
        comment: await review.reply(scope, actor, {
          prototype: prototypeOf(b.prototype),
          thread: str(b.thread),
          body: b.body,
        }),
      };
    case 'comment.edit':
      return { comment: await review.edit(scope, actor, { ...at(), body: b.body }) };
    case 'comment.remove':
      return { removed: await review.remove(scope, actor, at()) };
    case 'comment.resolve':
      return { comment: await review.resolve(scope, actor, { ...at(), resolved: b.resolved === true }) };
    case 'comment.triage':
      return {
        comment: await review.retriage(scope, actor, { ...at(), triage: b.triage, states: b.states }),
      };
    case 'prototype.audience':
      return {
        prototype: b.prototype,
        audience: await review.setAudience(scope, actor, b.prototype, b.audience),
      };
    case 'control.audience':
      return {
        prototype: b.prototype,
        ...(await review.setControl(scope, actor, {
          prototype: b.prototype,
          kind: b.kind,
          id: b.id,
          audience: b.audience,
        })),
      };
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function handleReview(request: Request, ctx: ApiContext): Promise<Response> {
  try {
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      const result = await query(params.get('op') ?? '', params, ctx);
      return result === undefined ? json(400, { error: 'Unknown query.' }) : json(200, result);
    }
    if (request.method === 'POST') {
      // JSON only and same origin: a cross-site form cannot send JSON without a CORS preflight, which this never answers.
      if (!sameOrigin(request)) return json(403, { error: 'Cross-origin request refused.' });
      const body = await readJson(request);
      if (!body) return json(400, { error: `Send a JSON object of ${MAX_BODY_BYTES / 1024} KB or less.` });
      const result = await command(str(body.op), body, ctx);
      return result === undefined ? json(400, { error: 'Unknown command.' }) : json(200, result);
    }
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
  } catch (error) {
    if (error instanceof ReviewError)
      return json(STATUS[error.code], { error: error.message, problems: error.problems });
    console.error('[review]', error);
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
}

/** The person a request's signed cookie names, while they may still sign in, in `scope`. */
export async function actorFrom(
  request: Request,
  review: Review,
  gate: Gate,
  scope: Scope,
): Promise<Person | null> {
  const claim = await readPersonToken(gate, readCookie(request, PERSON_COOKIE));
  return claim ? review.sessionPerson(scope, claim.id, claim.epoch) : null;
}

export type Deployed = { review: Review; gate: Gate } | { error: string };

/**
 * The review service as deployed: Upstash for the store, Jev for triage when
 * its key is set and `checks` is given. `now` is the clock, so the gate and
 * the service it asks run on one (the gate's tests move it).
 */
export function deployedReview(
  env: Record<string, string | undefined>,
  checks: Checks | null = null,
  now?: () => Date,
): Deployed {
  const gate = readGate(env);
  if (!gate) return { error: 'The prototype gate is not configured.' };
  const store = storeConfig(env);
  if (!store)
    return { error: 'Review is not set up on this site: pnpm bootstrap --vercel <project> --review.' };
  return {
    gate,
    review: createReview(upstashKV(store), {
      triage: jevTriager(env.TYPESAFE_API_KEY ?? '', checks),
      ...(now ? { now } : {}),
    }),
  };
}

/** What a studio site says when it is not set up: every client host sees it, so it names no command, studio or client. */
const SITE_NOT_SET_UP = 'This site is not set up yet.';

/** `deployedReview` for a studio site: the cause goes to the site's log, and a visitor gets SITE_NOT_SET_UP. */
export function studioReview(
  env: Record<string, string | undefined>,
  checks: Checks | null = null,
  now?: () => Date,
): Deployed {
  const setup = deployedReview(env, checks, now);
  if (!('error' in setup)) return setup;
  console.error('[studio]', setup.error);
  return { error: SITE_NOT_SET_UP };
}

/** The Vercel function's whole body; `checks` is the project's checks.json, bundled by its api/review.ts. */
export async function deployedHandler(request: Request, checks: Checks | null): Promise<Response> {
  const setup = deployedReview(process.env, checks);
  if ('error' in setup) return json(503, { error: setup.error });
  let actor: Person | null;
  try {
    actor = await actorFrom(request, setup.review, setup.gate, SITE_SCOPE);
  } catch (error) {
    // The store is down: say so in JSON, as every other answer here is, so the panel can retry.
    console.error('[review]', error);
    // Retry-After tells the panel this passes, unlike a 503 for a site with no store.
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
  return handleReview(request, { review: setup.review, actor, scope: SITE_SCOPE });
}

/** The client a studio request's host names, from one host lookup; null for a host no client has. */
async function hostClient(request: Request, review: Review, hosts: HostLookup): Promise<Client | null> {
  const host = hostName(hostOf(request));
  return host ? await hosts(host, (h) => review.clientOfHost(h)) : null;
}

/**
 * The scope a signed-in studio request runs in: the host's client, and the
 * `project` parameter only when it is one of that client's projects with a
 * build. Null for a project the client does not have or has not built yet (a
 * malformed slug among them, refused before any key is built), so an
 * unshared project reads as none.
 */
async function studioScope(request: Request, review: Review, client: string): Promise<Scope | null> {
  const project = new URL(request.url).searchParams.get('project');
  if (project === null) return { client };
  if (!isProjectSlug(project)) return null;
  const found = await review.projectOf({ client, project });
  return found?.build ? { client, project } : null;
}

/** The gate's answer to no session, in JSON: it names no client (S10), and clears a cookie that does not hold. */
const signedOut = (request: Request) =>
  json(
    401,
    { error: 'Sign in with the link the studio sent you.' },
    readCookie(request, PERSON_COOKIE) === undefined ? {} : { 'set-cookie': clearedCookie(PERSON_COOKIE) },
  );

/**
 * A studio site's review function: the host's client is the scope, and the
 * gate's client, of every op. The session is read before any project is
 * looked up (S5), so a caller signed out, or signed in for another client,
 * gets one answer whatever project the request names.
 */
export async function studioHandler(
  request: Request,
  checks: Checks | null,
  hosts: HostLookup,
): Promise<Response> {
  const setup = studioReview(process.env, checks);
  if ('error' in setup) return json(503, { error: setup.error });
  let ctx: ApiContext;
  try {
    const found = await hostClient(request, setup.review, hosts);
    if (!found) return json(404, { error: 'Not found.' });
    const client = found.slug;
    const gate = { ...setup.gate, client, since: found.createdAt };
    const actor = await actorFrom(request, setup.review, gate, { client });
    if (!actor) return signedOut(request);
    const scope = await studioScope(request, setup.review, client);
    if (!scope) return json(404, { error: 'Not found.' });
    ctx = { review: setup.review, actor, scope };
  } catch (error) {
    console.error('[review]', error);
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
  return handleReview(request, ctx);
}
