/// <reference types="node" />
// Where a project sits in a studio. `.design-hub/studio.json`, written by
// `design-hub project link` and committed, names the studio (its slug, a name
// for people, and its id), the client and the project. It holds no secret
// and no address: `comments`, `people`, `project link` and `share` reach the
// studio of that id through the Mac door, at the address this Mac joined it
// at (scripts/lib/review.ts, M16), and the site checks the client and the
// project. The link's slug is a label only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SLUG } from '../../core/feature.ts';
import { isProjectSlug } from '../../core/prototype.ts';
import { isStudioClient } from '../../core/review/model.ts';
import { ROOT } from '../../server/paths.ts';
import { CliError } from './cli.ts';
import { type Security, security } from './keychain.ts';
import { realDeps, type StudioDeps } from './studio-deps.ts';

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
 * (for `people --studio`, which holds the keys), the project's folder, and
 * the Mac door.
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

/**
 * Where this Mac keeps each project it has (M9): `~/.design-hub/projects.json`,
 * the studio's id, the client and the project to a folder, written by
 * `work` and `project link`. Only a place to look first: `work` checks the
 * folder still holds that link before it trusts it.
 */
const projectsFile = (home: string) => join(home, 'projects.json');
type Place = Pick<ProjectLink, 'id' | 'client' | 'project'>;
const placeOf = (link: Place) => `${link.id}/${link.client}/${link.project}`;

function readProjects(home: string): Record<string, string> {
  try {
    const list = JSON.parse(readFileSync(projectsFile(home), 'utf8')) as unknown;
    return list && typeof list === 'object' && !Array.isArray(list) ? (list as Record<string, string>) : {};
  } catch {
    // None yet, or one that does not read: every folder in it can be found again.
    return {};
  }
}

/** The folder this Mac recorded for a project, or null. */
export function recordedFolder(home: string, link: Place): string | null {
  const list = readProjects(home);
  const folder = Object.hasOwn(list, placeOf(link)) ? list[placeOf(link)] : null;
  return typeof folder === 'string' ? folder : null;
}

/** Records the folder a project is in on this Mac. */
export function recordFolder(home: string, link: Place, folder: string): void {
  const list = { ...readProjects(home), [placeOf(link)]: folder };
  mkdirSync(home, { recursive: true });
  writeFileSync(projectsFile(home), `${JSON.stringify(list, null, 2)}\n`);
}
