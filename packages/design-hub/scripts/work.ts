#!/usr/bin/env node
/// <reference types="node" />
// `design-hub work`: Work on this (M8, M9) on a member's Mac. Asks the
// studio, through the Mac door as the signed-in person, for the project and
// its repo; finds the project's folder on this Mac (projects.json, then a
// moved copy by its link file) and gets the latest; or, with none, checks
// the person can reach the repo on GitHub, accepts a pending invite for
// exactly that repo, and clones it with `gh`. Every name that reaches `gh`
// or `git` passed GitHub's rules first: the repo comes from the studio and
// goes through repoOf, the client and project through their slug checks.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isProjectSlug } from '../core/prototype.ts';
import { isGithub, isStudioClient, type Repo, repoName, repoOf, sameRepo } from '../core/review/model.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type Gh, ghApi, githubDown, realGh, signedIn } from './lib/gh.ts';
import { getLatest, mustHaveGit } from './lib/git.ts';
import {
  type ProjectDeps,
  type ProjectLink,
  readLink,
  realProjectDeps,
  recordedFolder,
  recordFolder,
} from './lib/linked.ts';
import { siteTooOld, studioAddress } from './lib/mac.ts';
import { openDoor } from './lib/review.ts';
import { joinedAt, joinedOf } from './lib/studios.ts';

export const spec = {
  name: 'work',
  summary:
    'Get a studio project onto this Mac, or back to it, up to date: what Work on this on the studio page runs. Finds the copy this Mac already has and gets the latest; with none, clones the project’s repo with gh.',
  flags: {
    studio: {
      type: 'string',
      required: true,
      description: 'The studio’s address, as design-hub join takes it (studio.example.com).',
    },
    client: { type: 'string', required: true, description: 'The client, by slug.' },
    project: { type: 'string', required: true, description: 'The project, by slug.' },
    into: {
      type: 'string',
      description:
        'The folder a clone goes in, and where a moved copy is looked for. Absent, ~/Developer, and a copy is also looked for in ~/Design, where the setup app puts projects. A clone is a folder named after the repo, never over one that is there.',
    },
  },
  output:
    '{ ok, studio, client, project, folder (the project’s folder: where its link file is), state: found (it was here and is up to date) | not_updated (it was here and is left as it was; next says why and what to offer) | cloned, next }. A stop: { ok: false, error, code, fix }, code one of bad_name, not_joined, no_repo, no_repo_access, folder_exists, clone_failed, no_git, gh_missing, gh_signed_out, github_down, studio_outdated, studio_down, mac_refused, client_unknown, project_unknown.',
} as const satisfies CommandSpec;

/** What work reaches: a Mac's, gh, which tests replace with a fake GitHub, and the person's home folder. */
export type WorkDeps = ProjectDeps & { gh: Gh; userHome: string };

/** How long a clone may take: under the two minutes Claude gives a command. */
const CLONE_WITHIN = 100_000;
/** How far below `--into` a moved copy is looked for: ~/Developer/<area>/<type>/<project>/<kind>/<repo>. */
const DEPTH = 5;

const badName = (what: string) =>
  new CliError(`${what} is not a name Design Hub takes. Nothing was run.`, {
    code: 'bad_name',
    fix: 'Copy the prompt again from Work on this on the studio page, and run what it says.',
  });

/** The studio this Mac joined at `--studio`, by id; one never joined stops before anything is sent. */
function joinedStudio(given: string, home: string): { id: string; owner: string | null } {
  const address = studioAddress(given);
  const id = joinedAt(home, address);
  if (!id)
    throw new CliError('This Mac has not joined that studio.', {
      code: 'not_joined',
      fix: `Run design-hub join --studio ${address}, show the user the code it prints, and once they press Allow run it again with --wait 100. Then run this again.`,
    });
  return { id, owner: joinedOf(home, id)?.owner ?? null };
}

type Home = { login: string; kind: 'org' | 'user' } | null;

