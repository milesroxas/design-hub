#!/usr/bin/env node
/// <reference types="node" />
// The studio's GitHub side (M5, M6, M19), with the owner's own sign-in in
// `gh` on their Mac: the studio site never holds a GitHub token.
//
//   github home --home <account>   in the studio folder: where the studio's
//                                  repos live. Reads on GitHub whether it is
//                                  an org or a person's account and, on an
//                                  org, whether members may create repos and
//                                  its base permission, which must be none;
//                                  makes the studio's one team on an org;
//                                  records the home in studio.json and in the
//                                  studio's store. Run again to change it:
//                                  no repo moves, and existing repos keep
//                                  their access where they are.
//   github run                     on the owner's Mac: reads the changes the
//                                  studio is waiting for through the Mac
//                                  door, checks every name again, makes each
//                                  with fixed `gh api` calls and reports it
//                                  done: access given, and access taken from
//                                  someone removed from the studio. On an org
//                                  it reads the base permission before each
//                                  change, and the admin:org scope before
//                                  any removal from the org.
//
// Nothing here builds a call from what anyone typed: every path is made of
// names that passed GitHub's rules, and a repo is always `<owner>/<name>`
// from repoOf, never a bare name.
import {
  type Change,
  changeText,
  checkHome,
  checkPending,
  type GithubHome,
  ofHome,
  type Pending,
  teamOf,
} from '../core/review/github.ts';
import { isGithub, KEY_HOLDER, repoOf } from '../core/review/model.ts';
import { localStudio } from '../server/local.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type Gh, type GhAnswer, ghApi, githubDown, realGh, signedIn } from './lib/gh.ts';
import { readItem } from './lib/keychain.ts';
import { type ProjectDeps, readLink, realProjectDeps } from './lib/linked.ts';
import { macCall, studioAddress } from './lib/mac.ts';
import { type DoorCall, openDoor } from './lib/review.ts';
import { openReview } from './lib/studio-deps.ts';
import { findStudio, joinedAt, joinedOf, writeStudio } from './lib/studios.ts';

export const spec = {
  name: 'github',
  summary:
    'The studio’s GitHub side, with the owner’s own gh sign-in. home: in the studio folder, set the GitHub org or account the studio’s repos live in. run: on the owner’s Mac, make the GitHub changes the studio is waiting for, such as giving a studio person write access to a repo, or taking it from someone removed from the studio.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'home: in the studio folder, with --home. Reads the account on GitHub (an org or a person’s own; on an org whether members may create repos and its base permission, which must be No permission), makes the studio’s team on an org, and records the home in studio.json and the studio’s store, and answers how many access changes wait. Run it again to change the home: no repo moves, and repos already given keep their access. run: in a project linked to the studio, or anywhere with --studio. Reads the waiting changes from the studio, checks every name, makes each with gh and reports it done: access given, and access taken from someone removed from the studio (off a repo, an open invite cancelled; on an org, out of the org, which needs gh’s admin:org scope). Only the owner’s Mac may.',
    },
  ],
  flags: {
    home: {
      type: 'string',
      description: 'For home: the GitHub org or account the studio’s repos live in, such as acme-studio.',
    },
    studio: {
      type: 'string',
      description:
        'For home: the studio’s slug; absent, the studio folder this runs in. For run: the studio’s address, as design-hub join takes it; absent, the studio of the project this runs in.',
    },
  },
  output:
    'home: { ok, studio, home: { login, kind: org | user, create (org members may create repos), team (org only) }, waiting (changes for github run to make) }. run: { ok, studio (its address), home, done: [{ id, change (in words), state: added | invited (sent now, waits to be accepted) | open (sent before, not accepted yet) | removed (access taken away, or an open invite cancelled) | already (there already, or already gone) }], failed: [{ id, change, code, fix }] (GitHub refused that change; the run went on), left (changes still waiting: failed, invited and open) }; with nothing waiting, done is empty. A stop: { ok: false, error, code, fix, done, failed, notRun (the changes it did not reach, in words) }, code one of gh_missing, gh_signed_out, gh_wrong_account, gh_scope, own_account (a removal named gh’s own account; that change alone fails), unknown_user, unknown_home, org_base_permission, team_missing, repo_unreachable, github_refused, github_down, bad_name, no_home, not_owner, not_joined, studio_down.',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];

