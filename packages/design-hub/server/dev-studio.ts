/// <reference types="node" />
// The studio site's own pages in `design-hub dev`, so they can be seen and
// used before a studio exists: the studio hub at /_studio/ and each client's
// hub at /_clients/<client>/. They run on a store of their own,
// .design-hub/dev-studio.json, filled on first use with sample clients, projects
// and people, and never on the project's review store or a studio's. Whoever
// runs the dev server is the local Studio person, as on the index.
//
// Their review API is the dev server's own path: the page that asks
// (the request's Referer) says which site it is, the studio's host or a
// client's. Open on the studio hub goes to the client's dev hub, and every
// project there is this project, the one project dev has, served below
// /_clients/<client>/<project>/ as a studio serves a build below a client's
// host (`devBase`). The project's own pages stay at / too.
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import type { Files } from '../core/files.ts';
import { HANDOFF_START, INDEX_FILE } from '../core/prototype.ts';
import { GATE_LOGO } from '../core/review/brand.ts';
import { EVERYONE } from '../core/review/devices.ts';
import { KEY_HOLDER, LOCAL_CLIENT, type Person } from '../core/review/model.ts';
import { createReview, type Review } from '../core/review/service.ts';
import { type KV, keyOf } from '../core/review/store.ts';
import { API_PATH, handleReview, handleStudioReview } from './api.ts';
import { devMailer, mailUnknown, send, toRequest } from './dev.ts';
import { fileKV } from './file-kv.ts';
import { indexSource } from './listed.ts';
import { localStudio } from './local.ts';
import { PACKAGE, PROTOTYPES, SHELL, STATE_DIR } from './paths.ts';

/**
 * The dev studio's store in a project's state folder. 0.15.0 and 0.16.0 kept
 * it in studio.json, the file `project link` writes and commits: a linked
 * project's dev server then failed on the link, and an unlinked project
 * committed the samples. A store found there moves here; a link stays.
 */
export function devStudioStore(stateDir: string): string {
  const file = join(stateDir, 'dev-studio.json');
  const old = join(stateDir, 'studio.json');
  if (!existsSync(file) && existsSync(old)) {
    try {
      const data = JSON.parse(readFileSync(old, 'utf8')) as unknown;
      if (data && typeof data === 'object' && 'hashes' in data && 'sets' in data) renameSync(old, file);
    } catch {
      // Not JSON: not a store this package wrote, so it is left as it is.
    }
  }
  return file;
}
/**
 * The dev studio's stand-in file store: every sample project is this project,
 * so each build's `_p/index.json` is this project's prototypes, read fresh.
 * It holds nothing else, and writes nothing.
 */
const devFiles: Files = {
  async get(path) {
    if (!path.endsWith(`/${INDEX_FILE}`)) return null;
    const body = new TextEncoder().encode(indexSource(PROTOTYPES));
    return { body: body as Uint8Array<ArrayBuffer>, type: 'application/json' };
  },
  put: async () => {},
  list: async () => [],
  sizes: async () => new Map(),
  remove: async () => {},
};

const DEV_STUDIO = '/_studio/';
const DEV_CLIENTS = '/_clients/';
/** The host the sample studio names in its links: no request ever reaches it. */
const STUDIO_HOST = 'studio.localhost';

type Sample = {
  slug: string;
  name: string;
  /** Proven: added and open. Otherwise still waiting for its address, as a half-run `client add` leaves it. */
  proven: boolean;
  projects: { slug: string; name: string; built: boolean; repo?: string }[];
  people: { name: string; email: string | null }[];
};

