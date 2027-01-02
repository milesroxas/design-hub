// The Mac door (M15): `/api/mac`, on the studio's own host only, the one
// way a Mac reaches the studio. It takes a Mac token (`Authorization:
// Bearer`) and never reads a cookie, so a page cannot ride a Mac's access.
// `devices.start` and `devices.collect` take no token (`join` asking to come
// in, then collecting its token with its secret); `whoami` and the ops of a
// linked project's commands (`comments`, `people`, `project link` with
// `projects.create` and `projects.repo`, `project rename` with
// `projects.rename`, `work` with `projects.get`, `project
// new` and `drop` with `projects.plan` and `requests.*`) take one. `builds.ready`,
// `builds.start` and `builds.finish` are `share`'s: `builds.ready` answers
// the live build, who shared it, its commit and the project's repo, for the
// Mac's git check (M18) before it builds; then the site checks the
// files and the budget and starts the build (core/review/shares.ts), makes
// one upload permit per file, and once the Mac has uploaded, checks the file
// store holds the build as listed, claims the swap and moves the pointer.
// `github.pending` and `github.done` are `github run`'s, and the owner's Mac
// alone passes them (githubOp). Each of those runs as the person the token belongs to, through the same
// service method the panel and `/api/review` call, so the service's own
// scope and owner-only checks decide, in the client and project the request
// names, checked against the store as the studio hub checks a client. Nothing
// here approves a Mac, reads or changes another person's Macs, the studio's
// access default, or any of the studio's own people but to list them: that
// is the browser's door, `/api/review` and the /connect page, behind the
// session cookie, so a stolen token can never mint another (M15). Every
// answer is JSON, never cached, and says the range of API numbers the site
// serves (M14); every request says the CLI's.
import { type Files, filePath } from '../core/files.ts';
import { isProjectSlug } from '../core/prototype.ts';
import {
  type Client,
  MAC_APIS,
  NOT_THE_STUDIO,
  type Person,
  type Project,
  repoName,
  type Scope,
  STUDIO_SITE,
  showCode,
  UNKNOWN_OP,
} from '../core/review/model.ts';
import { hasAudiences } from '../core/review/policy.ts';
import { NO_PROJECT, type Review, ReviewError } from '../core/review/service.ts';
import {
  hostSite,
  peopleCommand,
  prototypeOf,
  readJson,
  STATUS,
  shownTo,
  str,
  studioReview,
  visible,
} from './api.ts';
import { blobFiles, blobPermits, isReadWriteToken, type Permits } from './blob.ts';
import type { HostLookup } from './hosts.ts';
import { chooseMailer, type Mailer } from './mailer.ts';

const STORE_DOWN = 'The studio did not answer. Try again in a minute.';
/** The most a Mac call's body holds: a share's file list, two thousand paths, fits well inside. */
const MAC_BODY_BYTES = 1024 * 1024;

/** The studio's file store and its permits, which a share needs: from the site's read-write token. */
export type ShareSite = { files: Files; permits: Permits };

/** The site's file store for shares, from its env; null without a read-write token, which a share then says. */
function shareSite(env: Record<string, string | undefined>): ShareSite | null {
  const token = env.BLOB_READ_WRITE_TOKEN;
  return isReadWriteToken(token) ? { files: blobFiles(token), permits: blobPermits(token) } : null;
}

/** What a share is told when the site has no file store token (findings, section 5). */
const NO_FILE_STORE = {
  error: 'The studio cannot take a share: its site has no BLOB_READ_WRITE_TOKEN.',
  code: 'no_file_store',
  fix: 'Ask the studio’s owner to connect the studio’s file store to its Vercel project, then run design-hub studio deploy.',
};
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
  `A Mac cannot add or change the studio’s own people. The owner does that under Team on ${host}.`;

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
  /** The file store and permits a share needs; the door answers a share before it runs without them. */
  share: ShareSite | null;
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

/** What a project op answers of the project: its slug, name and repo (`<owner>/<name>`, or null). */
const projectShown = (p: Project) => ({
  slug: p.slug,
  name: p.name,
  repo: p.repo ? repoName(p.repo) : null,
});

