#!/usr/bin/env node
/// <reference types="node" />
// A project's place in a studio. `project link` names the studio, the client
// and the project's slug, makes the project's record under that client
// through the studio's Mac door (`projects.create`, as the person this Mac
// works as, who is recorded as starting it), and writes
// `.design-hub/studio.json` (no secret, no address) to be committed, so
// `share`, `people` and `comments` act there from any Mac that joined the
// studio. `--repo <owner>/<name>` records the project's GitHub repo (M4),
// checked by GitHub's rules here and again by the site; a share is then
// checked against it (M18). A project is served at `/<project>/` on its
// client's own host; it has no deployment of its own.
//
// `project new` is New project on the studio page (M5): it asks the studio
// what this person may do. Who may (the owner, or a member on an org home
// whose members may create repos) creates a private repo in the studio's
// GitHub home with their own `gh`, records the project with it, and on an
// org gives the studio's team write; anyone else leaves a request for the
// owner, and nothing is made. `project drop` removes a request. The free-text
// name never reaches gh: only the slug it makes, checked, does.
//
// `project setup` puts a project `new` made on this Mac: its folder, its
// first push to its empty repo, and its link. It only ever starts a folder
// that is not there, or carries on with one it started.
//
// `project rename` changes a project's name in the studio and on its
// client's hub (`projects.rename`), from any Mac that joined the studio. The
// slug, and so the address, the repo and the link file, stay as they are.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SLUG } from '../core/feature.ts';
import { isProjectSlug, RESERVED } from '../core/prototype.ts';
import { changeId, changeText, checkHome, checkPending } from '../core/review/github.ts';
import {
  checkProjectInput,
  isRecord,
  isRequestId,
  isStudioClient,
  REPO_PROBLEM,
  type Repo,
  repoName,
  repoOf,
  STUDIO_CLIENT_SLUG,
  sameRepo,
} from '../core/review/model.ts';
import { newRepoName, type Plan, slugOf } from '../core/review/requests.ts';
import { fencedOrg, wrongAccount } from './github.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { acceptOrgInvite, type Gh, ghApi, githubDown, realGh, signedInAsSelf } from './lib/gh.ts';
import { firstPush, mustHaveGit, mustLinkFrom, setOrigin, startAt } from './lib/git.ts';
import {
  LINK_FILE,
  type ProjectDeps,
  type ProjectLink,
  readLink,
  realProjectDeps,
  recordFolder,
  writeLink,
} from './lib/linked.ts';
import { siteTooOld, studioAddress } from './lib/mac.ts';
import { type DoorCall, openDoor } from './lib/review.ts';
import { realScaffold, type Scaffold } from './lib/scaffold.ts';
import { findStudio, joinedAt, joinedOf, listedById } from './lib/studios.ts';