/** What github reaches: the studio commands' and a Mac's, and gh, which tests replace with a fake GitHub. */
export type GithubDeps = ProjectDeps & { gh: Gh };

export const wrongAccount = (me: string, home: string) =>
  new CliError(`gh is signed in as ${me}, which cannot manage ${home} on GitHub.`, {
    code: 'gh_wrong_account',
    fix: `Ask the user to sign gh in as ${home}’s owner (gh auth login), then run this again.`,
  });

const unknownHome = (login: string) =>
  new CliError(`GitHub has no account or org named ${login}.`, {
    code: 'unknown_home',
    fix: 'Check the name with the user, then run github home again.',
  });

/**
 * Reads an org as its owner sees it, and stops unless its members are
 * fenced (answer 6): only an owner reads the base permission, so none means
 * this sign-in cannot manage it; anything but `none` lets every member read
 * every repo in the org.
 */
export function fencedOrg(gh: Gh, org: string, me: string): Record<string, unknown> {
  const read = ghApi(gh, 'GET', `/orgs/${org}`);
  if (read.status === 404) throw unknownHome(org);
  if (read.status !== 200 || !read.body) throw githubDown();
  const base = read.body.default_repository_permission;
  if (typeof base !== 'string') throw wrongAccount(me, org);
  if (base !== 'none')
    throw new CliError(
      `Every member of ${org} can see every repo in it: its base permission is ${base}. A studio’s org must keep members to the repos they are given.`,
      {
        code: 'org_base_permission',
        fix: `Ask the user to set Base permissions to No permission at https://github.com/organizations/${org}/settings/member_privileges, then run this again.`,
      },
    );
  return read.body;
}

/** The studio's team in the org, made when it is not there yet. */
function teamUp(gh: Gh, org: string, team: string): 'kept' | 'created' {
  const read = ghApi(gh, 'GET', `/orgs/${org}/teams/${team}`);
  if (read.status === 200) return 'kept';
  if (read.status !== 404) throw githubDown();
  const made = ghApi(gh, 'POST', `/orgs/${org}/teams`, { name: team, privacy: 'closed' });
  if (made.status === 201 && made.body?.slug === team) return 'created';
  if (made.status === 403 || made.status === 404)
    throw new CliError(`gh cannot make teams in ${org}.`, {
      code: 'gh_wrong_account',
      fix: `Ask the user to sign gh in as an owner of ${org}, or to add the scope once: gh auth refresh -h github.com -s admin:org. Then run this again.`,
    });
  throw new CliError(`GitHub did not make the team ${team} in ${org}.`, {
    code: 'github_refused',
    fix: `Ask the user to make a team with the slug ${team} at https://github.com/orgs/${org}/teams, then run this again.`,
  });
}

/** The home GitHub says `login` is, read with the owner's sign-in; on an org, its team made. */
function readHome(gh: Gh, login: string, studioSlug: string): Omit<GithubHome, 'at'> {
  const me = signedIn(gh);
  const account = ghApi(gh, 'GET', `/users/${login}`);
  if (account.status === 404) throw unknownHome(login);
  const type = account.body?.type;
  const name = account.body?.login;
  if (account.status !== 200 || typeof name !== 'string' || !isGithub(name)) throw githubDown();
  if (type !== 'Organization') {
    if (me.toLowerCase() !== name.toLowerCase()) throw wrongAccount(me, name);
    return { login: name, kind: 'user', create: false, team: null };
  }
  const org = fencedOrg(gh, name, me);
  // A studio's slug is kebab-case, so its team's name is a slug GitHub keeps as it is.
  const team = teamOf(studioSlug);
  teamUp(gh, name, team);
  return { login: name, kind: 'org', create: org.members_can_create_repositories === true, team };
}