/**
 * A new project of the client, with its repo when `repo` names one, or the
 * one it has by that slug, as it is (`projects.repo` sets a kept one's
 * repo), with the client's host for its address.
 */
async function createProject({ review, actor, client, body }: At) {
  const slug = body.project;
  const kept = isProjectSlug(slug) ? await review.projectOf({ client: client.slug, project: slug }) : null;
  const made =
    kept ??
    (await review.addProject({ client: client.slug }, actor, {
      slug,
      name: body.name ?? slug,
      repo: body.repo ?? null,
    }));
  return { project: projectShown(made), record: kept ? 'kept' : 'created', host: client.host };
}

/** A project's repo set, kept, changed or cleared, by the service's rule (setRepo). */
async function projectRepo({ review, actor, scope, body }: At) {
  const done = await review.setRepo(scope, actor, body.repo);
  return { project: projectShown(done.project), record: done.record };
}

/** A project's name changed, its slug and address kept (renameProject). */
async function projectRename({ review, actor, client, scope, body }: At) {
  const done = await review.renameProject(scope, actor, body.name);
  return { project: projectShown(done.project), record: done.record, host: client.host };
}

const people = (op: string) => (at: At) => clientPeople(op, at);

/**
 * A share's start: the service checks the files, spends the budget and
 * starts the build; then one permit per file, for that file's path in the
 * new build, with the type the service gave it from its path. Answers the
 * build, the build live now, the permits and the client's host.
 */
async function startShare({ review, actor, client, scope, body, share }: At) {
  const site = share as ShareSite;
  const started = await review.startShare(scope, actor, body.files, body.expected);
  const permits = await Promise.all(
    started.files.map(async (f) => {
      const path = filePath(scope, started.build, f.path.split('/'));
      const token = await site.permits({ pathname: path, size: f.size, type: f.type, until: started.until });
      return { file: f.path, path, token, type: f.type };
    }),
  );
  return {
    build: started.build,
    expected: started.expected,
    permits,
    until: new Date(started.until).toISOString(),
    host: client.host,
  };
}

/** A share's finish: the service checks the file store holds it, claims the swap, moves the pointer and prunes. */
const finishShare = ({ review, actor, scope, body, share }: At) =>
  review.finishShare(
    scope,
    actor,
    {
      build: body.build,
      expected: body.expected,
      commit: body.commit,
      files: body.files,
      replace: body.replace,
    },
    (share as ShareSite).files,
  );

/** What a share reads before it builds: the live build, who shared it and from which commit, the project's repo, and the presentations with a link of their own. */
async function readyShare({ review, actor, scope }: At) {
  const ready = await review.readyShare(scope, actor);
  return {
    build: ready.build,
    shared: ready.shared,
    repo: ready.repo ? repoName(ready.repo) : null,
    repoBy: ready.repo?.by?.name ?? null,
    decks: await review.deckLinks(scope, actor),
  };
}

/** Who sees some of the project's prototypes, with the client (null for the studio's own projects), and who shared the project last. */
async function seeDecks({ review, actor, scope, body, client }: At) {
  const who = await review.whoSees(scope, actor, body.prototypes);
  const project = (await review.projectOf(scope)) as Project;
  const last = project.shared;
  return {
    who,
    client: hasAudiences(scope) ? client.name : null,
    host: client.host,
    name: project.name,
    repo: project.repo !== null,
    shared: last ? { by: last.by.name, at: last.at, mine: last.by.id === actor.id } : null,
  };
}

