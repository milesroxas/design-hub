/// <reference types="node" />
// The studio site's own pages in `design-hub dev`, so they can be seen and
// used before a studio exists: the studio hub at /_studio/ and each client's
// hub at /_clients/<client>/. They run on a store of their own,
// .design-hub/studio.json, filled on first use with sample clients, projects
// and people, and never on the project's review store or a studio's. Whoever
// runs the dev server is the local Studio person, as on the index.
//
// Their review API is the dev server's own path: the page that asks
// (the request's Referer) says which site it is, the studio's host or a
// client's. Open on the studio hub goes to the client's dev hub, and every
// project opens this project's index, the one project dev has.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { HANDOFF_START } from '../core/prototype.ts';
import type { Person } from '../core/review/model.ts';
import { createReview, type Review } from '../core/review/service.ts';
import { keyOf } from '../core/review/store.ts';
import { API_PATH, handleReview, handleStudioReview } from './api.ts';
import { devMailer, mailUnknown, send, toRequest } from './dev.ts';
import { fileKV } from './file-kv.ts';
import { localStudio } from './local.ts';
import { SHELL, STATE_DIR } from './paths.ts';

const DEV_STUDIO_STORE = join(STATE_DIR, 'studio.json');
const DEV_STUDIO = '/_studio/';
const DEV_CLIENTS = '/_clients/';
/** The host the sample studio names in its links: no request ever reaches it. */
const STUDIO_HOST = 'studio.localhost';

type Sample = {
  slug: string;
  name: string;
  /** Proven: added and open. Otherwise still waiting for its address, as a half-run `client add` leaves it. */
  proven: boolean;
  projects: { slug: string; name: string; built: boolean }[];
  people: { name: string; email: string | null }[];
};

/** What a studio with a little history holds: two open clients with projects and people, and one still being added. */
export const SAMPLE_CLIENTS: Sample[] = [
  {
    slug: 'northwind',
    name: 'Northwind Health',
    proven: true,
    projects: [
      { slug: 'portal', name: 'Patient portal', built: true },
      { slug: 'site', name: 'Marketing site', built: true },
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
    await review.addProject(at, actor, { slug: p.slug, name: p.name });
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
  for (const person of SAMPLE_STUDIO_PEOPLE)
    await review.addStudioPerson(actor, { ...person, kind: 'studio', team: actor.team });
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
  const client = path.startsWith(DEV_CLIENTS) ? path.slice(DEV_CLIENTS.length).split('/')[0] : '';
  return client ? { client } : null;
}

/** Where Open on the studio hub lands in dev: the client's dev hub, or, for a project, this project's index. */
export function devHandoffTarget(form: URLSearchParams): string {
  if (form.get('project')) return '/';
  const client = form.get('client') ?? '';
  return /^[a-z0-9-]+$/.test(client) ? `${DEV_CLIENTS}${client}/` : DEV_STUDIO;
}

/** A page of the studio site's, its script served from the shell like the index's. */
const page = (file: string, script: string) =>
  readFileSync(join(SHELL, 'studio', file), 'utf8').replace(/src="\.\/[\w.]+"/, `src="/studio/${script}"`);

export function devStudio(): Plugin {
  return {
    name: 'dev-studio',
    apply: 'serve',
    configureServer(server) {
      const kv = fileKV(DEV_STUDIO_STORE);
      const review = createReview(kv);
      const actor = localStudio();
      const mailer = devMailer(review);
      // The local Studio person is among the studio's people, so Studio people lists them.
      const ready = kv
        .hset(keyOf('studio', 'people'), actor.id, JSON.stringify(actor))
        .then(() => seedDevStudio(review, actor))
        // A sample that does not go in leaves the pages emptier, never the dev server down.
        .catch((error: unknown) => console.error('design-hub: the dev studio samples did not load:', error));

      // The API first: a request from one of these pages is the studio site's; any other goes on to the project's.
      server.middlewares.use(API_PATH, (req, res, next) => {
        const site = devSiteOf(req.headers.referer);
        if (!site) return next();
        ready
          .then(() => toRequest(req))
          .then((request) =>
            'studio' in site
              ? handleStudioReview(request, { review, actor, host: STUDIO_HOST, mailer })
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
        // A project's row on a client's dev hub opens this project's index: dev has no other.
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