/** What a studio with a little history holds: two open clients with projects and people, one still being added, and its internal space. */
export const SAMPLE_CLIENTS: Sample[] = [
  {
    slug: 'northwind',
    name: 'Northwind Health',
    proven: true,
    projects: [
      { slug: 'portal', name: 'Patient portal', built: true, repo: 'studio-example/portal' },
      { slug: 'site', name: 'Marketing site', built: true, repo: 'studio-example/site' },
      { slug: 'brand', name: 'Brand refresh', built: false },
    ],
    people: [
      { name: 'Priya Shah', email: 'priya@northwind.example' },
      { name: 'Tom Reyes', email: null },
    ],
  },
  {
    slug: 'acme',
    name: 'Acme Freight',
    proven: true,
    projects: [{ slug: 'driver-app', name: 'Driver app', built: true }],
    people: [{ name: 'Sam Ortiz', email: 'sam@acme.example' }],
  },
  { slug: 'harbor', name: 'Harbor Bank', proven: false, projects: [], people: [] },
  // The studio's own space (internal.md): the page lists it as Internal, apart from the clients.
  {
    slug: 'internal',
    name: 'Internal',
    proven: true,
    projects: [
      { slug: 'studio-site', name: 'Studio site', built: true, repo: 'studio-example/internal-studio-site' },
      { slug: 'kit', name: 'Shared kit', built: false },
    ],
    people: [],
  },
];

export const SAMPLE_STUDIO_PEOPLE = [{ name: 'Dana Lee', email: 'dana@studio.example' }];

/** A build id for a sample project: the store asks only that one was started before it goes live. */
const sampleBuild = (client: string, project: string) =>
  `dev${client}${project}0000000000000000`.replace(/[^a-z0-9]/g, '').slice(0, 64);

async function seedClient(review: Review, actor: Person, c: Sample): Promise<void> {
  await review.addClient(actor, { slug: c.slug, name: c.name, host: `${c.slug}.localhost` });
  if (!c.proven) return;
  const at = { client: c.slug };
  await review.endProof(at, actor);
  for (const p of c.projects) {
    await review.addProject(at, actor, { slug: p.slug, name: p.name, repo: p.repo ?? null });
    if (!p.built) continue;
    const scope = { ...at, project: p.slug };
    const build = sampleBuild(c.slug, p.slug);
    await review.startBuild(scope, actor, build);
    await review.setBuild(scope, actor, build);
  }
  for (const person of c.people) await review.addPerson(at, actor, { ...person, kind: 'client' });
}

/** Fills an empty dev studio store with the samples; a store that has a client already is left as it is. */
export async function seedDevStudio(review: Review, actor: Person): Promise<void> {
  if ((await review.listClients(actor)).length) return;
  for (const c of SAMPLE_CLIENTS) await seedClient(review, actor, c);
  const asks: Person[] = [];
  for (const person of SAMPLE_STUDIO_PEOPLE)
    asks.push(await review.addStudioPerson(actor, { ...person, kind: 'studio', team: actor.team }));
  // A project Dana asked for, waiting for the owner's Create it (M5).
  await review.fileRequest({ client: SAMPLE_CLIENTS[0].slug }, asks[0], 'Rebrand');
  // The studio's GitHub home, as the studio folder's `github home` sets it: its repos above are in it, so a
  // studio person with a username waits for access.
  await review.setGithubHome({ ...actor, id: KEY_HOLDER }, SAMPLE_GITHUB_HOME);
}

/** The sample studio's GitHub home, a personal account: nothing in dev reaches GitHub. */
const SAMPLE_GITHUB_HOME = { login: 'studio-example', kind: 'user', create: false, team: null };

const DAY = 86_400_000;
/** When each sample project was last shared, in days before now, and by which of the studio's people (0 is whoever runs dev). */
const SAMPLE_SHARES: Record<string, { days: number; by: number }> = {
  'northwind/portal': { days: 2, by: 1 },
  'northwind/site': { days: 0, by: 0 },
  'acme/driver-app': { days: 19, by: 1 },
};
/** The Macs the sample people work from, by the same index. */
const SAMPLE_MACS: { name: string; of: number; github?: string }[] = [
  { name: 'MacBook Pro', of: 0 },
  { name: 'Studio Mac mini', of: 0 },
  // The username gh reports on Dana's Mac when it joins, as `join` sends it.
  { name: 'Dana’s MacBook Air', of: 1, github: 'dana-lee' },
];

/**
 * What a studio in use shows and a fresh sample lacks: who shared each
 * project and when, and a Mac or two under each person. Written once, on a
 * store that has neither, so a store seeded by an earlier version gains them.
 */