/**
 * The ops of a linked project's commands. Each names `client`, and all but
 * CLIENT_OPS a `project` of it; each runs as the token's person.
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
  'comment.add': async ({ review, actor, scope, body }) => ({
    comment: await review.add(scope, actor, {
      body: body.body,
      anchor: body.anchor,
      states: body.states,
      audience: body.audience,
    }),
  }),
  'comment.reply': async ({ review, actor, scope, body }) => ({
    comment: await review.reply(scope, actor, {
      prototype: prototypeOf(body.prototype),
      thread: str(body.thread),
      body: body.body,
    }),
  }),
  'comment.edit': async ({ review, actor, scope, body }) => ({
    comment: await review.edit(scope, actor, {
      prototype: prototypeOf(body.prototype),
      id: str(body.id),
      body: body.body,
    }),
  }),
  'comment.remove': async ({ review, actor, scope, body }) => ({
    removed: await review.remove(scope, actor, {
      prototype: prototypeOf(body.prototype),
      id: str(body.id),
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
  // With usernames for the owner's own Mac alone (shownTo).
  'people.list': async ({ review, actor, client }) => ({
    people: (await review.listPeople({ client: client.slug }, actor)).map(await shownTo(review, actor)),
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
  'projects.repo': projectRepo,
  'projects.rename': projectRename,
  // New project (`project new`): what this person may do, then a request to the owner or the project made.
  'projects.plan': async ({ review, actor, scope, body }) =>
    review.newProjectPlan(scope, actor, { name: body.name, project: body.project, request: body.request }),
  'requests.add': async ({ review, actor, scope, body }) => ({
    request: await review.fileRequest(scope, actor, body.name),
  }),
  'requests.remove': async ({ review, actor, scope, body }) => ({
    request: await review.removeRequest(scope, actor, body.id),
  }),
  // What `work` needs to get the project onto a Mac: its repo, and the studio's GitHub home to say who gives access.
  // placeOf found the project already.
  'projects.get': async ({ review, actor, scope }) => ({
    project: projectShown((await review.projectOf(scope)) as Project),
    home: await review.githubHomeOf(actor),
  }),
  // Who sees a presentation, and the prototypes on its slides (core/review/decks.ts).
  'decks.see': seeDecks,
  'decks.set': async ({ review, actor, scope, body, client }) => ({
    who: await review.setWhoSees(scope, actor, {
      prototype: body.prototype,
      for: body.for,
      password: body.password,
    }),
    host: client.host,
  }),
  'builds.ready': readyShare,
  'builds.start': startShare,
  'builds.finish': finishShare,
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

/** The ops that name a client alone: they make a project, or ask for one. */
const CLIENT_OPS = new Set(['projects.create', 'projects.plan', 'requests.add', 'requests.remove']);

/** A linked project's op: an op it has, a token that holds, then the place the request names. */
async function projectOp(review: Review, request: Request, body: Record<string, unknown>, site: Site) {
  const name = str(body.op);
  const run = Object.hasOwn(PROJECT_OPS, name) ? PROJECT_OPS[name] : null;
  if (!run) return json(400, { error: UNKNOWN_OP });
  const held = await review.deviceActor(tokenOf(request));
  if (!held) return json(401, { error: NOT_LET_IN });
  if (name.startsWith('builds.') && !site.share) return json(503, NO_FILE_STORE);
  const actor = held.person;
  const place = await placeOf(review, actor, body, CLIENT_OPS.has(name));
  return json(200, (await run({ review, actor, ...place, body, ...site })) as Record<string, unknown>);
}

/** What the site gives every op: its own host, its mailer, and its file store for shares. */
type Site = { host: string; mailer: Mailer | null; share: ShareSite | null };

/** The ops a Mac runs before it holds a token, and `whoami`, each behind its own rate limit. */
const MAC_OPS: Record<
  string,
  {
    limit: 'join' | 'mac';
    run: (review: Review, request: Request, body: Record<string, unknown>) => Promise<Response>;
  }
> = {
  'devices.start': {
    limit: 'join',
    run: async (review, _request, body) => {
      const studio = await review.studioId();
      if (!studio) return json(503, { error: 'This studio is not set up yet.' });
      const started = await review.startDevice(body.name);
      return json(200, { ...started, code: showCode(started.code), studio });
    },
  },
  'devices.collect': {
    limit: 'mac',
    run: async (review, _request, body) => {
      // `earlier`: the token this Mac already holds for this studio, whose row the new one replaces.
      // `github`: the username `gh` on the Mac reports, kept for a person who has none.
      const collected = await review.collectDevice(body.secret, body.earlier, body.github);
      if (!collected) return json(404, { error: 'This code no longer works. Run design-hub join again.' });
      return json(collected.state === 'waiting' ? 202 : 200, collected);
    },
  },
  whoami: {
    limit: 'mac',
    run: async (review, request) => {
      const held = await review.deviceActor(tokenOf(request));
      if (!held) return json(401, { error: NOT_LET_IN });
      const { person, device } = held;
      return json(200, {
        person: { id: person.id, name: person.name },
        role: await review.role(person),
        mac: { id: device.id, name: device.name, lastUsedAt: device.lastUsedAt },
      });
    },
  },
  'github.pending': { limit: 'mac', run: (review, request, body) => githubOp(review, request, body) },
  'github.done': { limit: 'mac', run: (review, request, body) => githubOp(review, request, body) },
};

