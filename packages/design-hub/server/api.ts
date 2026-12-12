// The review API: one endpoint, /api/review, shaped as queries (GET ?op=)
// and commands (POST { op, ... }). One handler serves a studio site's review
// function (studioHandler) and the Vite dev server (server/dev.ts); only how
// each finds the store and the signed-in person differs. A single endpoint
// keeps the routing in code and out of vercel.json rewrites. Every op runs in
// the scope the adapter gives it, never one the request names: on a studio
// site that is the host's client, and the `project` parameter only when it
// names one of that client's projects; in dev, the local store's one scope.
import type { Checks } from '../core/checks.ts';
import { SLUG } from '../core/feature.ts';
import { type Files, filePath } from '../core/files.ts';
import { hostName, INDEX_FILE, isProjectSlug, type Listed, readListed } from '../core/prototype.ts';
import {
  type Client,
  INTERNAL_SPACE,
  isAdded,
  type Person,
  type Project,
  type Scope,
  STUDIO_SITE,
} from '../core/review/model.ts';
import { hasAudiences } from '../core/review/policy.ts';
import type { ProjectRequest } from '../core/review/requests.ts';
import {
  createReview,
  type HostScope,
  NO_PROJECT,
  type Review,
  ReviewError,
} from '../core/review/service.ts';
import { jevTriager } from '../core/review/triage.ts';
import { blobFiles, isReadWriteToken } from './blob.ts';
import { type HostLookup, hostOf } from './hosts.ts';
import { chooseMailer, type Mailed, type Mailer, sendInvite } from './mailer.ts';
import {
  clearedCookie,
  type Gate,
  type GateKeys,
  PERSON_COOKIE,
  readCookie,
  readGate,
  readPersonToken,
  sameOrigin,
  studioGate,
} from './session.ts';
import { chooseStore } from './stores/index.ts';

export const API_PATH = '/api/review';
const MAX_BODY_BYTES = 64 * 1024;
const STORE_DOWN = 'The review store did not answer. Try again.';

export const STATUS: Record<ReviewError['code'], number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 422,
  conflict: 409,
};

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

/** A person as an answer carries them: never the session epoch, and the GitHub username only for some (withGithub). */
export type Shown = Omit<Person, 'epoch' | 'github'> & { github?: string | null };

/** What the browser, or a Mac, may see of a person: everything but the session epoch and the GitHub username. */
export const visible = ({ epoch: _epoch, github: _github, ...p }: Person): Shown => p;

/** The same with the GitHub username, for those who run the studio's GitHub side (seesGithub). */
const withGithub = ({ epoch: _epoch, ...p }: Person): Shown => p;

/** How a people answer shows a person to this actor: with their username for the key holder or the owner, else without (M6). */
export async function shownTo(review: Review, actor: Person | null): Promise<(p: Person) => Shown> {
  return (await review.seesGithub(actor)) ? withGithub : visible;
}

export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export function prototypeOf(v: unknown): string {
  const s = str(v);
  if (!SLUG.test(s)) throw new ReviewError('invalid', 'Name the prototype.', ['prototype: a prototype slug']);
  return s;
}

/**
 * One request: the service, who is signed in, and the scope every op runs
 * in. `mailer` is the studio's, or none (no invite is mailed); `host` is the
 * host the scope's Client people sign in on, named in their invite: on a
 * studio site the client's own, from its record.
 */
export type ApiContext = {
  review: Review;
  actor: Person | null;
  scope: Scope;
  mailer?: Mailer | null;
  host?: string | null;
  /** pnpm dev with no DESIGN_HUB_DEV_MAIL: no studio is here to say how mail stands, so access answers mail: null and the People tab says nothing of it. */
  mailUnknown?: boolean;
};

/** The scope of an op about prototypes and comments, which needs a project: without one, there is none to find. */
function projectScope(scope: Scope): Scope {
  if (!scope.project) throw new ReviewError('not_found', NO_PROJECT);
  return scope;
}

/** What a client's hub shows of a project: its slug, for the link, and its name. */
const listed = ({ slug, name }: Project) => ({ slug, name });