async function seedDevWork(kv: KV, review: Review, actor: Person): Promise<void> {
  const others = (await review.listPeople('studio', actor)).filter((p) => p.id !== actor.id && !p.revokedAt);
  const people = [actor, ...others];
  const who = (i: number) => people[i] ?? actor;
  for (const [at, { days, by }] of Object.entries(SAMPLE_SHARES)) {
    const [client, slug] = at.split('/');
    const key = keyOf({ client }, 'projects');
    const stored = await kv.hget(key, slug);
    const project = stored ? (JSON.parse(stored) as { build: string | null; shared?: unknown }) : null;
    if (!project?.build || project.shared) continue;
    const { id, name, team } = who(by);
    const shared = {
      by: { id, name, team },
      commit: null,
      at: new Date(Date.now() - days * DAY).toISOString(),
    };
    await kv.hset(key, slug, JSON.stringify({ ...project, shared }));
  }
  if ((await review.listDevices(actor, EVERYONE)).length) return;
  for (const mac of SAMPLE_MACS) {
    const { code, secret } = await review.startDevice(mac.name);
    await review.approveDevice(who(mac.of), code);
    await review.collectDevice(secret, undefined, mac.github);
  }
}

/** Which dev site a page is: the studio's host, a client's (by slug), or neither (the project's own pages). */
export function devSiteOf(page: string | undefined): { studio: true } | { client: string } | null {
  if (!page) return null;
  let path: string;
  try {
    path = new URL(page).pathname;
  } catch {
    return null;
  }
  if (path.startsWith(DEV_STUDIO)) return { studio: true };
  // A client's hub is the folder itself; anything below it is a project's page, which asks the project's own API.
  const below = path.startsWith(DEV_CLIENTS) ? path.slice(DEV_CLIENTS.length).split('/') : [];
  return below.length === 2 && below[0] ? { client: below[0] } : null;
}

const SLUG = /^[a-z0-9-]+$/;
const DEV_PROJECT = /^\/_clients\/[a-z0-9-]+\/[a-z0-9-]+(\/.*)?$/;

/**
 * A request below a project's dev base, as the path the project's pages are
 * served at: /_clients/acme/portal/sample-list/ is /sample-list/. Without the
 * base's closing slash it is a redirect to it; any other request is null.
 */
export function devProjectPath(url: string): { path: string } | { redirect: string } | null {
  const [pathname, search = ''] = url.split('?');
  const rest = pathname.match(DEV_PROJECT)?.[1];
  if (rest === undefined) return pathname.match(DEV_PROJECT) ? { redirect: `${pathname}/` } : null;
  return { path: search ? `${rest}?${search}` : rest };
}

/** Run in the page before any module: the base this page is under, the project's dev base or `/`. */
const BASE_SCRIPT =
  'globalThis.__HUB_BASE__=(location.pathname.match(/^\\/_clients\\/[a-z0-9-]+\\/[a-z0-9-]+\\//)||["/"])[0]';

/**
 * In dev the project is served at `/` and below every
 * /_clients/<client>/<project>/, so its base is the page's, read when the
 * page loads, where a build's is settled by Vite. First among the plugins:
 * the paths below a base reach every other one as the project's own.
 */
export function devBase(root: string): Plugin {
  return {
    name: 'dev-base',
    apply: 'serve',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const to = devProjectPath(req.url ?? '/');
        if (to && 'redirect' in to) {
          res.statusCode = 302;
          res.setHeader('location', to.redirect);
          res.end();
          return;
        }
        if (to) req.url = to.path;
        next();
      });
    },
    transform(code, id) {
      const ours = (id.startsWith(PACKAGE) || id.startsWith(root)) && !id.includes('/.vite/');
      if (!ours || !code.includes('import.meta.env.BASE_URL')) return null;
      // A worker has no page, so no base of its own: it is at the root.
      return {
        code: code.replaceAll('import.meta.env.BASE_URL', '(globalThis.__HUB_BASE__ ?? "/")'),
        map: null,
      };
    },
    transformIndexHtml: () => [{ tag: 'script', children: BASE_SCRIPT, injectTo: 'head-prepend' }],
  };
}

