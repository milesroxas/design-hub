/// <reference types="node" />
// GitHub's API through `gh api` on the owner's Mac, with the owner's own
// sign-in (M6): the studio site never holds a GitHub token. Every call goes
// through one runner, `Gh`, so tests hand in a fake GitHub. The real one
// spawns `gh` with its arguments as an array, no shell, no prompt, and a
// time limit well under Claude's. Every path is built by the caller from
// names that passed GitHub's rules first (core/review/github.ts); nothing a
// person typed reaches an argument unchecked.
import { spawnSync } from 'node:child_process';
import { CliError } from './cli.ts';

/** What one gh run answered: whether gh is there at all, its exit code, what it printed, and whether it ran out of time. */
export type GhRan = { missing: boolean; code: number | null; stdout: string; stderr: string; late: boolean };
/** gh with these arguments, within `within` ms when given: the real one, or a fake GitHub in tests. */
export type Gh = (args: string[], within?: number) => GhRan;

/** How long one gh call may take: Claude stops a command at two minutes, and a run makes a few. */
const GH_WITHIN = 20_000;

export const realGh: Gh = (args, within = GH_WITHIN) => {
  const ran = spawnSync('gh', args, {
    encoding: 'utf8',
    timeout: within,
    stdio: ['ignore', 'pipe', 'pipe'],
    // A clone runs git under gh: it must never wait on a password prompt either.
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  const error = ran.error as NodeJS.ErrnoException | undefined;
  return {
    missing: error?.code === 'ENOENT',
    code: ran.status,
    stdout: ran.stdout ?? '',
    stderr: ran.stderr ?? '',
    late: error?.code === 'ETIMEDOUT',
  };
};

/** One API answer: its status, its JSON as an object (`body`) or a list (`list`), and the run. */
export type GhAnswer = {
  status: number;
  body: Record<string, unknown> | null;
  list: unknown[] | null;
  ran: GhRan;
};

const ghMissing = () =>
  new CliError('The GitHub CLI, gh, is not installed on this Mac.', {
    code: 'gh_missing',
    fix: 'Offer to install it: brew install gh, then gh auth login. Then run this again.',
  });

const ghSignedOut = () =>
  new CliError('gh is not signed in to GitHub on this Mac.', {
    code: 'gh_signed_out',
    fix: 'Ask the user to run gh auth login in a terminal and sign in as the account that owns the studio’s GitHub home. Then run this again.',
  });

export const githubDown = () =>
  new CliError('GitHub did not answer.', {
    code: 'github_down',
    fix: 'Check this Mac is online, then run this again in a minute.',
  });

/** The JSON after the status line and headers `--include` prints, or null. */
function jsonOf(stdout: string): unknown {
  const at = stdout.search(/\r?\n\r?\n/);
  const text = at < 0 ? '' : stdout.slice(at).trim();
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}

/**
 * One call to GitHub's API: `gh api --method <method> --include <path>`,
 * each text field as `-f key=value` and each true or false as `-F key=value`,
 * which gh sends as JSON's own (GitHub refuses `"true"` for a boolean). The
 * status comes from the status line gh prints, or from its error when it
 * printed none. Stops when gh is missing.
 */
export function ghApi(
  gh: Gh,
  method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  fields: Record<string, string | boolean> = {},
): GhAnswer {
  const args = ['api', '--method', method, '--include', path];
  for (const [key, value] of Object.entries(fields))
    args.push(typeof value === 'boolean' ? '-F' : '-f', `${key}=${value}`);
  const ran = gh(args);
  if (ran.missing) throw ghMissing();
  const status = Number(
    ran.stdout.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1] ?? ran.stderr.match(/\(HTTP (\d{3})\)/)?.[1] ?? 0,
  );
  const json = jsonOf(ran.stdout);
  const body =
    json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  return { status, body, list: Array.isArray(json) ? json : null, ran };
}

/** The account gh is signed in as on this Mac. Stops when gh is missing, signed out, or GitHub does not answer. */
export function signedIn(gh: Gh): string {
  const me = ghApi(gh, 'GET', '/user');
  const login = me.body?.login;
  if (me.status === 200 && typeof login === 'string') return login;
  if (me.status === 401 || /auth login|not logged in/i.test(me.ran.stderr)) throw ghSignedOut();
  throw githubDown();
}

/** The account gh is signed in as, for a person acting as themselves: signed out, they sign in with their own account, never the studio's. */
export function signedInAsSelf(gh: Gh): string {
  try {
    return signedIn(gh);
  } catch (error) {
    if (error instanceof CliError && error.detail.code === 'gh_signed_out')
      error.detail.fix =
        'Ask the user to run gh auth login in a terminal and sign in with their own GitHub account. Then run this again.';
    throw error;
  }
}

/** Accepts this person's pending invite to join the org, which brings the studio's team and its repos. */
export function acceptOrgInvite(gh: Gh, org: string): void {
  const member = ghApi(gh, 'GET', `/user/memberships/orgs/${org}`);
  if (member.status === 200 && member.body?.state === 'pending')
    ghApi(gh, 'PATCH', `/user/memberships/orgs/${org}`, { state: 'active' });
}