async function setHome(flags: Flags, deps: GithubDeps) {
  if (!isGithub(flags.home))
    throw new CliError('Name the GitHub org or account with --home, such as acme-studio.', {
      code: 'bad_name',
      fix: 'Ask the user where the studio’s repos live on GitHub, then run github home --home <account>.',
    });
  const studio = findStudio(deps.home, flags.studio, deps.cwd);
  const home = readHome(deps.gh, flags.home, studio.config.slug);
  const review = await openReview(deps, studio);
  const set = await review.setGithubHome(localStudio(KEY_HOLDER, studio.config.name), home);
  // The store first: studio.json names a home only once the site has it.
  writeStudio(studio.dir, { ...studio.config, github: home.login });
  return {
    studio: studio.config.slug,
    home: { login: set.login, kind: set.kind, create: set.create, team: set.team },
    waiting: set.waiting,
  };
}

/**
 * What one change came to: given now, an invite sent (it stays on the
 * studio's list until it is accepted), an invite sent before and still open,
 * taken away, or there (or gone) already.
 */
type State = 'added' | 'invited' | 'open' | 'removed' | 'already';

/** Stops for a change GitHub refused: the user unknown, the repo or team out of reach, or anything else. */
function refused(gh: Gh, answer: GhAnswer, c: Change, me: string): CliError {
  if (answer.status === 401)
    return new CliError('gh is signed out.', {
      code: 'gh_signed_out',
      fix: 'gh auth login, then run this again.',
    });
  if (answer.status === 403) return wrongAccount(me, 'org' in c ? c.org : c.repo);
  if (answer.status === 0) return githubDown();
  if ('user' in c && answer.status === 404 && ghApi(gh, 'GET', `/users/${c.user}`).status === 404)
    return new CliError(`GitHub has no account named ${c.user}, so ${changeText(c)} cannot be done.`, {
      code: 'unknown_user',
      fix: `Tell the user that ${c.user} is not a GitHub username. They can change it on the studio’s people page, in that person’s menu.`,
    });
  if (answer.status === 404 && c.kind === 'member')
    return new CliError(`The team ${c.team} is not in ${c.org}.`, {
      code: 'team_missing',
      fix: 'In the studio folder, run design-hub github home again: it makes the team. Then run this again.',
    });
  if (answer.status === 404 && 'repo' in c)
    return new CliError(`gh cannot reach ${c.repo} as ${me}.`, {
      code: 'repo_unreachable',
      fix: `Check ${c.repo} is on GitHub and ${me} owns it, then run this again.`,
    });
  return new CliError(`GitHub refused: ${changeText(c)}.`, {
    code: 'github_refused',
    fix: 'Tell the user what was refused. Run this again once it is sorted.',
  });
}

/** The repo's open invites (`read`, as GitHub answered) and the ids of those to `user`, each a number GitHub gave. */
function invitesTo(gh: Gh, repo: { owner: string; name: string }, user: string) {
  const read = ghApi(gh, 'GET', `/repos/${repo.owner}/${repo.name}/invitations`);
  const ids = (read.status === 200 ? (read.list ?? []) : []).flatMap((i) => {
    const v = i as { id?: unknown; invitee?: { login?: unknown } } | null;
    const login = v?.invitee?.login;
    const mine = typeof login === 'string' && login.toLowerCase() === user.toLowerCase();
    return mine && Number.isSafeInteger(v?.id) && (v?.id as number) > 0 ? [v?.id as number] : [];
  });
  return { read, ids };
}

function addTeamRepo(gh: Gh, c: Extract<Change, { kind: 'team-repo' }>, me: string): State {
  const repo = repoOf(c.repo);
  if (!repo) throw badName();
  const put = ghApi(gh, 'PUT', `/orgs/${c.org}/teams/${c.team}/repos/${repo.owner}/${repo.name}`, {
    permission: 'push',
  });
  if (put.status === 204) return 'added';
  throw refused(gh, put, c, me);
}

