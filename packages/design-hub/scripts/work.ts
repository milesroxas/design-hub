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
import { join, relative, resolve } from 'node:path';
import { MADE_ENV } from '../core/desktop.ts';
import { isProjectSlug } from '../core/prototype.ts';
import { isGithub, isStudioClient, type Repo, repoName, repoOf, sameRepo } from '../core/review/model.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { acceptOrgInvite, type Gh, ghApi, githubDown, realGh, signedInAsSelf } from './lib/gh.ts';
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
    '{ ok, studio, client, project, folder (the project’s folder: where its link file is), state: found (it was here and is up to date) | not_updated (it was here and is left as it was; next says why and what to offer) | cloned, why (not_updated only, in words), linked (cloned only: whether the repo holds its link to the project), session: { how: here (this session is already in the folder) | app (the Design Hub app: the project is in its list) | t3 (a new T3 Code thread) | desktop (a claude:// link for the Claude app) | terminal (a claude-cli:// link for a new terminal window) | by_hand (no link for this app: the user opens the folder), url (desktop and terminal), prompt (what the new session is given) }, next }. A stop: { ok: false, error, code, fix }, code one of bad_name, not_joined, no_repo, no_repo_access, folder_exists, clone_failed, no_git, gh_missing, gh_signed_out, github_down, studio_outdated, studio_down, mac_refused, client_unknown, project_unknown.',
} as const satisfies CommandSpec;

/**
 * What work reaches: a Mac's, gh, which tests replace with a fake GitHub, the
 * person's home folder, and the app Claude runs in (CLAUDE_CODE_ENTRYPOINT),
 * which picks how the new session in the project's folder opens.
 */
export type WorkDeps = ProjectDeps & { gh: Gh; userHome: string; entrypoint?: string };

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
  if (home?.kind === 'org' && home.login.toLowerCase() === repo.owner.toLowerCase())
    acceptOrgInvite(gh, repo.owner);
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
  const me = signedInAsSelf(deps.gh);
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

/** A link's query value: encodeURIComponent, with the characters it leaves that a quoted shell word or a URL parser may not. */
const enc = (s: string) =>
  encodeURIComponent(s).replace(/['()!*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The desktop app's chat, in place of what Claude Code calls itself there: MADE_ENV is set in every turn of it. */
export const APP = 'design-hub-app';

type Where = { client: string; project: string };

/** What the new session in the project's folder is given: start it, then ask what to work on. */
const sessionPrompt = (w: Where) =>
  `Start the Design Hub project ${w.project} for the client ${w.client}: run pnpm install, then pnpm dev --open in the background, which opens its Prototypes page. Then ask me what to work on.`;

const WHY = 'The project’s own instructions, skills and hook load only in a session started in its folder.';

/**
 * How the work goes on in a session started in the project's folder: this
 * one when it is already there, else a new one by the app Claude runs in (a
 * T3 Code thread, a claude:// or claude-cli:// link), else by hand.
 */
function handoff(deps: WorkDeps, folder: string, w: Where) {
  const prompt = sessionPrompt(w);
  const inside = relative(folder, resolve(deps.cwd));
  if (inside === '' || (!inside.startsWith('..') && !inside.startsWith('/')))
    return { session: { how: 'here', prompt }, next: START(folder) };
  const fallback = `If it does not open, tell the user to open ${folder} as a new session and paste: ${prompt}`;
  switch (deps.entrypoint) {
    case APP:
      return {
        session: { how: 'app', prompt },
        next: `${w.project} is in the Design Hub app’s list now, and the app installs and starts it when it is opened. Tell the user to pick it in the list at the left of this window and carry on in its own chat, and stop here. ${WHY}`,
      };
    case 't3-code':
      return {
        session: { how: 't3', prompt },
        next: `Carry on in a new T3 Code thread in ${folder}. ${WHY} Find the project for ${folder} with t3_project_list, or register it with t3_project_create (workspaceRoot ${folder}, title ${w.project}). Then t3_thread_launch in that project with session.prompt as its message. Give the user the thread’s link, say the project starts there, and stop here. ${fallback}`,
      };
    case 'claude-desktop': {
      const url = `claude://code/new?folder=${enc(folder)}&q=${enc(prompt)}`;
      return {
        session: { how: 'desktop', url, prompt },
        next: `Carry on in a new Claude session in ${folder}. ${WHY} Run: open '${url}'. The Claude app starts that session and it starts the project. Tell the user to carry on there, and stop here. ${fallback}`,
      };
    }
    case 'cli': {
      const url = `claude-cli://open?cwd=${enc(folder)}&q=${enc(prompt)}`;
      return {
        session: { how: 'terminal', url, prompt },
        next: `Carry on in a new Claude session in ${folder}. ${WHY} Run: open '${url}'. It opens a terminal window with Claude in that folder and the prompt filled in. Tell the user to press Enter there and carry on in that window, and stop here. ${fallback}`,
      };
    }
    default:
      return {
        session: { how: 'by_hand', prompt },
        next: `${START(folder)} Then tell the user to open ${folder} as a new Claude session for the work itself. ${WHY}`,
      };
  }
}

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
function updated(deps: WorkDeps, folder: string, repo: Repo, w: Where) {
  const latest = getLatest(folder, repo);
  const { session, next } = handoff(deps, folder, w);
  if (latest.state === 'found') return { folder, state: 'found', session, next };
  return {
    folder,
    state: 'not_updated',
    why: latest.why,
    session,
    next: `It was left as it was: ${latest.why} Tell the user in plain words, and offer to ${latest.offer}. Then: ${next}`,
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
    return { ...where, ...updated(deps, found, repo, where) };
  }
  const clone = cloneInto(deps, into, repo, home, owner);
  // The project's folder is where its link file is: the repo's top, or a folder inside it.
  const folder = findBelow(clone, want);
  if (folder) recordFolder(deps.home, want, folder);
  const { session, next } = handoff(deps, folder ?? clone, where);
  return {
    ...where,
    folder: folder ?? clone,
    state: 'cloned',
    linked: folder !== null,
    session,
    next: folder
      ? next
      : `The repo has no link to this project yet: in ${clone}, run design-hub project link --studio ${door.address} --client ${flags.client} --project ${flags.project}, then commit .design-hub/studio.json. Then: ${next}`,
  };
}

export const main = (args: Args<typeof spec>) =>
  run(args, {
    ...realProjectDeps(),
    gh: realGh,
    userHome: homedir(),
    entrypoint: process.env[MADE_ENV] ? APP : process.env.CLAUDE_CODE_ENTRYPOINT,
  });