/**
 * The view a read asks for: Studio's Client view, but never in the internal
 * space, which has no client to view it as (hasAudiences). A browser that
 * kept Client view on from a client's hub sees everything there all the same.
 */
const viewAsIn = (scope: Pick<Scope, 'client'>, params: URLSearchParams) =>
  hasAudiences(scope) ? (params.get('viewAs') ?? undefined) : undefined;

async function query(op: string, params: URLSearchParams, ctx: ApiContext): Promise<unknown> {
  const { review, actor, scope } = ctx;
  switch (op) {
    case 'me':
      // The client is this request's: the page judges its controls in it, as the service does every op.
      // The role is read from the studio's owner (M13): null for a Client.
      // The studio's name is for the first-sign-in tour, which names it to a Client too; the brand tops every hub page.
      return actor
        ? {
            person: visible(actor),
            client: scope.client,
            role: await review.role(actor),
            studioName: await review.studioName(actor),
            brand: await review.brand(),
          }
        : { person: null };
    case 'comments':
      // viewAs=client is Studio's Client view; the service checks the value and never widens a Client's view.
      return {
        comments: await review.listComments(
          projectScope(scope),
          actor,
          prototypeOf(params.get('prototype')),
          viewAsIn(scope, params),
        ),
      };
    case 'prototypes':
      // The index's read: the view the caller gets and the client-facing slugs. viewAs is checked as comments checks it.
      return await review.visiblePrototypes(projectScope(scope), actor, viewAsIn(scope, params));
    case 'controls':
      // A prototype page's read: the caller's view, and what Studio marked on its dials and variants.
      return await review.controlsOf(projectScope(scope), actor, params.get('prototype'));
    case 'projects':
      // A client's hub: every project of the scope's client with a build to open, and for Studio the
      // studio's own host, its way back to every client. A Client never learns it.
      return {
        projects: (await review.listProjects(scope, actor)).map(listed),
        studio: actor?.kind === 'studio' ? await review.studioHost(actor) : null,
      };
    case 'people':
      return { people: (await review.listPeople(scope, actor)).map(visible) };
    case 'access': {
      // The default first: it refuses anyone but Studio, so a Client never learns how mail stands.
      const access = await review.defaultAccess(scope, actor);
      return { access, mail: ctx.mailUnknown ? null : await mailState(review, ctx.mailer ?? null) };
    }
    default:
      return undefined;
  }
}

/** How sign-in mail stands, for Studio: off with no mailer, failing while the last failed send is newer than the last that went (email.md, "When mail breaks"). */
async function mailState(review: Review, mailer: Mailer | null): Promise<'off' | 'on' | 'failing'> {
  if (!mailer) return 'off';
  const { okAt, failedAt } = await review.mailRecord();
  return failedAt !== null && (okAt === null || failedAt > okAt) ? 'failing' : 'on';
}

/** A person and a new link's token, as the service issues them. */
export type Issued = { person: Person; token: string };

/** A link as a client's host answers it: at its own root, where its gate answers it. */
const link = (r: Issued) => ({ person: visible(r.person), link: `/invite/${r.token}` });

/**
 * How an invite goes out where a person is added: the studio's mailer, and
 * the host the person signs in on by email, named in the mail and holding its
 * link, or null where none is mailed.
 */
export type Invites = { mailer: Mailer | null; homeOf: (person: Person) => string | null };

/**
 * Mails a new person their invite (email.md, E10), unless Studio said not to
 * (`mail: false`), they have no address, the studio has no mailer, or there
 * is no host to name (sendInvite).
 */
async function invite(
  review: Review,
  { mailer, homeOf }: Invites,
  issued: Issued,
  wanted: unknown,
): Promise<Mailed> {
  const { person, token } = issued;
  const home = wanted === false ? null : homeOf(person);
  if (!mailer || !home || !person.email) return 'off';
  return sendInvite(mailer, review, { ...person, email: person.email }, token, home);
}

/**
 * Where a people op runs and how it answers a link: in a client's scope with
 * the link at the host's root, or, on the studio's own host, for one client
 * or the studio's own people, with the link whole on the host it signs in on.
 */