/** Where Open on the studio hub lands in dev: the client's dev hub, or, for a project, its index below the client's. */
export function devHandoffTarget(form: URLSearchParams): string {
  const client = form.get('client') ?? '';
  const project = form.get('project') ?? '';
  const prototype = form.get('prototype') ?? '';
  if (!SLUG.test(client)) return DEV_STUDIO;
  if (!SLUG.test(project)) return `${DEV_CLIENTS}${client}/`;
  return SLUG.test(prototype)
    ? `${DEV_CLIENTS}${client}/${project}/${prototype}/`
    : `${DEV_CLIENTS}${client}/${project}/`;
}

/** A page of the studio site's, its script served from the shell like the index's. */
const page = (file: string, script: string) =>
  readFileSync(join(SHELL, 'studio', file), 'utf8').replace(/src="\.\/[\w.]+"/, `src="/studio/${script}"`);

export function devStudio(): Plugin {
  return {
    name: 'dev-studio',
    apply: 'serve',
    configureServer(server) {
      const kv = fileKV(devStudioStore(STATE_DIR));
      const review = createReview(kv);
      const actor = localStudio();
      const mailer = devMailer(review);
      // The local Studio person is among the studio's people, so Studio people lists them.
      const ready = kv
        .hset(keyOf('studio', 'people'), actor.id, JSON.stringify(actor))
        // And the studio's owner, as `studio deploy` makes whoever runs it: the GitHub side answers no one while none is set.
        .then(() => review.setOwner(actor, actor.id))
        .then(() => seedDevStudio(review, actor))
        .then(() => seedDevWork(kv, review, actor))
        // A sample that does not go in leaves the pages emptier, never the dev server down.
        .catch((error: unknown) => console.error('design-hub: the dev studio samples did not load:', error));

      // The local Studio person as the store holds them now, so a name changed on Settings reads back.
      const me = async () => (await review.person({ client: LOCAL_CLIENT }, actor.id)) ?? actor;

      // The API first: a request from one of these pages is the studio site's; any other goes on to the project's.
      server.middlewares.use(API_PATH, (req, res, next) => {
        const site = devSiteOf(req.headers.referer);
        if (!site) return next();
        ready
          .then(() => Promise.all([toRequest(req), me()]))
          .then(([request, actor]) =>
            'studio' in site
              ? handleStudioReview(request, { review, actor, host: STUDIO_HOST, mailer, files: devFiles })
              : handleReview(request, {
                  review,
                  actor,
                  scope: { client: site.client },
                  mailer,
                  host: `${site.client}.localhost`,
                  mailUnknown: mailUnknown(),
                }),
          )
          .then((response) => send(res, response))
          .catch(next);
      });

      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://dev');
        const path = url.pathname;
        // The studio's logo, as the gate serves it on every host.
        if (path === GATE_LOGO) {
          ready
            .then(() => review.logo())
            .then((logo) => {
              res.statusCode = logo ? 200 : 404;
              res.setHeader('cache-control', 'no-cache');
              if (logo) res.setHeader('content-type', logo.type);
              res.end(logo ? Buffer.from(logo.bytes) : 'Not found.');
            })
            .catch(next);
          return;
        }
        if (path === HANDOFF_START && req.method === 'POST') {
          toRequest(req)
            .then((request) => request.text())
            .then((form) => {
              res.statusCode = 303;
              res.setHeader('location', devHandoffTarget(new URLSearchParams(form)));
              res.end();
            })
            .catch(next);
          return;
        }
        const html =
          path === DEV_STUDIO
            ? page('studio.html', 'studio.tsx')
            : /^\/_clients\/[a-z0-9-]+\/$/.test(path)
              ? page('index.html', 'main.tsx')
              : null;
        // Anything else below /_clients/ names no client's hub and no project: back to the project's index.
        if (html === null && path.startsWith(DEV_CLIENTS)) {
          res.statusCode = 302;
          res.setHeader('location', '/');
          res.end();
          return;
        }
        if (html === null) return next();
        server
          .transformIndexHtml(req.url ?? path, html)
          .then((out) => {
            res.setHeader('content-type', 'text/html; charset=utf-8');
            res.end(out);
          })
          .catch(next);
      });
    },
  };
}
