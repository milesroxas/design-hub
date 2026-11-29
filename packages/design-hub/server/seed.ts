/// <reference types="node" />
// A studio set up by hand, until `client add`, `project link` and `share`
// exist (studios.md, slice 5): clients and their hosts, a project each with a
// build uploaded and its pointer set, and a first sign-in link per client for
// a Client person and for Studio. A studio folder's `seed.mjs` calls
// `seedFolder`, which reads that folder's ignored `.env` and its `studio.json`.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { type Files, filePath, typeOf } from '../core/files.ts';
import type { Person, Scope } from '../core/review/model.ts';
import { createReview, type Review } from '../core/review/service.ts';
import { blobFiles } from './blob.ts';
import { readEnv } from './env.ts';
import { localStudio } from './local.ts';
import { type MarkedStudio, mustBeOwnDatabase } from './mark.ts';
import { storeConfig, upstashKV } from './upstash.ts';

/** What to set up: the studio's apex, the one Studio person, and each client with one person and one project. */
export type SeedPlan = {
  apex: string;
  studio: { name: string; team: string };
  clients: {
    slug: string;
    name: string;
    /** `<slug>.<apex>` unless a codename is given. */
    host?: string;
    person: { name: string; team: string };
    /** `dist` is the project built with base `/<slug>/`, relative to the studio folder. */
    project: { slug: string; name: string; dist: string };
  }[];
};

export type Seeded = {
  client: string;
  host: string;
  project: string;
  build: string;
  /** One-time sign-in links on the client's host: one for its Client person, one for Studio. */
  links: { client: string; studio: string };
};

/** Every file under `dir`, as paths relative to it with `/` between segments. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => statSync(join(dir, f)).isFile())
    .map((f) => f.split(sep).join('/'))
    .sort();
}

/** A new build id: random, so one never comes back for the life of the store. */
export const newBuildId = () => randomBytes(10).toString('hex');

/**
 * Uploads every file of a built project under a new build id, then points
 * the project at it: the pointer moves only once every file is up, so a
 * half-finished upload is never served. Returns the build id.
 */
export async function publishBuild(
  { review, files, actor }: { review: Review; files: Files; actor: Person },
  scope: Scope,
  dist: string,
  build = newBuildId(),
): Promise<string> {
  for (const file of filesUnder(dist)) {
    const body = new Uint8Array(readFileSync(join(dist, file)));
    await files.put(filePath(scope, build, file.split('/')), body, typeOf(file));
  }
  await review.setBuild(scope, actor, build);
  return build;
}

/** Sets up every client in `plan`, from the studio folder `dir` (each `dist` is relative to it). */
export async function seedStudio(
  deps: { review: Review; files: Files; actor: Person },
  plan: SeedPlan,
  dir: string,
): Promise<Seeded[]> {
  const { review, actor } = deps;
  let studio: Person | null = null;
  const seeded: Seeded[] = [];
  for (const c of plan.clients) {
    const client = await review.addClient(actor, {
      slug: c.slug,
      name: c.name,
      host: c.host ?? `${c.slug}.${plan.apex}`,
    });
    const scope = { client: client.slug, project: c.project.slug };
    await review.addProject({ client: client.slug }, actor, { slug: c.project.slug, name: c.project.name });
    const build = await publishBuild(deps, scope, resolve(dir, c.project.dist));
    const person = await review.addPerson({ client: client.slug }, actor, c.person);
    // One Studio person for the studio; a link signs in one device on one host, so one link per client.
    const studioLink: { person: Person; token: string } = studio
      ? await review.newLink({ client: client.slug }, actor, studio.id)
      : await review.addPerson({ client: client.slug }, actor, { ...plan.studio, kind: 'studio' });
    studio = studioLink.person;
    const at = (token: string) => `https://${client.host}/invite/${token}`;
    seeded.push({
      client: client.slug,
      host: client.host,
      project: `/${c.project.slug}/`,
      build,
      links: { client: at(person.token), studio: at(studioLink.token) },
    });
  }
  return seeded;
}

/**
 * The seed a studio folder runs: its `.env` (the store's URL and token, the
 * Blob store's read-write token), its `studio.json` (the apex, and the id
 * its database must be marked with), and `plan`. Whoever holds those
 * credentials can already do anything to the studio, so it acts as Studio,
 * as the CLI does; but only on this studio's own database (mark.ts), checked
 * before anything is written.
 */
export async function seedFolder(dir: string, plan: Omit<SeedPlan, 'apex'>): Promise<Seeded[]> {
  const env = readEnv(dir);
  const store = storeConfig(env);
  if (!store) throw new Error('No review store in .env: KV_REST_API_URL and KV_REST_API_TOKEN.');
  if (!env.BLOB_READ_WRITE_TOKEN) throw new Error('No Blob store in .env: BLOB_READ_WRITE_TOKEN.');
  const config = JSON.parse(readFileSync(join(dir, 'studio.json'), 'utf8')) as MarkedStudio['config'] & {
    apex: string;
  };
  const kv = upstashKV(store);
  await mustBeOwnDatabase(kv, { dir, config });
  const deps = {
    review: createReview(kv),
    files: blobFiles(env.BLOB_READ_WRITE_TOKEN),
    actor: localStudio('seed', 'Seed'),
  };
  return seedStudio(deps, { ...plan, apex: config.apex }, dir);
}
