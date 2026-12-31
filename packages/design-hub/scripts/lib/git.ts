/// <reference types="node" />
// The share rule of M10 and M18 on the Mac, for a project whose repo the
// studio records: the project's folder is in a git work tree whose origin
// is that repo (the folder may be the work tree's top or a folder inside
// it, as in a monorepo), HEAD is the pushed tip of the repo's default
// branch, nothing in that work tree is uncommitted or untracked, and the
// live share's commit is in this copy's history. The site cannot read git,
// so this guards against accidents; the claim of M17 is what the site
// enforces. Git runs with spawnSync and no shell, its arguments an array,
// and never waits for a person: no terminal prompt, ssh in batch mode
// unless the person set their own ssh command, and a time limit well
// under Claude's. Each stop says in plain words what is wrong and what
// Claude offers to do, with a code and a fix; none shows git's own words,
// and no fix offers to repoint or add a remote. The fetch always uses the
// copy's own origin.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { type Repo, repoName, repoOf, sameRepo } from '../../core/review/model.ts';
import { CliError } from './cli.ts';

/** What one git run answered: whether it worked, what it printed (never shown to anyone), and whether it ran out of time. */
type Ran = { ok: boolean; out: string; late: boolean };
type Git = (args: string[]) => Ran;

/** How long one git run may take: a fetch past it is waiting on a sign-in or a network, and Claude stops a command at two minutes. */
const GIT_WITHIN = 60_000;

/** The stop for a Mac with no git, which a project with a repo needs. */
const noGit = () =>
  new CliError('Git is not installed on this Mac. A project with a repo needs it.', {
    code: 'no_git',
    fix: 'Offer to install it: xcode-select --install installs git on a Mac. Then run this again.',
  });

/** One git run in `root` with `env`, no shell. Throws noGit when git is missing. */
function runIn(root: string, env: NodeJS.ProcessEnv, args: string[]): Ran {
  const ran = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    timeout: GIT_WITHIN,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  const error = ran.error as NodeJS.ErrnoException | undefined;
  if (error?.code === 'ENOENT') throw noGit();
  return { ok: ran.status === 0, out: (ran.stdout ?? '').trimEnd(), late: error?.code === 'ETIMEDOUT' };
}

/**
 * Git in `root` that never waits for a person: no terminal prompt, and ssh
 * in batch mode, so a key that needs a passphrase fails at once instead of
 * asking. A person's own ssh command (GIT_SSH_COMMAND, GIT_SSH or
 * core.sshCommand) is left as it is.
 */
function gitIn(root: string): Git {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const own =
    env.GIT_SSH_COMMAND || env.GIT_SSH || runIn(root, env, ['config', '--get', 'core.sshCommand']).ok;
  if (!own) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  return (args) => runIn(root, env, args);
}

/** A commit as git prints it: 40 hex, or 64 in a SHA-256 repo. */
export const isCommit = (v: unknown): v is string =>
  typeof v === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** The top folder of the git work tree the folder is in, or null outside one. */
function topOf(git: Git): string | null {
  const top = git(['rev-parse', '--show-toplevel']);
  return top.ok && top.out ? top.out : null;
}

/** The commit HEAD names, or null (no commit yet). */
function headOf(git: Git): string | null {
  const head = git(['rev-parse', '--verify', '--quiet', 'HEAD']);
  return head.ok && isCommit(head.out) ? head.out : null;
}

/**
 * The commit a share of a project with no repo recorded sends: HEAD when
 * the project's root is the top of its own git work tree, else null (no
 * git, no repo, or a folder inside some other repo, which is not that
 * repo's commit).
 */
export function commitOf(root: string): string | null {
  try {
    const git = gitIn(root);
    const top = topOf(git);
    return top && real(top) === real(root) ? headOf(git) : null;
  } catch {
    return null;
  }
}

/** An origin address with any user, password or token taken out, to name it safely. */
const shown = (url: string) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1');

/** GitHub's own hosts: the web and git host, and its ssh host on port 443. */
const GITHUB_HOSTS = new Set(['github.com', 'ssh.github.com']);
/** A plain host name, so it can never read as an option to ssh. */
const PLAIN_HOST = /^[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9](?:[a-z0-9-]{0,62}))*$/i;

/**
 * Whether an ssh host is GitHub: one of its own, or an alias in the
 * person's ssh settings whose hostname is (`ssh -G`, which reads the
 * settings and connects to nothing).
 */