/** A team member: active is done; an invite still pending is left alone; neither, invited (again). */
function addMember(gh: Gh, c: Extract<Change, { kind: 'member' }>, me: string): State {
  const at = `/orgs/${c.org}/teams/${c.team}/memberships/${c.user}`;
  const there = ghApi(gh, 'GET', at);
  if (there.status === 200) return there.body?.state === 'active' ? 'already' : 'open';
  const put = ghApi(gh, 'PUT', at, { role: 'member' });
  if (put.status === 200 || put.status === 201) return put.body?.state === 'active' ? 'added' : 'invited';
  throw refused(gh, put, c, me);
}

/** A collaborator: one already is done; an invite sent before and still open is left alone; else invited (again). */
function addCollaborator(gh: Gh, c: Pending & Extract<Change, { kind: 'collaborator' }>, me: string): State {
  const repo = repoOf(c.repo);
  if (!repo) throw badName();
  const at = `/repos/${repo.owner}/${repo.name}/collaborators/${c.user}`;
  const there = ghApi(gh, 'GET', at);
  if (there.status === 204) return 'already';
  if (c.invited && invitesTo(gh, repo, c.user).ids.length) return 'open';
  const put = ghApi(gh, 'PUT', at, { permission: 'push' });
  if (put.status === 201) return 'invited';
  if (put.status === 204) return 'already';
  throw refused(gh, put, c, me);
}

/** A removal never takes the account gh is signed in as: the owner's own. */
function notMe(c: Extract<Change, { user: string }>, me: string): void {
  if (c.user.toLowerCase() === me.toLowerCase())
    throw new CliError(`${c.user} is the account gh is signed in as, so it was not removed.`, {
      code: 'own_account',
      fix: `Tell the user the studio asked to take access from ${c.user}, their own account, and nothing was changed. On the studio’s people page, check who has that username.`,
    });
}

/**
 * Someone removed, off a repo: each open invite of theirs cancelled, then
 * their access, if they have it. The invites are read first. gh is signed
 * in as the home (mayChange), which owns every repo in it, so a 404 there
 * is a repo deleted on GitHub: nobody has access to it, and the removal is
 * done.
 */
function removeCollaborator(gh: Gh, c: Extract<Change, { kind: 'remove-collaborator' }>, me: string): State {
  const repo = repoOf(c.repo);
  if (!repo) throw badName();
  notMe(c, me);
  const { read, ids } = invitesTo(gh, repo, c.user);
  if (read.status === 404) return 'already';
  if (read.status !== 200) throw refused(gh, read, c, me);
  const drop = (path: string) => {
    const gone = ghApi(gh, 'DELETE', path);
    if (gone.status !== 204) throw refused(gh, gone, c, me);
  };
  for (const id of ids) drop(`/repos/${repo.owner}/${repo.name}/invitations/${id}`);
  const at = `/repos/${repo.owner}/${repo.name}/collaborators/${c.user}`;
  const there = ghApi(gh, 'GET', at).status === 204;
  if (there) drop(at);
  return there || ids.length ? 'removed' : 'already';
}

/** Someone removed, out of the org (answer 7): a member, or an invite still open, which GitHub cancels. Neither: already gone. */
function removeMember(gh: Gh, c: Extract<Change, { kind: 'remove-member' }>, me: string): State {
  notMe(c, me);
  const at = `/orgs/${c.org}/memberships/${c.user}`;
  const there = ghApi(gh, 'GET', at);
  if (there.status === 404) return 'already';
  if (there.status !== 200) throw refused(gh, there, c, me);
  const gone = ghApi(gh, 'DELETE', at);
  if (gone.status === 204) return 'removed';
  throw refused(gh, gone, c, me);
}

/** One change, by its fixed calls. */
function apply(gh: Gh, c: Pending, me: string): State {
  if (c.kind === 'team-repo') return addTeamRepo(gh, c, me);
  if (c.kind === 'member') return addMember(gh, c, me);
  if (c.kind === 'remove-collaborator') return removeCollaborator(gh, c, me);
  if (c.kind === 'remove-member') return removeMember(gh, c, me);
  return addCollaborator(gh, c, me);
}