/** The project's repo and the studio's home, as the door answered them, the repo checked by GitHub's rules (M19). */
function readAnswer(answer: Record<string, unknown>, owner: string | null): { repo: Repo; home: Home } {
  const project = answer.project as { repo?: unknown } | null | undefined;
  if (!project || !('repo' in project)) throw siteTooOld(owner);
  if (project.repo === null)
    throw new CliError('This project has no GitHub repo yet, so it cannot come to this Mac.', {
      code: 'no_repo',
      fix: `Tell the user ${owner ?? 'the studio’s owner'} makes its repo first. Then run this again.`,
    });
  const repo = repoOf(project.repo);
  if (!repo) throw badName('The repo the studio named');
  const h = answer.home as { login?: unknown; kind?: unknown } | null;
  const kind = h?.kind === 'org' || h?.kind === 'user' ? h.kind : null;
  return { repo, home: h && kind && isGithub(h.login) ? { login: h.login, kind } : null };
}

const sameLink = (a: ProjectLink | null, b: Omit<ProjectLink, 'studio'>) =>
  !!a && a.id === b.id && a.client === b.client && a.project === b.project;

/** Whether `folder` holds the project's link; a link that does not read is not it. */
function holds(folder: string, want: Omit<ProjectLink, 'studio'>): boolean {
  try {
    return existsSync(folder) && sameLink(readLink(folder), want);
  } catch {
    return false;
  }
}

/** The folders below `top`, to DEPTH, nearest first, leaving out node_modules and hidden ones. */
function* below(top: string): Generator<string> {
  let level = [top];
  for (let depth = 0; depth <= DEPTH && level.length; depth++) {
    yield* level;
    level = level.flatMap((dir) => {
      try {
        return readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.'))
          .map((e) => join(dir, e.name));
      } catch {
        return [];
      }
    });
  }
}

/** The folder below `top` that holds the project's link, or null. */
function findBelow(top: string, want: Omit<ProjectLink, 'studio'>): string | null {
  for (const dir of below(top)) if (holds(dir, want)) return dir;
  return null;
}

const noAccess = (repo: Repo, home: Home, owner: string | null, me: string) => {
  const ours = home !== null && repo.owner.toLowerCase() === home.login.toLowerCase();
  const ask = ours ? (owner ?? 'the studio’s owner') : repo.owner;
  return new CliError(
    ours
      ? `You need access to this project’s repo. Ask ${ask} for it.`
      : `You need access to this project’s repo. It is managed by ${ask}: ask them for it.`,
    {
      code: 'no_repo_access',
      fix: `gh on this Mac is signed in as ${me}. If that is not the user’s own GitHub account, ask them to sign gh in as theirs (gh auth login). Otherwise tell them to ask ${ask} for access to ${repoName(repo)} on GitHub. Then run this again.`,
    },
  );
};

/** Whether gh, as the person signed in, can read the repo. */
function canReach(gh: Gh, repo: Repo): boolean {
  const read = ghApi(gh, 'GET', `/repos/${repo.owner}/${repo.name}`);
  if (read.status === 200) return true;
  if (read.status === 404 || read.status === 403) return false;
  throw githubDown();
}

/**
 * Accepts a pending invite for exactly this repo, with fixed calls: a repo
 * invitation, and on an org home the org's membership invite, which brings
 * the studio's team and its repos.
 */
function acceptInvite(gh: Gh, repo: Repo, home: Home): void {
  const open = ghApi(gh, 'GET', '/user/repository_invitations?per_page=100');
  const invite = (open.list ?? []).find((i) =>
    sameRepo(repoOf((i as { repository?: { full_name?: unknown } })?.repository?.full_name), repo),
  ) as { id?: unknown } | undefined;
  if (Number.isSafeInteger(invite?.id)) ghApi(gh, 'PATCH', `/user/repository_invitations/${invite?.id}`);
  if (home?.kind !== 'org' || home.login.toLowerCase() !== repo.owner.toLowerCase()) return;
  const member = ghApi(gh, 'GET', `/user/memberships/orgs/${repo.owner}`);
  if (member.status === 200 && member.body?.state === 'pending')
    ghApi(gh, 'PATCH', `/user/memberships/orgs/${repo.owner}`, { state: 'active' });
}

/** The account gh is signed in as; signed out, the member signs in as themselves, not as the studio's home. */
function signedInAsMember(gh: Gh): string {
  try {
    return signedIn(gh);
  } catch (error) {
    if (error instanceof CliError && error.detail.code === 'gh_signed_out')
      error.detail.fix =
        'Ask the user to run gh auth login in a terminal and sign in with their own GitHub account. Then run this again.';
    throw error;
  }
}