function isGithubSsh(host: string): boolean {
  if (GITHUB_HOSTS.has(host.toLowerCase())) return true;
  if (!PLAIN_HOST.test(host)) return false;
  const ran = spawnSync('ssh', ['-G', host], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const name = (ran.stdout ?? '').match(/^hostname (\S+)$/m)?.[1];
  return ran.status === 0 && !!name && GITHUB_HOSTS.has(name.toLowerCase());
}

/** The GitHub repo an origin address names, in its https, ssh or scp form, or null for anything else. */
function repoOfOrigin(url: string): Repo | null {
  const at = (owner: string, name: string) => repoOf(`${owner}/${name.replace(/\.git$/i, '')}`);
  const https = url.match(/^https:\/\/(?:[^/]*@)?(?:www\.)?github\.com\/([^/]+)\/([^/]+?)\/?$/i);
  if (https) return at(https[1], https[2]);
  const ssh =
    url.match(/^ssh:\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)\/?$/i) ??
    url.match(/^(?:[^/@:]+@)?([^/:]+):([^/]+)\/([^/]+?)\/?$/);
  return ssh && isGithubSsh(ssh[1]) ? at(ssh[2], ssh[3]) : null;
}

/**
 * Where a folder is in git: the top of its work tree, its origin's address
 * as git uses it (insteadOf applied, read with no network), and the GitHub
 * repo origin names: the address git uses, or else the one the person wrote,
 * so a rewrite to an ssh alias or a mirror of that repo still reads as it.
 */
type Origin = { top: string | null; url: string | null; repo: Repo | null };

function originIn(git: Git): Origin {
  const top = topOf(git);
  const written = top ? git(['config', '--get', 'remote.origin.url']) : null;
  if (!top || !written?.ok || !written.out) return { top, url: null, repo: null };
  const used = git(['ls-remote', '--get-url', 'origin']);
  const address = used.ok && used.out ? used.out : written.out;
  return { top, url: address, repo: repoOfOrigin(address) ?? repoOfOrigin(written.out) };
}

const github = (repo: Repo) => `github.com/${repoName(repo)}`;

/**
 * Checks, before `project link --repo` sends anything, that this folder is
 * in a git work tree whose origin is that repo. Otherwise it stops, and
 * nothing is recorded.
 */
export function mustLinkFrom(root: string, repo: Repo): void {
  const at = originIn(gitIn(root));
  if (at.repo && sameRepo(at.repo, repo)) return;
  const fix = `Give --repo the repo this folder’s origin names, or run project link in a copy of ${github(repo)}, or leave --repo out.`;
  if (!at.top)
    throw new CliError(
      `This folder is not in a git repo, so it is not a copy of ${repoName(repo)}. Nothing was recorded.`,
      {
        code: 'repo_not_origin',
        fix,
      },
    );
  throw new CliError(
    `This folder’s origin is ${at.url ? shown(at.url) : 'not set'}, not ${repoName(repo)}. Nothing was recorded.`,
    { code: 'repo_not_origin', fix },
  );
}

/** The project's repo as the studio records it, and who recorded it, if known. */
export type Recorded = { repo: Repo; by: string | null };

/**
 * Stops unless the project's folder is in a git work tree whose origin is
 * the recorded repo, naming the repo, who recorded it and this copy's
 * origin. It never offers to change origin: the two ways out are a
 * corrected record, by whoever may change it, or a copy of the right repo.
 */
function mustBeCopy(git: Git, { repo, by }: Recorded): void {
  const at = originIn(git);
  if (at.repo && sameRepo(at.repo, repo)) return;
  const recorded = `${repoName(repo)}${by ? `, recorded by ${by}` : ''}`;
  const fix = `Do not change origin or add a remote. Tell the user which way out fits. If ${repoName(repo)} is the wrong repo, ${by ? `${by} or the studio’s owner` : 'the studio’s owner'} runs design-hub project link with --repo set to the right one. If this copy is the wrong one, work from a copy of ${github(repo)} instead.`;
  if (!at.top)
    throw new CliError(`This project’s folder is not in a git repo, so it is not a copy of ${recorded}.`, {
      code: 'not_a_clone',
      fix,
    });
  throw new CliError(
    at.url
      ? `This copy’s origin is ${shown(at.url)}, but the project’s repo is ${recorded}.`
      : `This copy has no origin, so share cannot tell whether it is a copy of ${recorded}.`,
    { code: 'wrong_origin', fix },
  );
}

/** The stop for a fetch or a read of GitHub that failed, or ran out of time: plain words, never git's. */
const notFetched = (repo: Repo, late: boolean) =>
  new CliError(
    late
      ? `GitHub did not answer for ${repoName(repo)} within a minute, so nothing was shared.`
      : `Could not fetch ${repoName(repo)} from GitHub.`,
    {
      code: 'fetch_failed',
      fix: `This Mac must be online and signed in to GitHub with access to ${github(repo)}. gh auth status says who is signed in, and gh auth login signs in. Then share again.`,
    },
  );