/**
 * Before anyone is removed from an org: gh's sign-in must hold the admin:org
 * scope, which GitHub names in the X-OAuth-Scopes header. A token that names
 * no scopes (one made on GitHub's site) is left to GitHub to answer.
 */
function mayRemoveFromOrg(gh: Gh, org: string): void {
  const scopes = ghApi(gh, 'GET', '/user').ran.stdout.match(/^x-oauth-scopes:(.*)$/im)?.[1];
  if (scopes === undefined || scopes.split(',').some((s) => s.trim() === 'admin:org')) return;
  throw new CliError(`gh cannot remove people from ${org} yet: its sign-in needs the admin:org scope.`, {
    code: 'gh_scope',
    fix: 'Ask the user to run gh auth refresh -h github.com -s admin:org in a terminal and approve it in the browser. Then run this again.',
  });
}

const badName = () =>
  new CliError('A waiting GitHub change holds a name GitHub would not take. Nothing was run.', {
    code: 'bad_name',
    fix: 'Tell the user. Nothing was changed on GitHub; ask the studio’s owner to check the studio’s people and repos.',
  });

/** The studio `run` acts on: by --studio's address, the one this Mac joined there; else the linked project's. */
function studioOf(flags: Flags, deps: GithubDeps): string {
  if (flags.studio !== undefined) {
    const address = studioAddress(flags.studio);
    const id = joinedAt(deps.home, address);
    if (!id)
      throw new CliError('This Mac has not joined that studio.', {
        code: 'not_joined',
        fix: `Run design-hub join --studio ${address}, then run this again.`,
      });
    return id;
  }
  const link = readLink(deps.root);
  if (!link)
    throw new CliError(
      'Name the studio: run this in a project linked to it, or give --studio <its address>.',
      {
        code: 'not_joined',
        fix: 'Run design-hub github run --studio <the studio’s address>.',
      },
    );
  return link.id;
}

/** The waiting list as the door answered it, every name checked again before anything runs (M19). */
function readPending(answer: Record<string, unknown>): { home: GithubHome | null; changes: Pending[] } {
  const home = answer.home === null ? null : checkHome(answer.home);
  if (answer.home !== null && !home) throw badName();
  const raw = Array.isArray(answer.changes) ? answer.changes : [];
  const changes = raw.map(checkPending);
  if (changes.some((c) => c === null || !home || !ofHome(home, c))) throw badName();
  return { home: home && { ...home, at: '' }, changes: changes as Pending[] };
}

/** Before an access change on an org, its base permission again (answer 6); on a personal home, gh must be signed in as it. */
function mayChange(gh: Gh, home: Pick<GithubHome, 'login' | 'kind'>, me: string): void {
  if (home.kind === 'org') fencedOrg(gh, home.login, me);
  else if (me.toLowerCase() !== home.login.toLowerCase()) throw wrongAccount(me, home.login);
}

async function runChanges(flags: Flags, deps: GithubDeps) {
  const { address, call } = openDoor(deps, studioOf(flags, deps), {});
  const { home, changes } = readPending(await call('github.pending'));
  if (!home)
    throw new CliError('The studio has no GitHub home yet.', {
      code: 'no_home',
      fix: 'In the studio folder, run design-hub github home --home <the GitHub org or account its repos live in>.',
    });
  const out: Progress = { done: [], failed: [] };
  if (changes.length) await runEach(deps.gh, call, home, changes, out);
  return { studio: address, home: home.login, ...out, left: left(out) };
}

/** What a run made so far: each change made or invited, and each GitHub refused, with its code and fix. */
type Progress = {
  done: { id: string; change: string; state: State }[];
  failed: { id: string; change: string; code: unknown; fix: unknown }[];
};

/** How many changes still wait after the run: those refused, and invites not accepted yet. */
const left = (out: Progress) =>
  out.failed.length + out.done.filter((d) => d.state === 'invited' || d.state === 'open').length;

/** A refusal about one change: the run notes it and goes on to the next. Anything else stops the run. */
const ONE_CHANGE = new Set([
  'unknown_user',
  'team_missing',
  'repo_unreachable',
  'github_refused',
  'own_account',
]);