export const spec = {
  name: 'project',
  summary:
    'A studio’s projects. link: link this project to a client of a studio, which makes the project in the studio and writes .design-hub/studio.json, which share, people and comments then act through. new: New project for a client, from the studio page: makes its GitHub repo and the project, or asks the studio’s owner for it. setup: puts a project new made on this Mac: makes its folder, sends it to its empty repo and links it. drop: removes a project someone asked for. rename: changes a project’s name; its slug and address stay.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'link: the project in the studio under --client, and .design-hub/studio.json naming it. Run again with the same flags, on any Mac that joined the studio, it keeps both. new: with --name, or --request; the studio says what this person may do. The owner, or a member on an org GitHub home whose members may create repos, gets a private repo named <client>-<project> in the studio’s home, made with their own gh, and the project recorded with it; on an org the studio’s team gets write. Anyone else leaves a request on the studio page, and nothing is made. Run again after a stop, new carries on from what it made. setup: with --project and --track, after new. Makes the project’s folder, named after its slug, starting blank with those tracks, commits its link and pushes it to its repo, which must be empty. It installs packages, so give it ten minutes. Run again after a stop, it carries on. drop: with --request, removes a request; the person who asked or the owner may. rename: with --project and --name, gives the project that name in the studio and on its client’s hub, at once, with no share; any Studio person may. Its slug, its address and its repo stay as they are.',
    },
  ],
  flags: {
    studio: {
      type: 'string',
      required: true,
      description:
        'The studio: its address, as join was given it (studio.example.com), or its slug when this project’s link or this machine’s studio list has it. Either way this Mac must have joined it (design-hub join).',
    },
    client: { type: 'string', required: true, description: 'The client the project is for, by slug.' },
    project: {
      type: 'string',
      description: `The project’s slug, its path on the client’s host (/<project>/) and, for new, its repo’s name after the client’s slug (<client>-<project>): kebab-case, never ${RESERVED.filter((r) => !r.includes('.')).join(', ')}. Required for link and rename. For new, absent, the name makes it.`,
    },
    name: {
      type: 'string',
      description:
        'The project’s name in the client’s hub: for link, absent, the slug. For new, what the user calls it, plain words, 80 characters at most. For rename, the new name, the same rule.',
    },
    request: {
      type: 'string',
      description:
        'For new: the id of the request this answers, from Create it on the studio page; the name comes from the request, and the request goes once the project is made. For drop: the request to remove.',
    },
    track: {
      type: 'list',
      description:
        'For setup: a track the project has, product, website or brand, repeated for several. Its samples are archived, so the hub starts empty. Absent, every sample stays.',
    },
    into: {
      type: 'string',
      description: 'For setup: the folder the project’s own folder goes in. Absent, ~/Developer.',
    },
    repo: {
      type: 'string',
      description:
        'The project’s GitHub repo, as <owner>/<name> (acme/rebrand). Recorded on the project: a share then comes only from a pushed clone of it. Whoever may link the project sets it where none is recorded; changing a recorded one, or clearing it with none, is the studio owner’s alone. Absent, the recorded repo stays as it is.',
    },
  },
  output:
    'link: { ok, studio, client, project: { slug, name, repo (<owner>/<name> or null) }, record: created | kept, repo?: set | kept (with --repo), file, gitignore: added | kept | unknown | ignored, fix? (with ignored: the .gitignore rule to change), address, next }; studio is the slug the link names. On a Mac that has not joined the studio: { ok: false, code: not_joined, join?, fix }. A --repo that is not <owner>/<name> by GitHub’s rules: { ok: false, code: repo_invalid, fix }, nothing sent. new: { ok, studio (its address), client, state: created | requested (created again, the same, when run again after a stop), project: { slug, name }, repo (created only), request ({ id, name }, requested only), created (what was made, in words), access (who got access now, in words), waiting (access github run gives next, in words), next }. setup: { ok, studio (its address), client, project (its slug), repo, folder, state: made | kept (this Mac had it, pushed and linked), next }. drop: { ok, studio, client, removed: { id, name }, next }. rename: { ok, studio (its address), client, project: { slug, name }, record: renamed | kept (it had that name already), was (the name before), address, next }; a name that cannot be one: { ok: false, code: bad_name, problems, fix }, nothing sent. A stop: { ok: false, error, code, fix, created? (what was made before it stopped; the same command run again carries on) }, code one of bad_name, not_joined, no_home, project_exists, repo_exists, github_refused, gh_missing, gh_signed_out, gh_wrong_account, org_base_permission, github_down, request_unknown, already_asked, too_many_requests, not_owner, client_unknown, mac_refused, studio_down; for setup also no_repo, project_unknown, already_started (its repo has work in it: work gets it), folder_exists, scaffold_failed, commit_failed, push_failed, no_git.',
} as const satisfies CommandSpec;

const PROJECT_SLUG = `project: kebab-case, and not ${RESERVED.join(', ')}`;

/** Whether git ignores the link: 'yes', 'no', or 'unknown' when git cannot say (no git, or not a repo). */
function gitIgnores(root: string): 'yes' | 'no' | 'unknown' {
  const { status } = spawnSync('git', ['-C', root, 'check-ignore', '-q', LINK_FILE]);
  return status === 0 ? 'yes' : status === 1 ? 'no' : 'unknown';
}

/** What `git check-ignore -v` says ignores the link: its file, line and pattern, when git names one. */
function ruleOf(root: string): { source: string; line: string; pattern: string } | null {
  const out =
    spawnSync('git', ['-C', root, 'check-ignore', '-v', LINK_FILE], { encoding: 'utf8' }).stdout ?? '';
  const [, source, line, pattern] = out.match(/^(.*):(\d+):(.*)\t/) ?? [];
  return source ? { source, line, pattern } : null;
}

/** What to change so git includes the link, naming the rule git reports, whatever it is. */
function ruleFix(root: string): string {
  const rule = ruleOf(root);
  const named = rule ? `${rule.source} line ${rule.line} (${rule.pattern})` : 'a rule git has';
  // git never takes a file back from inside an ignored folder, so a folder rule needs its files instead.
  const folder =
    rule && /^\/?\.design-hub\/?$/.test(rule.pattern)
      ? ' (it ignores the whole folder: make it .design-hub/*, the folder’s files, not the folder)'
      : '';
  return `${named} ignores ${LINK_FILE}, and the project’s .gitignore cannot take it back. Change that rule so git includes ${LINK_FILE}${folder}, then run this again: it names the link in the project’s .gitignore.`;
}

type Kept = { gitignore: 'added' | 'kept' | 'unknown' } | { gitignore: 'ignored'; fix: string };