/** A branch name safe to print in a command: letters, digits, `.`, `_`, `-` and `/`, no `-` first, no `..`. */
const SAFE_BRANCH = /^(?!-)(?!.*\.\.)[\w./-]+$/;

/** The default branch as a stop names it: its name and the commands that use it, or words alone for a name that is not safe to print. */
type Branch = { name: string; tip: string; say: string; safe: boolean };

/** The repo's default branch and its tip, as GitHub has them now, after a fetch of origin. */
function fetched(git: Git, repo: Repo): Branch {
  const fetch = git(['fetch', '--quiet', 'origin']);
  if (!fetch.ok) throw notFetched(repo, fetch.late);
  const remote = git(['ls-remote', '--symref', 'origin', 'HEAD']);
  if (!remote.ok) throw notFetched(repo, remote.late);
  const name = remote.out.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1];
  const tip = remote.out.match(/^([0-9a-f]{40}|[0-9a-f]{64})\tHEAD$/m)?.[1];
  if (!name || !tip)
    throw new CliError(`${repoName(repo)} has nothing on GitHub yet.`, {
      code: 'nothing_pushed',
      fix: `Offer to commit this work and push it to ${github(repo)}. Then share again.`,
    });
  const safe = SAFE_BRANCH.test(name);
  return { name, tip, safe, say: safe ? name : 'the default branch' };
}

/** Whether commit `a` is in the history of `b` (a commit this clone does not have is not). */
const isAncestor = (git: Git, a: string, b: string) => git(['merge-base', '--is-ancestor', a, b]).ok;

/** Who shared the live build and from which commit, as the door answered it. */
export type Live = { by: { name: string }; commit: string | null; at: string } | null;

/**
 * Stops when this copy holds only recent history (a shallow clone) and the
 * live share's commit is not in it: whether it is newer work cannot be
 * told, so it is never called newer work.
 */
function mustSeeLive(git: Git, live: Live): void {
  if (!live?.commit || git(['cat-file', '-e', `${live.commit}^{commit}`]).ok) return;
  if (git(['rev-parse', '--is-shallow-repository']).out !== 'true') return;
  throw new CliError(
    `This copy holds only recent history, so share cannot tell whether ${live.by.name}’s shared work is in it.`,
    {
      code: 'shallow_copy',
      fix: 'Offer to get the full history: git fetch --unshallow origin. Then share again.',
    },
  );
}

/**
 * Stops when the live share's commit is not in this copy's history (M10):
 * someone shared newer work. When it is on the default branch, the fix is to
 * pull; when it is not, only the person who shared it can push it there.
 */
function mustHaveLive(git: Git, live: Live, at: Branch): void {
  if (!live?.commit || isAncestor(git, live.commit, 'HEAD')) return;
  const name = live.by.name;
  const replace = `Replacing ${name}’s work instead takes share --replace ${live.commit}, and only after the user says yes to losing it.`;
  const pull = at.safe ? `git pull origin ${at.name}` : `a pull of ${at.say} from origin`;
  throw new CliError(`${name} shared newer work. Get it first?`, {
    code: 'newer_work',
    shared: { by: name, commit: live.commit, at: live.at },
    fix: isAncestor(git, live.commit, at.tip)
      ? `Offer to get it: ${pull}, then share again. A conflict you cannot resolve goes to the user as two choices, never as conflict markers. ${replace}`
      : `${name}’s shared work is not on ${at.say}. Ask the user to have ${name} push it to ${at.say}, then pull and share again. ${replace}`,
  });
}

/**
 * `--replace <commit>` (M10): it must name the live share's commit in full,
 * and only when that commit is not in this copy's history; otherwise it is
 * refused, as wrong or as not needed.
 */
function mustReplace(git: Git, live: Live, replace: string): void {
  if (!live?.commit)
    throw new CliError('There is nothing to replace. The live share records no commit.', {
      code: 'replace_not_needed',
      fix: 'Run share again without --replace.',
    });
  if (replace !== live.commit)
    throw new CliError(`--replace must name ${live.by.name}’s live commit in full: ${live.commit}.`, {
      code: 'replace_mismatch',
      fix: `Ask the user before replacing ${live.by.name}’s work. With their yes, run share --replace ${live.commit}.`,
    });
  if (isAncestor(git, live.commit, 'HEAD'))
    throw new CliError(`There is nothing to replace. ${live.by.name}’s share is already in this copy.`, {
      code: 'replace_not_needed',
      fix: 'Run share again without --replace.',
    });
}