/** Makes one change and reports it to the studio, one at a time, so a run that stops leaves only what it did not make. */
async function runOne(
  gh: Gh,
  call: DoorCall,
  home: Pick<GithubHome, 'login' | 'kind'>,
  c: Pending,
  me: string,
) {
  mayChange(gh, home, me);
  const state = apply(gh, c, me);
  if (state === 'invited') await call('github.done', { invited: [c.id] });
  else if (state !== 'open') await call('github.done', { ids: [c.id] });
  return state;
}

async function runEach(
  gh: Gh,
  call: DoorCall,
  home: Pick<GithubHome, 'login' | 'kind'>,
  changes: Pending[],
  out: Progress,
) {
  const me = signedIn(gh);
  // Checked before the first change, so a missing scope stops the run before it makes anything.
  if (changes.some((c) => c.kind === 'remove-member'))
    try {
      mayRemoveFromOrg(gh, home.login);
    } catch (error) {
      throw stopped(error, out, changes);
    }
  for (const [i, c] of changes.entries()) {
    try {
      out.done.push({ id: c.id, change: changeText(c), state: await runOne(gh, call, home, c, me) });
    } catch (error) {
      const detail = error instanceof CliError ? error.detail : {};
      if (!ONE_CHANGE.has(String(detail.code))) throw stopped(error, out, changes.slice(i));
      out.failed.push({ id: c.id, change: changeText(c), code: detail.code, fix: detail.fix });
    }
  }
}

/** A stop that says what the run already made and what it did not reach. */
function stopped(error: unknown, out: Progress, notRun: Pending[]): unknown {
  if (error instanceof CliError) error.detail = { ...error.detail, ...out, notRun: notRun.map(changeText) };
  return error;
}

/** How long the session hook waits for the studio: a session never waits on it longer. */
const ASK_WITHIN = 3000;

/**
 * The session hook's ask (section 3): in a project linked to a studio this
 * Mac joined, the studio's waiting GitHub changes, for the owner's Mac
 * alone. One line for the user naming each change and its username, and
 * for Claude, to say it and run `github run`. Null, so the hook says
 * nothing, for anything else: no link, not joined, not the owner, nothing
 * waiting, a name that fails a check, or a studio that does not answer
 * within ASK_WITHIN.
 */
export async function githubAsk(
  deps: Pick<ProjectDeps, 'home' | 'root' | 'mac'>,
): Promise<{ systemMessage: string; additionalContext: string } | null> {
  try {
    const link = readLink(deps.root);
    const joined = link ? joinedOf(deps.home, link.id) : null;
    const token = link && joined ? readItem(deps.mac.security, 'token', link.id) : null;
    if (!joined || !token) return null;
    const answer = await macCall(
      deps.mac.fetch,
      joined.address,
      'github.pending',
      {},
      { token, within: ASK_WITHIN },
    );
    if (answer.status !== 200) return null;
    const { home, changes } = readPending(answer.body);
    // An invite already sent waits for its person: the hook names only what has not been sent yet.
    const fresh = changes.filter((c) => !c.invited);
    if (!home || !fresh.length) return null;
    const words = fresh.map(changeText).join('; ');
    return {
      systemMessage: `GitHub changes waiting for you: ${words}.`,
      additionalContext: `The studio at ${joined.address} has GitHub changes waiting for this Mac, its owner's: ${words}. Tell the user in one line what will change, naming each username, then run design-hub github run in this project. It makes each change with the user's own gh sign-in and says what it did.`,
    };
  } catch {
    return null;
  }
}

export async function run({ positionals: [action], flags }: Args<typeof spec>, deps: GithubDeps) {
  if (action === 'home') return setHome(flags, deps);
  if (action === 'run') return runChanges(flags, deps);
  throw new CliError(`Unknown action ${action ?? ''}.`.trim(), { fix: 'home or run' });
}

export const main = (args: Args<typeof spec>) => run(args, { ...realProjectDeps(), gh: realGh });