export type PeopleContext = {
  review: Review;
  actor: Person | null;
  at: HostScope;
  link: (r: Issued) => { person: Shown; link: string };
  invites: Invites;
  /** How a person answer shows them: on a client's host never with a username (visible). */
  show?: (p: Person) => Shown;
};

/** Studio's commands over people, their links and how long they keep access; the Mac door's too (server/mac.ts). */
export async function peopleCommand(
  op: string,
  b: Record<string, unknown>,
  { review, actor, at, link, invites, show = visible }: PeopleContext,
): Promise<unknown> {
  switch (op) {
    case 'people.add': {
      const issued = await review.addPerson(at, actor, {
        name: b.name,
        team: b.team,
        kind: b.kind,
        access: b.access,
        email: b.email,
        github: b.github,
      });
      return { ...link(issued), mailed: await invite(review, invites, issued, b.mail) };
    }
    case 'people.link':
      return link(await review.newLink(at, actor, str(b.id)));
    case 'people.signOut':
      return link(await review.signOutEverywhere(at, actor, str(b.id)));
    case 'people.revoke':
      return { person: show(await review.revoke(at, actor, str(b.id))) };
    case 'people.access':
      return { person: show(await review.setAccess(at, actor, str(b.id), b.access)) };
    case 'people.email':
      // `email` must be sent: an address sets or changes it, null or empty clears it.
      return { person: show(await review.setEmail(at, actor, str(b.id), b.email)) };
    case 'people.github':
      // The owner's alone: a username sets or changes a Studio person's, null or empty clears it.
      return { person: show(await review.setGithub(at, actor, str(b.id), b.github)) };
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

/**
 * Invites where a client's people are added: a Client's names the host the
 * context gives, their client's own. A Studio person signs in by email on
 * the studio's own host, which a client's host does not know, so none is
 * mailed here; the studio hub mails them.
 */
const clientInvites = ({ mailer = null, host = null }: ApiContext): Invites => ({
  mailer,
  homeOf: (p) => (p.client === null ? null : host),
});

async function command(op: string, b: Record<string, unknown>, ctx: ApiContext): Promise<unknown> {
  const { review, actor } = ctx;
  if (op === 'access.set') return { access: await review.setDefaultAccess(ctx.scope, actor, b.access) };
  // Settings: the signed-in person's own name, a Client's too.
  if (op === 'me.rename') return { person: visible(await review.renameSelf(actor, b.name)) };
  if (!PROJECT_COMMANDS.includes(op))
    return peopleCommand(op, b, { review, actor, at: ctx.scope, link, invites: clientInvites(ctx) });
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

/** The request's JSON object, of at most `max` bytes; null for anything else. */
export async function readJson(
  request: Request,
  max = MAX_BODY_BYTES,
): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > max) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** How one adapter answers ops: a query by its name, a command by its body. `undefined` is an op it does not have. */
type Ops = {
  query(op: string, params: URLSearchParams): Promise<unknown>;
  command(op: string, body: Record<string, unknown>): Promise<unknown>;
};

async function answer(request: Request, ops: Ops): Promise<Response> {
  try {
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      const result = await ops.query(params.get('op') ?? '', params);
      return result === undefined ? json(400, { error: 'Unknown query.' }) : json(200, result);
    }
    if (request.method === 'POST') {
      // JSON only and same origin: a cross-site form cannot send JSON without a CORS preflight, which this never answers.
      if (!sameOrigin(request)) return json(403, { error: 'Cross-origin request refused.' });
      const body = await readJson(request);
      if (!body) return json(400, { error: `Send a JSON object of ${MAX_BODY_BYTES / 1024} KB or less.` });
      const result = await ops.command(str(body.op), body);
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

/** The review API on a client's host, or in dev: every op in the context's scope. */
const clientOps = (ctx: ApiContext): Ops => ({
  query: (op, params) => query(op, params, ctx),
  command: (op, body) => command(op, body, ctx),
});

export const handleReview = (request: Request, ctx: ApiContext): Promise<Response> =>
  answer(request, clientOps(ctx));

/**
 * What the studio hub shows of a client: its name and host, whether it is
 * still being added, each project with whether it has a build to open, and
 * the projects asked for (M5), each with its id for Create it and who asked.
 */
const studioListed = (
  { client, projects }: { client: Client; projects: Project[] },
  requests: ProjectRequest[],
) => ({
  slug: client.slug,
  name: client.name,
  host: client.host,
  waiting: !isAdded(client),
  projects: projects.map((p) => ({
    slug: p.slug,
    name: p.name,
    built: p.build !== null,
    // Whether a repo is recorded, for Work on this (M8): only that it is, never its name.
    repo: p.repo !== null,
    // Who shared the live build and when (M10), once a share has recorded it: the name and the time, no more.
    ...(p.build !== null && p.shared ? { shared: { by: p.shared.by.name, at: p.shared.at } } : {}),
  })),
  requests: requests.map((r) => ({ id: r.id, name: r.name, by: r.by.name })),
});

/** The ops on people the studio's own host answers, the review panel's People ops. */
const PEOPLE_COMMANDS: readonly string[] = [
  'people.add',
  'people.link',
  'people.signOut',
  'people.revoke',
  'people.access',
  'people.email',
  'people.github',
];

/**
 * The review API on the studio's own host, for a Studio person signed in
 * there (`host`): who they are, every client with its projects, and the
 * people. A people op names the client it is for with `client`, checked
 * against the store as a handoff checks it (studioClient): an unknown,
 * waiting or archived client answers as an unknown one. Without `client` it
 * is the studio's own people. A link comes back whole, on the host it signs
 * in on: a Client's on their client's host, a Studio person's on this one.
 * No client's host has any of this: there `clients` is an unknown query, and
 * a `client` parameter is never read (S10).
 */
const studioOps = (
  review: Review,
  actor: Person,
  host: string,
  mailer: Mailer | null,
  files: Files | null = null,
): Ops => {
  const where = async (client: unknown) => {
    if (client === undefined || client === null) return { at: STUDIO_SITE, host } as const;
    const c = await review.studioClient(actor, client);
    return { at: { client: c.slug }, host: c.host };
  };
  const people = async (client: unknown): Promise<PeopleContext> => {
    const w = await where(client);
    // The host a person signs in on: a Client's from their client's record, never this request's; a Studio person's this one.
    const homeOf = (p: Person) => (p.client === null ? host : w.host);
    const show = await shownTo(review, actor);
    return {
      review,
      actor,
      at: w.at,
      link: (r) => ({ person: show(r.person), link: `https://${homeOf(r.person)}/invite/${r.token}` }),
      invites: { mailer, homeOf },
      show,
    };
  };
  return {
    async query(op, params) {
      if (op === 'me')
        return {
          person: visible(actor),
          client: STUDIO_SITE,
          role: await review.role(actor),
          studioName: await review.studioName(actor),
          brand: await review.brand(),
        };
      if (op === 'clients') {
        const live = (await review.listClients(actor)).filter((c) => c.client.archivedAt === null);
        const listed = live.map(async (c) =>
          studioListed(c, await review.listRequests({ client: c.client.slug }, actor)),
        );
        // The internal space (internal.md) is a client record, but the page shows it as Internal, apart from the clients.
        const all = await Promise.all(listed);
        const internal = all.find((c) => c.slug === INTERNAL_SPACE);
        return {
          clients: all.filter((c) => c.slug !== INTERNAL_SPACE),
          ...(internal ? { internal } : {}),
        };
      }
      // A Studio person's Macs: their own, or (the owner's alone) another person's, by `person`, or every person's (`person=*`).
      if (op === 'devices.list')
        return { devices: await review.listDevices(actor, params.get('person') ?? undefined) };
      // A project's prototypes, from its live build's index.json, for its home: null without one.
      if (op === 'project.prototypes')
        return { prototypes: await builtPrototypes(review, actor, files, params) };
      // What each Studio person waits for on GitHub (M6), who a removal would take access from, and the home's org: the owner's alone.
      if (op === 'github.waiting') return review.githubWaiting(actor);
      if (op !== 'people' && op !== 'access') return undefined;
      const { at } = await where(params.get('client'));
      if (op === 'access')
        return {
          access:
            at === STUDIO_SITE ? await review.studioAccess(actor) : await review.defaultAccess(at, actor),
          mail: await mailState(review, mailer),
        };
      // A client's section lists its own people; the Studio people have a section of their own.
      const listed = await review.listPeople(at, actor);
      const show = await shownTo(review, actor);
      return { people: listed.filter((p) => at === STUDIO_SITE || p.client !== null).map(show) };
    },
    async command(op, body) {
      // Allow on the connect page, and Remove Mac: only here, behind the session cookie (M15).
      if (op === 'devices.approve') return { mac: await review.approveDevice(actor, body.code) };
      if (op === 'devices.revoke') return { device: await review.revokeDevice(actor, str(body.id)) };
      // Rename on a project's row: its name alone, in a client checked as every studio op checks it.
      if (op === 'project.rename') return renamed(review, actor, body);
      // Settings: the studio's name and logo (the owner's alone), and the person's own name.
      if (op === 'studio.brand') return { brand: await review.setBrand(actor, body) };
      if (op === 'me.rename') return { person: visible(await review.renameSelf(actor, body.name)) };
      return PEOPLE_COMMANDS.includes(op) ? peopleCommand(op, body, await people(body.client)) : undefined;
    },
  };
};

/** A project renamed from the studio page: the name it has now. A client or project the actor may not see is not found. */
async function renamed(review: Review, actor: Person, body: Record<string, unknown>) {
  const c = await review.studioClient(actor, body.client);
  if (!isProjectSlug(body.project)) throw new ReviewError('not_found', NO_PROJECT);
  const done = await review.renameProject({ client: c.slug, project: body.project }, actor, body.name);
  return { project: { slug: done.project.slug, name: done.project.name }, record: done.record };
}

/**
 * The prototypes a project's live build lists in `_p/index.json`, for the
 * project's home on the studio page. Null for a project with no build, a
 * build shared before builds wrote the list, or a site with no file store:
 * the page then shows no list. A client the actor may not see is refused as
 * every studio op refuses it.
 */
async function builtPrototypes(
  review: Review,
  actor: Person,
  files: Files | null,
  params: URLSearchParams,
): Promise<Listed[] | null> {
  const c = await review.studioClient(actor, params.get('client'));
  const project = params.get('project');
  const p = isProjectSlug(project) ? await review.projectOf({ client: c.slug, project }) : null;
  if (!files || !p?.build) return null;
  const file = await files.get(filePath({ client: c.slug, project: p.slug }, p.build, INDEX_FILE.split('/')));
  return file ? readListed(await new Response(file.body).text()) : null;
}

/**
 * The studio's own host's review API for one Studio person already known:
 * `design-hub dev` serves the studio hub's page on it, over a local store,
 * with no gate in front.
 */
export const handleStudioReview = (
  request: Request,
  {
    review,
    actor,
    host,
    mailer,
    files = null,
  }: { review: Review; actor: Person; host: string; mailer: Mailer | null; files?: Files | null },
): Promise<Response> => answer(request, studioOps(review, actor, host, mailer, files));

/** The person a request's signed cookie names, while they may still sign in, where `at` is: a client's scope, or the studio's host. */
export async function actorFrom(
  request: Request,
  review: Review,
  gate: Gate,
  at: HostScope,
): Promise<Person | null> {
  const claim = await readPersonToken(gate, readCookie(request, PERSON_COOKIE));
  return claim ? review.sessionPerson(at, claim.id, claim.epoch) : null;
}

/** A studio site's review service and gate keys, or why it has none. */
export type Deployed = { review: Review; keys: GateKeys } | { error: string };

/** What a studio site says when it is not set up: every client host sees it, so it names no command, studio or client. */
const SITE_NOT_SET_UP = 'This site is not set up yet.';

/**
 * A studio site's review service: the store its env names (chooseStore:
 * Upstash or Postgres, never a guess between them), Jev for triage when its
 * key is set and `checks` is given. `now` is the clock, so the gate and the
 * service it asks run on one (the gate's tests move it). Without the gate's
 * secret or one store, the cause goes to the site's log and a visitor gets
 * SITE_NOT_SET_UP.
 */
export function studioReview(
  env: Record<string, string | undefined>,
  checks: Checks | null = null,
  now?: () => Date,
): Deployed {
  const keys = readGate(env);
  const store = chooseStore(env);
  if (!keys || !store || 'error' in store) {
    const why = !store ? 'The review store is not configured.' : 'error' in store ? store.error : '';
    console.error('[studio]', keys ? why : 'GATE_SECRET is missing or short.');
    return { error: SITE_NOT_SET_UP };
  }
  return {
    keys,
    review: createReview(store.open(), {
      triage: jevTriager(env.TYPESAFE_API_KEY ?? '', checks),
      // Sign-in codes are kept as an HMAC under the gate's secret (email.md, section 4).
      codeKey: keys.secret,
      ...(now ? { now } : {}),
    }),
  };
}

/** A studio request's host and what it serves, from one host lookup: a client, the studio's own host, or null. */
export async function hostSite(request: Request, review: Review, hosts: HostLookup) {
  const host = hostName(hostOf(request));
  const site = host ? await hosts(host, (h) => review.siteOfHost(h)) : null;
  return host && site ? { host, site } : null;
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
 * The ops a request on a known host may run, or the answer that ends it: on
 * the studio's own host the studio hub's alone (studioOps), for a Studio
 * person signed in there; on a client's host every op in the client's scope.
 * The session is read before any project is looked up (S5), so a caller
 * signed out, or signed in for another client, gets one answer whatever
 * project the request names.
 */
async function opsFor(
  request: Request,
  {
    review,
    keys,
    mailer,
    files,
  }: { review: Review; keys: GateKeys; mailer: Mailer | null; files: Files | null },
  { host, site }: { host: string; site: Client | typeof STUDIO_SITE },
): Promise<Ops | Response> {
  if (site === STUDIO_SITE) {
    const actor = await actorFrom(request, review, studioGate(keys), STUDIO_SITE);
    return actor ? studioOps(review, actor, host, mailer, files) : signedOut(request);
  }
  const client = site.slug;
  const actor = await actorFrom(request, review, { ...keys, client, since: site.createdAt }, { client });
  if (!actor) return signedOut(request);
  const scope = await studioScope(request, review, client);
  // An invite names the client's host from its record, as its links are on it (S9: a codename host too).
  return scope
    ? clientOps({ review, actor, scope, mailer, host: site.host })
    : json(404, { error: 'Not found.' });
}

/** The site's file store from its env, for the studio page to read a build's list; null without a read-write token. */
function siteFiles(env: Record<string, string | undefined>): Files | null {
  const token = env.BLOB_READ_WRITE_TOKEN;
  return isReadWriteToken(token) ? blobFiles(token) : null;
}

/**
 * A studio site's review function: the host's client is the scope, and the
 * gate's client, of every op; the studio's own host has the studio hub's.
 * `mailer` is the studio's, chosen from the env as the gate chooses it
 * (chooseMailer), unless a test gives one or null.
 */
export async function studioHandler(
  request: Request,
  checks: Checks | null,
  hosts: HostLookup,
  mailer: Mailer | null = chooseMailer(process.env),
): Promise<Response> {
  const setup = studioReview(process.env, checks);
  if ('error' in setup) return json(503, { error: setup.error });
  let ops: Ops | Response;
  try {
    const found = await hostSite(request, setup.review, hosts);
    ops = found
      ? await opsFor(request, { ...setup, mailer, files: siteFiles(process.env) }, found)
      : json(404, { error: 'Not found.' });
  } catch (error) {
    console.error('[review]', error);
    return json(503, { error: STORE_DOWN }, { 'retry-after': '30' });
  }
  return ops instanceof Response ? ops : answer(request, ops);
}