/** The stop for a copy on another branch, its name printed only when it is safe to. */
function onBranch(on: string, at: Branch): CliError {
  const safe = SAFE_BRANCH.test(on);
  const branch = safe ? `branch ${on}` : 'another branch';
  return new CliError(`This copy is on ${branch}. A share comes from the tip of ${at.say}.`, {
    code: 'not_default_branch',
    fix: `Offer to merge ${safe ? on : 'that branch'} into ${at.say} and push it, then share from ${at.say}.`,
  });
}

/** Stops unless HEAD is the tip of the default branch: names where this copy is and what brings it there. */
function mustBeTip(git: Git, at: Branch): string {
  const head = headOf(git);
  if (head === at.tip) return head;
  const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (branch.ok && branch.out !== at.name) throw onBranch(branch.out, at);
  if (head && isAncestor(git, head, at.tip))
    throw new CliError(`This copy is behind ${at.say} on GitHub.`, {
      code: 'behind',
      fix: `Offer to pull${at.safe ? `: git pull origin ${at.name}.` : ` ${at.say} from origin.`} Then share again.`,
    });
  if (head && isAncestor(git, at.tip, head))
    throw new CliError(`This copy has commits that are not pushed to ${at.say}.`, {
      code: 'not_pushed',
      fix: `Offer to push them${at.safe ? `: git push origin HEAD:${at.name}.` : ` to ${at.say} on origin.`} Then share again.`,
    });
  throw new CliError(`This copy and ${at.say} on GitHub have each moved on.`, {
    code: 'diverged',
    fix: `Offer to pull ${at.say}, merge, and push. A conflict you cannot resolve goes to the user as two choices, never as conflict markers. Then share again.`,
  });
}

/** Stops when anything in the work tree is uncommitted or untracked; ignored files do not count. */
function mustBeClean(git: Git, at: Branch): void {
  const status = git(['status', '--porcelain=v1', '--untracked-files=normal']);
  if (status.ok && !status.out) return;
  throw new CliError('This copy has changes that are not committed.', {
    code: 'uncommitted',
    files: status.out
      .split('\n')
      .filter(Boolean)
      .slice(0, 20)
      .map((line) => line.slice(3)),
    fix: `Offer to commit them and push to ${at.say}, then share again. A file that should never be shared goes in .gitignore instead.`,
  });
}

/**
 * M18 and M10 for a project with a repo recorded, before anything is built:
 * the copy and its origin, a fetch, the live share's commit in its history
 * (or `--replace` naming it), HEAD at the default branch's tip, nothing
 * uncommitted in the work tree. Answers HEAD, the commit the share records.
 */
export function checkCopy(root: string, recorded: Recorded, live: Live, replace?: string): string {
  const git = gitIn(root);
  mustBeCopy(git, recorded);
  const at = fetched(git, recorded.repo);
  mustSeeLive(git, live);
  if (replace) mustReplace(git, live, replace);
  else mustHaveLive(git, live, at);
  const head = mustBeTip(git, at);
  mustBeClean(git, at);
  return head;
}

/** Stops when git is not on this Mac (noGit), before work clones with gh, which needs it. */
export function mustHaveGit(dir: string): void {
  runIn(dir, process.env, ['--version']);
}

/**
 * What `work` made of a copy it found: up to date now, or left as it was,
 * with why in plain words and what Claude offers the person.
 */
export type Latest = { state: 'found' } | { state: 'not_updated'; why: string; offer: string };

const left = (why: string, offer: string): Latest => ({ state: 'not_updated', why, offer });

/**
 * Brings a copy of `repo` up to date for `work` (M9): a fetch of its own
 * origin, then a fast-forward of the default branch when the copy is on it
 * and git can move it on without touching a changed or ignored file. Nothing is ever merged, rebased, stashed or
 * thrown away: a copy that cannot simply move forward is left as it is, and
 * the answer says why, for Claude to sort out with the person.
 */
export function getLatest(folder: string, repo: Repo): Latest {
  const git = gitIn(folder);
  const at = originIn(git);
  if (!at.repo || !sameRepo(at.repo, repo))
    return left(
      `This copy’s origin is ${at.url ? shown(at.url) : 'not set'}, not ${repoName(repo)}.`,
      `work from a copy of ${github(repo)} instead; do not change origin`,
    );
  const fetch = git(['fetch', '--quiet', 'origin']);
  const remote = fetch.ok ? git(['ls-remote', '--symref', 'origin', 'HEAD']) : fetch;
  if (!remote.ok)
    return left(
      `Could not get the latest of ${repoName(repo)} from GitHub.`,
      'check this Mac is online and gh is signed in (gh auth status), then run work again',
    );
  const name = remote.out.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1];
  const tip = remote.out.match(/^([0-9a-f]{40}|[0-9a-f]{64})\tHEAD$/m)?.[1];
  // Nothing on GitHub yet: nothing to get.
  return name && tip ? forward(git, name, tip) : { state: 'found' };
}

