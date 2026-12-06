/// <reference types="node" />
// Where a project sits in a studio. `.design-hub/studio.json`, written by
// `design-hub project link` and committed, names the studio (its slug, a name
// for people, and its id), the client and the project. It holds no secret
// and no address: `comments`, `people` and `project link` reach the studio
// of that id through the Mac door, at the address this Mac joined it at
// (scripts/lib/review.ts, M16). `share` still opens the studio's store with
// the keys in the studio's folder, which this machine finds by the link's id in
// its studio list (`~/.design-hub/studios.json`; the link's slug is a label
// only), once the studio agrees with the link (openLinked): its database is marked as its own (openReview), the
// client is live there and the project is one of the client's. Otherwise it
// stops with a named error before it changes anything.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SLUG } from '../../core/feature.ts';
import { isProjectSlug } from '../../core/prototype.ts';
import { type Client, isAdded, isStudioClient, type Project } from '../../core/review/model.ts';
import type { Review } from '../../core/review/service.ts';
import { ROOT } from '../../server/paths.ts';
import { CliError } from './cli.ts';
import { type Security, security } from './keychain.ts';
import { openReview, realDeps, recordOf, type StudioDeps } from './studio-deps.ts';
import { listedById, type Studio } from './studios.ts';

/** The link's place in the project, relative to its root. */
export const LINK_FILE = '.design-hub/studio.json';

export type ProjectLink = { studio: string; id: string; client: string; project: string };

/**
 * How a Mac reaches a studio it joined: the network, and the Keychain that
 * holds its token. Tests give the real Mac door in process and a Keychain in
 * memory.
 */
export type MacDeps = { fetch: typeof fetch; security: Security };

/**
 * What a project command runs against: the studio commands' dependencies
 * (for `share` and `people --studio`, which still hold the keys), the
 * project's folder, and the Mac door.
 */
export type ProjectDeps = StudioDeps & { root: string; mac: MacDeps };

export const realProjectDeps = (): ProjectDeps => ({
  ...realDeps(),
  root: ROOT,
  mac: { fetch: (input, init) => fetch(input, init), security },
});

const RELINK = 'design-hub project link --studio <slug> --client <slug> --project <slug> writes it again.';

/** The problems with a link, by field; none for a well-formed one. */
function linkProblems(v: unknown): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['studio.json: an object'];
  const l = v as Record<string, unknown>;
  const problems: string[] = [];
  if (typeof l.studio !== 'string' || !SLUG.test(l.studio)) problems.push('studio: the studio’s slug');
  if (typeof l.id !== 'string' || !/^[a-f0-9]{32}$/.test(l.id)) problems.push('id: the studio’s id, 32 hex');
  if (!isStudioClient(l.client)) problems.push('client: the client’s slug');
  if (!isProjectSlug(l.project)) problems.push('project: the project’s slug');
  return problems;
}

/** The project's link, or null when it has none. A file that is not a link is an error, never "none". */
export function readLink(root: string): ProjectLink | null {
  const file = join(root, LINK_FILE);
  if (!existsSync(file)) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Reported below with the other problems.
  }
  const problems = linkProblems(parsed);
  if (problems.length) throw new CliError(`${LINK_FILE} is not a studio link.`, { problems, fix: RELINK });
  const { studio, id, client, project } = parsed as ProjectLink;
  return { studio, id, client, project };
}

export function writeLink(root: string, link: ProjectLink): void {
  const file = join(root, LINK_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(link, null, 2)}\n`);
}

type InStudio = { studio: Studio; review: Review; client: Client };

/**
 * Refuses a client still being added (isAdded): its `client add` stopped
 * before its host was marked proven, whatever became of the proof. Until it
 * is, the host may be another server's, so nothing of the project goes to it
 * (no record, no build) and no sign-in link is made for it, a Studio
 * person's included. The same `client add` run again finishes it.
 */
function mustBeAdded(studio: Studio, client: Client): void {
  if (isAdded(client)) return;
  const { slug, apex } = studio.config;
  const host = client.host === `${client.slug}.${apex}` ? '' : ` --host ${client.host}`;
  throw new CliError(
    `Client ${client.slug} is still being added: ${client.host} has not yet proved it is the studio site; nothing was changed.`,
    {
      code: 'client_not_added',
      fix: `Finish it: run design-hub client add ${client.slug} --studio ${slug} --name "${client.name}"${host} --person "<its first person>" again, with the flags it was first run with, then this. Or drop it: design-hub client archive ${client.slug} --studio ${slug}.`,
    },
  );
}

/**
 * The studio folder this machine lists with the link's id, its store once
 * its mark says it is the studio's own, and the client's live record there,
 * once its host has proved it is the studio site (mustBeAdded). The slug in
 * the link is a label only: a slug can repeat across machines and teams, an
 * id cannot. Nothing is written.
 */
async function inStudio(deps: StudioDeps, link: ProjectLink): Promise<InStudio> {
  const studio = listedById(deps.home, link.id);
  if (!studio)
    throw new CliError(
      `No studio folder on this machine is the studio this project is linked to; nothing was changed.`,
      {
        code: 'studio_not_linked',
        fix: `design-hub studio link --dir <the folder of studio ${link.studio}, whose id is ${link.id}> lists it. Only a Mac that holds the studio's folder can share until share moves to the Mac door.`,
      },
    );
  const slug = studio.config.slug;
  const review = await openReview(deps, studio);
  const record = await recordOf(review, link.client);
  if (!record || record.archivedAt !== null)
    throw new CliError(`Studio ${slug} has no client ${link.client}; nothing was changed.`, {
      code: 'client_unknown',
      fix: `design-hub client add ${link.client} --studio ${slug} adds it, or link the project to a client the studio has.`,
    });
  mustBeAdded(studio, record);
  return { studio, review, client: record };
}

export type Linked = InStudio & {
  link: ProjectLink;
  project: Project;
  scope: { client: string; project: string };
};

/**
 * The studio a linked project's command acts on, once the studio agrees with
 * the link: the studio of the link's id, its own database, the client live
 * and finished being added there, and the project one of the client's.
 * Nothing is written.
 */
export async function openLinked(deps: StudioDeps, link: ProjectLink): Promise<Linked> {
  const found = await inStudio(deps, link);
  const slug = found.studio.config.slug;
  const scope = { client: link.client, project: link.project };
  const project = await found.review.projectOf(scope);
  if (!project)
    throw new CliError(
      `Studio ${slug} has no project ${link.project} for client ${link.client}; nothing was changed.`,
      {
        code: 'project_unknown',
        fix: `design-hub project link --studio ${slug} --client ${link.client} --project ${link.project} makes it.`,
      },
    );
  return { ...found, link, project, scope };
}

/** The address a project is sent at: its client's own host and its path, never a deployment's. */
export const addressOf = (client: Client, project: string) => `https://${client.host}/${project}/`;