/** Clones the repo into `into`, after the checks: no folder there, git and gh ready, the repo in reach. */
function cloneInto(deps: WorkDeps, into: string, repo: Repo, home: Home, owner: string | null): string {
  const target = join(into, repo.name);
  if (existsSync(target))
    throw new CliError(
      `There is already a folder named ${repo.name} in ${into}, and it is not this project.`,
      {
        code: 'folder_exists',
        fix: 'Leave that folder as it is. Ask the user where else the project can go, then run this again with --into <that folder>.',
      },
    );
  mkdirSync(into, { recursive: true });
  mustHaveGit(into);
  const me = signedInAsMember(deps.gh);
  if (!canReach(deps.gh, repo)) {
    acceptInvite(deps.gh, repo, home);
    if (!canReach(deps.gh, repo)) throw noAccess(repo, home, owner, me);
  }
  const ran = deps.gh(['repo', 'clone', repoName(repo), target], CLONE_WITHIN);
  if (ran.code !== 0)
    throw new CliError(
      ran.late
        ? `GitHub did not finish sending the project within ${CLONE_WITHIN / 1000} seconds.`
        : 'The project could not be copied from GitHub.',
      {
        code: 'clone_failed',
        fix: `Check this Mac is online, then run this again. If ${target} is there now, it is a part copy: ask the user before removing it.`,
      },
    );
  return target;
}

/** What Claude does next: install, start, and open the Prototypes page. */
const START = (folder: string) =>
  `Run pnpm install in ${folder}, then start it there with pnpm dev --open in the background: it opens the project’s Prototypes page.`;

/** The copy this Mac has: the folder projects.json records while it holds the link, else one moved below a folder of `tops`. */
function findCopy(home: string, tops: string[], want: Omit<ProjectLink, 'studio'>): string | null {
  const recorded = recordedFolder(home, want);
  if (recorded && holds(recorded, want)) return recorded;
  for (const top of tops) {
    const found = existsSync(top) ? findBelow(top, want) : null;
    if (found) return found;
  }
  return null;
}

/** A copy found: brought up to date, or left as it was with why and what Claude offers. */
function updated(folder: string, repo: Repo) {
  const latest = getLatest(folder, repo);
  if (latest.state === 'found') return { folder, state: 'found', next: START(folder) };
  return {
    folder,
    state: 'not_updated',
    next: `It was left as it was: ${latest.why} Tell the user in plain words, and offer to ${latest.offer}. Then: ${START(folder)}`,
  };
}

export async function run({ flags }: Args<typeof spec>, deps: WorkDeps) {
  if (!isStudioClient(flags.client)) throw badName(`The client ${flags.client}`);
  if (!isProjectSlug(flags.project)) throw badName(`The project ${flags.project}`);
  const { id, owner } = joinedStudio(flags.studio, deps.home);
  const want = { id, client: flags.client, project: flags.project };
  const door = openDoor(deps, id, { client: flags.client, project: flags.project });
  const { repo, home } = readAnswer(await door.call('projects.get'), owner);
  const into = resolve(deps.cwd, flags.into ?? join(deps.userHome, 'Developer'));
  // Without --into, the setup app's folder too (packages/create-design-hub/setup).
  const tops = flags.into ? [into] : [into, join(deps.userHome, 'Design')];
  const where = { studio: door.address, client: flags.client, project: flags.project };
  const found = findCopy(deps.home, tops, want);
  if (found) {
    recordFolder(deps.home, want, found);
    return { ...where, ...updated(found, repo) };
  }
  const clone = cloneInto(deps, into, repo, home, owner);
  // The project's folder is where its link file is: the repo's top, or a folder inside it.
  const folder = findBelow(clone, want);
  if (folder) recordFolder(deps.home, want, folder);
  const next = folder
    ? START(folder)
    : `The repo has no link to this project yet: in ${clone}, run design-hub project link --studio ${door.address} --client ${flags.client} --project ${flags.project}, then commit .design-hub/studio.json. Then: ${START(clone)}`;
  return { ...where, folder: folder ?? clone, state: 'cloned', next };
}

export const main = (args: Args<typeof spec>) =>
  run(args, { ...realProjectDeps(), gh: realGh, userHome: homedir() });