/**
 * Keeps the link committed: when git ignores it, the project's own
 * .gitignore names it (`!.design-hub/studio.json`), which git honours over
 * a parent folder's .gitignore and this clone's exclude files, but not over
 * a rule that ignores the whole `.design-hub/` folder (git never takes a file
 * back from inside an ignored folder), a later line of the same file, or a
 * .gitignore nearer the link. The line goes in once, and stays only if git
 * then includes the link; otherwise the .gitignore is put back as it was and
 * the answer names the rule git reports, to change. No .gitignore is made
 * unless git ignores the link.
 */
function keepCommitted(root: string): Kept {
  const before = gitIgnores(root);
  if (before !== 'yes') return { gitignore: before === 'no' ? 'kept' : 'unknown' };
  const file = join(root, '.gitignore');
  const had = existsSync(file);
  const text = had ? readFileSync(file, 'utf8') : '';
  const line = `!${LINK_FILE}`;
  if (!text.split(/\r?\n/).includes(line)) {
    writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
    if (gitIgnores(root) === 'no') return { gitignore: 'added' };
    if (had) writeFileSync(file, text);
    else rmSync(file);
  }
  return { gitignore: 'ignored', fix: ruleFix(root) };
}

type Flags = Args<typeof spec>['flags'];

/** The studio a run names, by its id, and the slug the link calls it. */
type Named = { id: string; slug: string };

/**
 * A slug for people to read when only the address is known, the project has
 * no link yet and no studio folder here has the id: the first label of the apex (`studio.north.example` is
 * `north`). Commands find the studio by its id, never by this.
 */
function slugOfAddress(address: string): string {
  const label = address.replace(/^studio\./, '').split('.')[0];
  return SLUG.test(label) ? label : 'studio';
}

/**
 * The studio `--studio` names, by id. An address is a studio this Mac
 * joined there. A slug is the one this project's link already names, else
 * the one this machine's studio list has (its studio.json gives the id;
 * its .env is never opened). Either way the Mac door then needs this Mac to
 * have joined it.
 */
function named(given: string, before: ProjectLink | null, deps: ProjectDeps): Named {
  if (SLUG.test(given)) {
    if (before?.studio === given) return { id: before.id, slug: given };
    let config: ReturnType<typeof findStudio>['config'];
    try {
      config = findStudio(deps.home, given, deps.cwd).config;
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      throw new CliError(error.message, {
        ...error.detail,
        fix: 'Give the studio’s address instead, the one join was given, such as --studio studio.example.com.',
      });
    }
    if (!config.id)
      throw new CliError(`Studio ${given} has no id yet, so no Mac can join it.`, {
        fix: `Run design-hub studio create again in its folder, with the flags it was made with, then design-hub join.`,
      });
    return { id: config.id, slug: given };
  }
  const address = studioAddress(given);
  const id = joinedAt(deps.home, address);
  if (!id)
    throw new CliError(`This Mac has not joined the studio at ${address}.`, {
      code: 'not_joined',
      fix: `Run design-hub join --studio ${address}, show the user the code it prints, and once they press Allow run it again with --wait 100. Then run this again.`,
    });
  const slug =
    before?.id === id ? before.studio : (listedById(deps.home, id)?.config.slug ?? slugOfAddress(address));
  return { id, slug };
}

/**
 * `--repo` checked by GitHub's rules before anything is sent: a repo, null
 * for `none` (clear), undefined when absent. It takes what a person pastes:
 * `<owner>/<name>`, with `.git` or not, or the repo's GitHub address.
 */