/** Moves the copy on to `tip`, the default branch `name` on GitHub, only when it is on that branch and behind it. */
function forward(git: Git, name: string, tip: string): Latest {
  const head = headOf(git);
  // There already, or ahead of GitHub: it holds everything there.
  if (head === tip || (head && isAncestor(git, tip, head))) return { state: 'found' };
  const say = SAFE_BRANCH.test(name) ? name : 'the default branch';
  const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!branch.ok || branch.out !== name)
    return left(
      `This copy is on ${branch.ok && SAFE_BRANCH.test(branch.out) ? `branch ${branch.out}` : 'another branch'}, not ${say}.`,
      `get the latest of ${say} once the work on this branch is where the user wants it`,
    );
  if (!head || !isAncestor(git, head, tip))
    return left(
      `This copy and ${say} on GitHub have each moved on.`,
      `pull ${say} and merge; a conflict you cannot resolve goes to the user as two choices, never as conflict markers`,
    );
  // A fast-forward to the commit GitHub named: it only moves the branch on, never merges, and git
  // refuses it rather than touch a file changed here, or overwrite an ignored one.
  if (!git(['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', tip]).ok)
    return left(
      `This copy has changes of its own that the latest of ${say} would touch.`,
      `commit or set aside those changes with the user, then get the latest of ${say}`,
    );
  return { state: 'found' };
}

/** The first commit create-design-hub makes in a project it made. */
const firstCommit = (folder: string) => `${basename(folder)}: a Design Hub project`;

/**
 * What `project setup` finds where the project goes: nothing, a start of
 * its own (origin is the repo, or a project just made with no origin yet), or
 * something else, which it never touches.
 */
export function startAt(folder: string, repo: Repo): 'nothing' | 'ours' | 'other' {
  if (!existsSync(folder) || !readdirSync(folder).length) return 'nothing';
  const git = gitIn(folder);
  const at = originIn(git);
  if (!at.top || real(at.top) !== real(folder)) return 'other';
  if (at.url) return at.repo && sameRepo(at.repo, repo) ? 'ours' : 'other';
  return git(['log', '--format=%s']).out === firstCommit(folder) ? 'ours' : 'other';
}

/** Points a project `project setup` just made at its new repo; one that points there already is left. */
export function setOrigin(folder: string, repo: Repo): void {
  const git = gitIn(folder);
  if (originIn(git).url) return;
  if (!git(['remote', 'add', 'origin', `https://github.com/${repoName(repo)}.git`]).ok)
    throw notPushed(folder, repo);
}

/** gh answers git's sign-in for GitHub, for this push alone: the person's own git may have none. */
const GH_SIGNS_IN = [
  '-c',
  'credential.https://github.com.helper=',
  '-c',
  'credential.https://github.com.helper=!gh auth git-credential',
];

const notPushed = (folder: string, repo: Repo) =>
  new CliError(`The project is in ${folder}, but it could not be sent to ${repoName(repo)} on GitHub.`, {
    code: 'push_failed',
    fix: 'Check this Mac is online and gh is signed in (gh auth status), then run the same command again: it carries on from the folder.',
  });

/** Commits these files of a project just made, and sends it to its empty repo. */
export function firstPush(folder: string, repo: Repo, files: string[]): void {
  const git = gitIn(folder);
  const there = files.filter((f) => existsSync(`${folder}/${f}`));
  const changed = git(['status', '--porcelain', '--', ...there]);
  if (changed.out) {
    const as = ['-c', 'user.name=Design Hub', '-c', 'user.email=hub@localhost'];
    const kept =
      git(['add', '--', ...there]).ok &&
      git([...as, 'commit', '-q', '-m', 'Link the project to its studio', '--', ...there]).ok;
    if (!kept)
      throw new CliError(`Git could not commit the project’s link in ${folder}.`, {
        code: 'commit_failed',
        fix: `Run git status in ${folder} and fix what it names, then run the same command again.`,
      });
  }
  if (!git([...GH_SIGNS_IN, 'push', '--quiet', '-u', 'origin', 'HEAD']).ok) throw notPushed(folder, repo);
}