async function op(
  review: Review,
  request: Request,
  body: Record<string, unknown>,
  from: MacFrom,
  site: Site,
) {
  const mac = typeof body.op === 'string' && Object.hasOwn(MAC_OPS, body.op) ? MAC_OPS[body.op] : null;
  if (!mac) return projectOp(review, request, body, site);
  if (!(await within(review, mac.limit, from))) return tooMany();
  return mac.run(review, request, body);
}

/** What a Mac other than the owner's is told when it asks for the GitHub changes. */
const NOT_OWNER = {
  error: 'Only the studio’s owner runs its GitHub changes.',
  code: 'not_owner',
  fix: 'Nothing to do on this Mac: they run on the owner’s Mac.',
};

/**
 * The GitHub changes (M6): the one place a Mac reaches something
 * owner-only, so it has a check of its own, narrower than the owner-only
 * ops of the browser's door: the token holds, and its person is the owner
 * the store names. While no owner is set, no Mac passes. Nothing else a Mac
 * calls is owner-only (M15): no Mac approves a Mac or adds a studio person.
 */
async function githubOp(review: Review, request: Request, body: Record<string, unknown>) {
  const held = await review.deviceActor(tokenOf(request));
  if (!held) return json(401, { error: NOT_LET_IN });
  const actor = held.person;
  if ((await review.owner(actor)) !== actor.id) return json(403, NOT_OWNER);
  if (body.op === 'github.done')
    return json(200, { done: await review.githubDone(actor, body.ids, body.invited) });
  return json(200, await review.githubPending(actor));
}

/**
 * A studio site's `/api/mac` (api/mac.ts): the studio's own host only, any
 * other host the plain 404. `from` is the caller's network address, from
 * the platform (ipAddress on Vercel), for the caps; `now` the service's
 * clock, which tests move; `mailer` the studio's, for a new person's invite,
 * chosen from the env as the review function chooses it; `share` its file
 * store and permits, from the env's read-write token.
 */
export async function macHandler(
  request: Request,
  hosts: HostLookup,
  from: MacFrom = {},
  now?: () => Date,
  mailer: Mailer | null = chooseMailer(process.env),
  share: ShareSite | null = shareSite(process.env),
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Send a POST.' }, { allow: 'POST' });
  const setup = studioReview(process.env, null, now);
  if ('error' in setup) return json(503, { error: setup.error });
  return macDoor(request, setup.review, hosts, from, mailer, share);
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
  share: ShareSite | null = null,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Send a POST.' }, { allow: 'POST' });
  const body = await readJson(request, MAC_BODY_BYTES);
  if (!body) return json(400, { error: 'Send a JSON object.' });
  const mismatch = apiMismatch(body.api);
  if (mismatch) return mismatch;
  try {
    const found = await hostSite(request, review, hosts);
    if (found?.site !== STUDIO_SITE) return json(404, { error: NOT_THE_STUDIO });
    return await op(review, request, body, from, { host: found.host, mailer, share });
  } catch (error) {
    return failed(error);
  }
}

/** A refusal as the service said it, with its reason by name (`code`) and fix; anything else is the studio down. */
function failed(error: unknown): Response {
  if (error instanceof ReviewError)
    return json(STATUS[error.code], {
      error: error.message,
      ...(error.said.reason ? { code: error.said.reason } : {}),
      ...(error.problems.length ? { problems: error.problems } : {}),
      ...(error.said.fix ? { fix: error.said.fix } : {}),
    });
  console.error('[mac]', error instanceof Error ? error.message : 'unknown error');
  return json(503, { error: STORE_DOWN, code: 'studio_down' }, { 'retry-after': '30' });
}