function repoFlag(given: string | undefined): Repo | null | undefined {
  if (given === undefined) return undefined;
  const plain = given
    .trim()
    .replace(/^(?:https:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '');
  if (plain === 'none') return null;
  const repo = repoOf(plain);
  if (repo) return repo;
  throw new CliError(`${given} is not a GitHub repo.`, {
    code: 'repo_invalid',
    problems: [REPO_PROBLEM],
    fix: 'Give it as <owner>/<name>, such as acme/rebrand. The owner is a GitHub username or organization, and the name has only letters, digits, dots, hyphens and underscores.',
  });
}

type Shown = { slug: string; name: string; repo: string | null };

/** The project the site answered, its repo the one asked for: a site that does not answer the repo needs updating. */
function answered(project: unknown, repo: Repo | null): Shown {
  const p = project as Partial<Shown> | null;
  const holds = p?.repo === null ? repo === null : sameRepo(repoOf(p?.repo), repo);
  if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string' || !holds) throw siteTooOld(null);
  return p as Shown;
}

/**
 * The project's repo as `--repo` names it, when that differs from the one
 * recorded: set through the door (`projects.repo`), which keeps changing or
 * clearing a recorded repo to whoever set it and the studio's owner.
 */
async function withRepo(door: { call: DoorCall }, made: Shown, repo: Repo | null | undefined) {
  if (repo === undefined) return { project: made };
  // Always asked, a repo already recorded too: the owner's link takes over one a member recorded (setRepo).
  const set = await door.call('projects.repo', { project: made.slug, repo: repo && repoName(repo) });
  if (set.record !== 'set' && set.record !== 'kept') throw siteTooOld(null);
  return { project: answered(set.project, repo), repo: set.record };
}

/** A new project as the site made it, with the repo it took: `set`, or `kept` for none. */
function createdWith(project: unknown, repo: Repo | null | undefined) {
  return {
    project: answered(project, repo ?? null),
    ...(repo === undefined ? {} : { repo: repo ? 'set' : 'kept' }),
  };
}

/** Stops when this folder's link names another studio, client or project: nothing is changed. */
function mustBeSameLink(before: ProjectLink | null, studio: Named, flags: Flags): void {
  if (
    !before ||
    (before.id === studio.id && before.client === flags.client && before.project === flags.project)
  )
    return;
  throw new CliError(
    `This project is linked to studio ${before.studio}, client ${before.client}, project ${before.project}; nothing was changed.`,
    {
      code: 'linked_elsewhere',
      fix: `To move it, delete ${LINK_FILE} and run this again. What it shared there stays until that client is archived.`,
    },
  );
}

async function link(flags: Flags, deps: ProjectDeps) {
  if (!isStudioClient(flags.client))
    throw new CliError(`${flags.client} cannot be a client.`, { problems: [STUDIO_CLIENT_SLUG] });
  if (flags.project === undefined)
    throw new CliError('--project is required.', { fix: spec.flags.project.description });
  if (!isProjectSlug(flags.project))
    throw new CliError(`${flags.project} cannot be a project.`, { problems: [PROJECT_SLUG] });
  const repo = repoFlag(flags.repo);
  // Recorded only from a copy of that repo, so a fork or a typo never becomes what every share is checked against.
  if (repo) mustLinkFrom(deps.root, repo);
  const before = readLink(deps.root);
  const studio = named(flags.studio, before, deps);
  mustBeSameLink(before, studio, flags);
  // The studio checks the client is live and added, and makes the project, or keeps the one it has.
  const door = openDoor(deps, studio.id, { client: flags.client });
  const made = await door.call('projects.create', {
    project: flags.project,
    name: flags.name ?? flags.project,
    ...(repo ? { repo: repoName(repo) } : {}),
  });
  // A new project took the repo with it; a kept one has it set now, or stops before anything is written here.
  const repoed =
    made.record === 'created'
      ? createdWith(made.project, repo)
      : await withRepo(door, made.project as Shown, repo);
  const { project } = repoed;
  const linked = { studio: studio.slug, id: studio.id, client: flags.client, project: project.slug };
  writeLink(deps.root, linked);
  // So work finds this folder again on this Mac (M9).
  recordFolder(deps.home, linked, deps.root);
  const committed = keepCommitted(deps.root);
  return {
    studio: studio.slug,
    client: flags.client,
    project,
    record: made.record,
    ...(repoed.repo ? { repo: repoed.repo } : {}),
    file: LINK_FILE,
    ...committed,
    address: `https://${made.host}/${project.slug}/`,
    next: `${committed.gitignore === 'ignored' ? 'Change that .gitignore rule (fix), then commit' : 'Commit'} ${LINK_FILE}. Then design-hub share builds the project and uploads it to the address, which opens once it has.`,
  };
}

/** What project reaches: a Mac's, and for new the person's own gh, which tests replace with a fake GitHub. */
export type ProjectCommandDeps = ProjectDeps & { gh?: Gh };

const badName = (what: string, problems: string[], fix: string) =>
  new CliError(`${what} Nothing was sent or created.`, { code: 'bad_name', problems, fix });

/**
 * What new asks the studio for, checked here first (M19): the request's id,
 * or the name and the slug it makes (or --project). Nothing reaches the door
 * or gh that failed a check.
 */
function askOf(flags: Flags): { name?: string; project?: string; request?: string } {
  if (!isStudioClient(flags.client))
    throw badName(
      `${flags.client} cannot be a client.`,
      [STUDIO_CLIENT_SLUG],
      'Copy the prompt again from New project on the studio page.',
    );
  const project = flags.project === undefined ? {} : { project: flags.project };
  if (flags.request !== undefined) {
    if (!isRequestId(flags.request) || (flags.project !== undefined && !isProjectSlug(flags.project)))
      throw badName(
        `${flags.request} is not a request.`,
        ['request: an id from Create it'],
        'Copy the prompt again from Create it on the studio page.',
      );
    return { request: flags.request, ...project };
  }
  const checked = checkProjectInput({ name: flags.name, slug: flags.project ?? slugOf(flags.name) });
  if (!checked.ok)
    throw badName(
      'That cannot be a project’s name or slug.',
      checked.problems,
      'Ask the user for the project’s name in plain words, 80 characters at most, then run this again with --name. A name with no letters or digits needs --project <a slug in kebab-case>, such as acme-rebrand.',
    );
  return { name: checked.value.name, ...project };
}

/** The studio's answer to projects.plan, every name checked again before anything runs (M19). */
function readPlan(a: Record<string, unknown>, owner: string | null): Plan {
  const home = a.home === null ? null : checkHome({ ...(a.home as object), create: false });
  const taken = a.taken as Plan['taken'];
  const request = a.request as Plan['request'];
  const ok =
    (a.may === 'create' || a.may === 'request') &&
    (a.home === null || home) &&
    checkProjectInput({ name: a.name, slug: a.slug }).ok &&
    (taken === null || (isRecord(taken) && (taken.repo === null || !!repoOf(taken.repo)))) &&
    typeof a.repoHeld === 'boolean' &&
    (request === null || (isRecord(request) && isRequestId(request.id) && typeof request.name === 'string'));
  if (!ok) throw siteTooOld(owner);
  return {
    may: a.may as Plan['may'],
    home: home && { login: home.login, kind: home.kind, team: home.team },
    owns: a.owns === true,
    name: a.name as string,
    slug: a.slug as string,
    taken,
    repoHeld: a.repoHeld as boolean,
    request,
  };
}

/** One run of new: the door, the studio's answer, where it is, the owner's name as the Mac holds it, gh. */
type Run = { call: DoorCall; plan: Plan; where: { studio: string; client: string }; owner: string; gh: Gh };

/** A request for the owner (M5): filed, and nothing created anywhere. */
async function requested({ call, plan, where, owner }: Run) {
  const filed = (await call('requests.add', { name: plan.name })).request as { id?: unknown; name?: unknown };
  if (!isRequestId(filed?.id) || typeof filed.name !== 'string') throw siteTooOld(null);
  return {
    ...where,
    state: 'requested',
    project: { slug: plan.slug, name: plan.name },
    request: { id: filed.id, name: filed.name },
    created: [],
    access: [],
    waiting: [],
    next: `Nothing was created. Tell the user ${owner} has been asked: ${filed.name} shows on the studio page under the client, where ${owner} creates it, and every studio member gets access to its repo then.`,
  };
}

/**
 * Before a repo is made: on a personal home gh must be its account; on the
 * owner's org, its base permission again (answer 6); a member on an org
 * first accepts their invite to it, as work does, or GitHub refuses them.
 */
function mayCreateIn({ gh, plan }: Run, home: NonNullable<Plan['home']>, me: string): void {
  if (home.kind === 'user' && me.toLowerCase() !== home.login.toLowerCase())
    throw wrongAccount(me, home.login);
  if (home.kind === 'org' && plan.owns) fencedOrg(gh, home.login, me);
  if (home.kind === 'org' && !plan.owns) acceptOrgInvite(gh, home.login);
}

const repoExists = (repo: Repo) =>
  new CliError(`There is a repo named ${repoName(repo)} already. Nothing was created.`, {
    code: 'repo_exists',
    fix: 'Never use that repo. Ask the user for another slug, then run this again with --project <that slug>.',
  });

/** Whether the repo has no commit yet: GitHub answers 409 for an empty repo's commits. */
function isEmpty(gh: Gh, repo: Repo): boolean {
  const commits = ghApi(gh, 'GET', `/repos/${repo.owner}/${repo.name}/commits?per_page=1`);
  if (commits.status === 409) return true;
  if (commits.status === 200) return false;
  throw githubDown();
}

/**
 * A private repo made in the home. One there already is carried on with
 * only when it is what a run before left: private, empty, and recorded on
 * no other project. Any other stops: never over someone's repo.
 */
function ensureRepo({ gh, plan, owner }: Run, home: NonNullable<Plan['home']>, repo: Repo, me: string): void {
  const seen = ghApi(gh, 'GET', `/repos/${repo.owner}/${repo.name}`);
  if (seen.status === 200) {
    if (seen.body?.private === true && !plan.repoHeld && isEmpty(gh, repo)) return;
    throw repoExists(repo);
  }
  if (seen.status !== 404) throw githubDown();
  const path = home.kind === 'org' ? `/orgs/${home.login}/repos` : '/user/repos';
  const made = ghApi(gh, 'POST', path, { name: repo.name, private: true });
  if (made.status === 201) return;
  // GitHub answers 422 for a name taken, a repo this person cannot see among them.
  if (made.status === 422) throw repoExists(repo);
  if (made.status === 0) throw githubDown();
  throw new CliError(`GitHub did not let ${me} create a repo in ${home.login}. Nothing was created.`, {
    code: 'github_refused',
    fix: `Tell the user to ask ${owner}: they can create the project from the studio page, or let members of ${home.login} create repos.`,
  });
}

/** On an org, the studio's team gets write on the new repo, so every member reaches it. */
function teamWrite({ gh, owner }: Run, home: NonNullable<Plan['home']>, repo: Repo): string {
  const team = home.team as string;
  const put = ghApi(gh, 'PUT', `/orgs/${home.login}/teams/${team}/repos/${repo.owner}/${repo.name}`, {
    permission: 'push',
  });
  if (put.status === 204) return `the ${team} team got write access to ${repoName(repo)}`;
  throw new CliError(`GitHub did not give the ${team} team access to ${repoName(repo)}.`, {
    code: 'github_refused',
    fix: `Tell the user to ask ${owner} to give the ${team} team write access to ${repoName(repo)} on GitHub.`,
  });
}

/**
 * What the owner's Mac reads after: the team's write reported done, so the
 * waiting list does not ask for it again, and the access still waiting that
 * this repo is part of, in words, for github run to give.
 */
async function ownerAfter(call: DoorCall, home: NonNullable<Plan['home']>, repo: Repo): Promise<string[]> {
  if (home.kind === 'org')
    await call('github.done', {
      ids: [
        changeId({ kind: 'team-repo', org: home.login, team: home.team as string, repo: repoName(repo) }),
      ],
    });
  const changes = (await call('github.pending')).changes;
  return (Array.isArray(changes) ? changes : [])
    .flatMap((c) => checkPending(c) ?? [])
    .filter(
      (c) =>
        c.kind === 'member' ||
        ((c.kind === 'collaborator' || c.kind === 'team-repo') && sameRepo(repoOf(c.repo), repo)),
    )
    .map(changeText);
}

/** The request a project answers, gone once it is made; one already gone (removed meanwhile) is no stop. */
async function requestDone(call: DoorCall, request: Plan['request']): Promise<void> {
  if (!request) return;
  try {
    await call('requests.remove', { id: request.id });
  } catch (error) {
    if (!(error instanceof CliError) || error.detail.code !== 'request_unknown') throw error;
  }
}

/**
 * Made: the repo, the project in the studio with it, access, then the
 * request it answers removed. Each step a run before finished is carried on
 * from, so the same command run again after a stop ends the same way, and a
 * stop after something was made says what, and that running it again carries on.
 */
async function created(run: Run) {
  const { call, plan, where } = run;
  const home = plan.home as NonNullable<Plan['home']>;
  const repo = repoOf(`${home.login}/${newRepoName(where.client, plan.slug)}`);
  if (!repo)
    throw new CliError(
      `${newRepoName(where.client, plan.slug)} cannot be a repo’s name: GitHub takes 100 characters at most. Nothing was created.`,
      {
        code: 'bad_name',
        problems: [REPO_PROBLEM],
        fix: 'Ask the user for a shorter name, or run this again with --project <a shorter slug in kebab-case>.',
      },
    );
  // A project by that slug is this run's only when a run before recorded it with this very repo.
  const recorded = plan.taken !== null;
  if (recorded && !sameRepo(repoOf(plan.taken?.repo), repo)) throw projectExists(plan, where.client);
  const repoWords = `the private repo ${repoName(repo)}`;
  // The project in words by its slug: its name is a person's text, which the owner's Claude reads.
  const made = [repoWords, `the project ${plan.slug} for ${where.client}, with its repo`];
  const done = recorded ? made : [];
  try {
    const me = signedInAsSelf(run.gh);
    mayCreateIn(run, home, me);
    if (!recorded) {
      ensureRepo(run, home, repo, me);
      done.push(repoWords);
      const answer = await call('projects.create', {
        project: plan.slug,
        name: plan.name,
        repo: repoName(repo),
      });
      if (answer.record !== 'created') throw projectExists(plan, where.client);
      done.push(made[1]);
    }
    const access = home.kind === 'org' ? [teamWrite(run, home, repo)] : [];
    const waiting = plan.owns ? await ownerAfter(call, home, repo) : [];
    await requestDone(call, plan.request);
    return {
      ...where,
      state: 'created',
      project: { slug: plan.slug, name: plan.name },
      repo: repoName(repo),
      created: made,
      access,
      waiting,
      next: nextAfter(where, plan.slug, repo, waiting),
    };
  } catch (error) {
    if (error instanceof CliError && done.length)
      error.detail = {
        ...error.detail,
        created: done,
        fix: `${error.detail.fix ?? ''} Run the same command again once that is done: it carries on from what was made.`.trim(),
      };
    throw error;
  }
}

/** What Claude does once the repo and the project are made: the folder, its origin, the push, the link, then access. */
function nextAfter(
  where: { studio: string; client: string },
  slug: string,
  repo: Repo,
  waiting: string[],
): string {
  const name = repoName(repo);
  return [
    `Make the project’s folder as the miles-design-hub skill does, in a new folder named ${slug} (in ~/Developer unless the user names another), with --visibility none: its repo is made already.`,
    `In that folder: git remote add origin https://github.com/${name}.git, git push -u origin HEAD, then design-hub project link --studio ${where.studio} --client ${where.client} --project ${slug} --repo ${name}, then commit and push .design-hub/studio.json.`,
    waiting.length
      ? `Then run design-hub github run --studio ${where.studio}: it gives the access still waiting (${waiting.join('; ')}).`
      : '',
    'Tell the user in plain words what was created and who has access.',
  ]
    .filter(Boolean)
    .join(' ');
}

const noHome = (owner: string) =>
  new CliError('The studio has no GitHub home yet, so a project has nowhere to go. Nothing was created.', {
    code: 'no_home',
    fix: `Tell the user ${owner} sets it first: in the studio folder, design-hub github home --home <the GitHub org or account its repos live in>.`,
  });

const projectExists = (plan: Pick<Plan, 'slug'>, client: string) =>
  new CliError(`Client ${client} has a project ${plan.slug} already. Nothing was created.`, {
    code: 'project_exists',
    fix: 'Ask the user whether they mean that project (Work on this on the studio page gets it), or for another slug, then run this again with --project <that slug>.',
  });

/** New project (M5): made by who may, asked of the owner by anyone else. */
export async function newProject(flags: Flags, deps: ProjectCommandDeps) {
  const ask = askOf(flags);
  const studio = named(flags.studio, null, deps);
  const door = openDoor(deps, studio.id, { client: flags.client });
  const joinedOwner = joinedOf(deps.home, studio.id)?.owner ?? null;
  const plan = readPlan(await door.call('projects.plan', ask), joinedOwner);
  const owner = joinedOwner ?? 'the studio’s owner';
  if (!plan.home) throw noHome(owner);
  const run: Run = {
    call: door.call,
    plan,
    where: { studio: door.address, client: flags.client },
    owner,
    gh: deps.gh ?? realGh,
  };
  if (plan.may === 'create') return created(run);
  if (plan.taken) throw projectExists(plan, flags.client);
  return requested(run);
}

/** What setup reaches as well: where projects go, and what makes a folder. */
export type SetupDeps = ProjectCommandDeps & { userHome: string; scaffold: Scaffold };

const TRACKS = ['product', 'website', 'brand'];

/** The project's repo, as the studio records it. */
async function recordedRepo(call: DoorCall, slug: string): Promise<Repo> {
  const project = (await call('projects.get')).project as { repo?: unknown } | null;
  const repo = repoOf(project?.repo);
  if (repo) return repo;
  throw new CliError(`The project ${slug} has no GitHub repo yet.`, {
    code: 'no_repo',
    fix: 'Run design-hub project new for it first, then run this again.',
  });
}

/** The folder made, unless a run before did. What a failed run left there goes: it was not there before. */
function makeFolder(folder: string, repo: Repo, tracks: string[], scaffold: Scaffold): void {
  if (startAt(folder, repo) === 'nothing') {
    try {
      scaffold(folder, tracks);
    } catch (error) {
      rmSync(folder, { recursive: true, force: true });
      throw error;
    }
  }
  setOrigin(folder, repo);
}

/** A project new made, put on this Mac: its folder, its link and its first push. */
export async function setup(flags: Flags, deps: SetupDeps) {
  const slug = flags.project;
  if (!isStudioClient(flags.client) || !isProjectSlug(slug) || flags.track.some((t) => !TRACKS.includes(t)))
    throw badName(
      'That is not a client, a project or a track.',
      [STUDIO_CLIENT_SLUG, PROJECT_SLUG, `track: ${TRACKS.join(', ')}`],
      'Give --client and --project the slugs project new answered, and --track one of the three.',
    );
  const studio = named(flags.studio, null, deps);
  const door = openDoor(deps, studio.id, { client: flags.client, project: slug });
  const repo = await recordedRepo(door.call, slug);
  const gh = deps.gh ?? realGh;
  const into = resolve(deps.cwd, flags.into ?? join(deps.userHome, 'Developer'));
  const folder = join(into, slug);
  mustHaveGit(deps.cwd);
  signedInAsSelf(gh);
  const fresh = isEmpty(gh, repo);
  const at = startAt(folder, repo);
  if (!fresh && at !== 'ours')
    throw new CliError(`${repoName(repo)} has work in it already, so it was not started again.`, {
      code: 'already_started',
      fix: `Run design-hub work --studio ${door.address} --client ${flags.client} --project ${slug}: it gets the project onto this Mac.`,
    });
  if (at === 'other')
    throw new CliError(`There is already a folder named ${slug} in ${into}, and it is not this project.`, {
      code: 'folder_exists',
      fix: 'Leave that folder as it is. Ask the user where else the project can go, then run this again with --into <that folder>.',
    });
  if (fresh) {
    makeFolder(folder, repo, flags.track, deps.scaffold);
    await link({ ...flags, name: undefined, repo: undefined }, { ...deps, root: folder });
    firstPush(folder, repo, ['.gitignore', LINK_FILE]);
  }
  return {
    studio: door.address,
    client: flags.client,
    project: slug,
    repo: repoName(repo),
    folder,
    state: fresh ? 'made' : 'kept',
    next: `The project is in ${folder}, pushed and linked. Run design-hub work --studio ${door.address} --client ${flags.client} --project ${slug} and do what it says next: it carries on in a session in that folder.`,
  };
}

/** A request removed, by its id: by the person who asked, or the owner. */
export async function drop(flags: Flags, deps: ProjectDeps) {
  if (!isStudioClient(flags.client))
    throw badName(
      `${flags.client} cannot be a client.`,
      [STUDIO_CLIENT_SLUG],
      'Name the client by its slug.',
    );
  if (!isRequestId(flags.request))
    throw badName(
      'Name the request with --request <its id>.',
      ['request: the id project new answered, or the one in Create it’s prompt'],
      'Use the request id project new answered when it asked for the project.',
    );
  const studio = named(flags.studio, null, deps);
  const door = openDoor(deps, studio.id, { client: flags.client });
  const r = (await door.call('requests.remove', { id: flags.request })).request as {
    id: string;
    name: string;
  };
  return {
    studio: door.address,
    client: flags.client,
    removed: { id: r.id, name: r.name },
    next: `Tell the user ${r.name} is off the studio page. Nothing was created or removed on GitHub.`,
  };
}

/** A project's name changed (projects.rename): the name checked here first, so nothing that fails is sent. */
export async function rename(flags: Flags, deps: ProjectDeps) {
  const fix =
    'Ask the user for the project’s new name in plain words, 80 characters at most, then run this again with --project <its slug> --name "<the name>".';
  if (!isStudioClient(flags.client))
    throw badName(
      `${flags.client} cannot be a client.`,
      [STUDIO_CLIENT_SLUG],
      'Name the client by its slug.',
    );
  const checked = checkProjectInput({ name: flags.name, slug: flags.project });
  if (!checked.ok) throw badName('That cannot be a project’s slug or name.', checked.problems, fix);
  const { slug, name } = checked.value;
  const before = readLink(deps.root);
  const studio = named(flags.studio, before, deps);
  const door = openDoor(deps, studio.id, { client: flags.client, project: slug });
  // The name before, for the answer; a site without projects.rename answers an unknown op, which the door names.
  const was = ((await door.call('projects.get')).project as Partial<Shown> | null)?.name;
  const done = await door.call('projects.rename', { name });
  const project = done.project as Partial<Shown> | null;
  if (typeof project?.name !== 'string' || (done.record !== 'renamed' && done.record !== 'kept'))
    throw siteTooOld(null);
  return {
    studio: door.address,
    client: flags.client,
    project: { slug, name: project.name },
    record: done.record,
    was: typeof was === 'string' ? was : null,
    address: `https://${done.host}/${slug}/`,
    next:
      done.record === 'kept'
        ? `Tell the user the project is already named ${project.name}.`
        : `Tell the user the project is now named ${project.name} on the studio page and on the client’s hub, with no share needed. Its address is the same.`,
  };
}

/** project link; new, setup, drop and rename answer in shapes of their own, which main runs. */
export async function run({ positionals: [action], flags }: Args<typeof spec>, deps: ProjectDeps) {
  if (action !== 'link')
    throw new CliError(`Unknown action ${action}.`, { fix: 'link, new, setup, drop or rename' });
  return link(flags, deps);
}

export const main = (args: Args<typeof spec>) => {
  const deps = { ...realProjectDeps(), gh: realGh };
  const [action] = args.positionals;
  if (action === 'new') return newProject(args.flags, deps);
  if (action === 'setup') return setup(args.flags, { ...deps, userHome: homedir(), scaffold: realScaffold });
  if (action === 'drop') return drop(args.flags, deps);
  if (action === 'rename') return rename(args.flags, deps);
  return run(args, deps);
};
