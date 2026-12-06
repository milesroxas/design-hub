#!/usr/bin/env node
/// <reference types="node" />
// Signing in to Vercel without a terminal. `vercel login` is a device sign-in:
// it prints a link, then waits until someone approves it in a browser. This
// starts it in the background and returns the link at once, so the agent sends
// it to the user as one click; `--wait` then blocks until the CLI is signed in.
// With `--team`, a sign-in that cannot reach that team counts as signed out:
// the link signs the CLI in again, and the person picks an account in the team.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT } from '../server/paths.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { deviceLink } from './lib/deploy.ts';
import { vercel, whoami } from './lib/vercel.ts';

export const spec = {
  name: 'signin',
  summary:
    'Sign the Vercel CLI in from a link the user clicks. Returns the link at once; --wait blocks until signed in.',
  flags: {
    team: {
      type: 'string',
      description:
        'The Vercel team a studio command needs (its team_unreachable stop names it). A sign-in that cannot reach it is replaced: the link signs the CLI in again.',
    },
    wait: {
      type: 'number',
      description:
        'Seconds to wait for the user to approve the link. Absent, return the link without waiting.',
    },
  },
  output: '{ ok, signedIn, user?, team? } or { ok, signedIn: false, url, code, next, team?, account?, say? }',
} as const satisfies CommandSpec;

// A device code lasts about fifteen minutes; reuse a pending one for less than that.
const PENDING_MS = 10 * 60_000;
const LINK_TIMEOUT_MS = 20_000;

export type Pending = { pid: number; url: string; code: string; at: number };

function stateDir(): string {
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(config, 'design-hub');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPending(file: string): Pending | null {
  if (!existsSync(file)) return null;
  try {
    const p = JSON.parse(readFileSync(file, 'utf8')) as Pending;
    return Date.now() - p.at < PENDING_MS && alive(p.pid) ? p : null;
  } catch {
    return null;
  }
}

/** Starts `vercel login` detached, its output in a log, and reads the link back from the log. */
async function start(): Promise<Pending> {
  const dir = stateDir();
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'vercel-login.log');
  const fd = openSync(log, 'w');
  // CI keeps `vercel login` from opening the browser on its own: the button the user clicks opens it.
  const env = { ...process.env, CI: '1' };
  const child = spawn('vercel', ['login'], { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  const failed = new Promise<Error>((resolve) => child.once('error', resolve));
  child.unref();
  const deadline = Date.now() + LINK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const error = await Promise.race([failed, sleep(250).then(() => null)]);
    if (error)
      throw new CliError('The Vercel CLI is not installed.', {
        fix: 'npm i -g vercel, then run this again.',
      });
    const link = deviceLink(readFileSync(log, 'utf8'));
    if (link) return { pid: child.pid ?? 0, ...link, at: Date.now() };
    if (child.exitCode !== null) break;
  }
  throw new CliError('vercel login printed no sign-in link.', {
    log: readFileSync(log, 'utf8').slice(-600),
    fix: 'Ask the user to run `vercel login` in their terminal.',
  });
}

/** What signin reads and starts, so a test runs it without the Vercel CLI. */
export type SigninDeps = {
  /** The signed-in account, or null when signed out. */
  user: () => string | null;
  /** The signed-in account's email: Vercel's page shows it under the account, where two accounts can share a name. */
  email: () => string | null;
  /** Whether the signed-in account reaches this team. */
  reaches: (team: string) => boolean;
  /** Starts `vercel login` and returns its link. */
  start: () => Promise<Pending>;
  /** Where the pending sign-in is kept between runs. */
  file: string;
  sleep: (ms: number) => Promise<unknown>;
};

const realDeps = (): SigninDeps => ({
  user: () => whoami(ROOT),
  email: () => emailOf(vercel(ROOT, ['api', '/v2/user', '--raw'])?.stdout),
  // Vercel checks --scope before any command runs, so whoami is enough to ask.
  reaches: (team) => vercel(ROOT, ['whoami', '--scope', team])?.status === 0,
  start,
  file: join(stateDir(), 'vercel-login.json'),
  sleep,
});

/** The email in `vercel api /v2/user`'s answer, or null. */
function emailOf(stdout: string | undefined): string | null {
  try {
    const email = JSON.parse(stdout ?? '')?.user?.email;
    return typeof email === 'string' ? email : null;
  } catch {
    return null;
  }
}

/** The account when it is signed in and, with a team, reaches it; else null. */
function ready(deps: SigninDeps, team: string | undefined): string | null {
  const user = deps.user();
  return user && (!team || deps.reaches(team)) ? user : null;
}

/**
 * The line shown beside the sign-in button. Vercel's page lists teams by
 * name, not by the slug a studio keeps, so the team is named by its address;
 * the account signed in now is named by its email too.
 */
function say(team: string, account: string | null, email: string | null): string {
  const pick = `Sign in to Vercel with an account in the team at vercel.com/${team}, and keep that team ticked under "Grant access to". The page lists teams by name, so it may not say ${team}.`;
  if (!account) return pick;
  const now = email ? `${account}, ${email}` : account;
  return `${pick} This Mac is signed in as ${now}, which cannot reach that team. If the page shows that account, switch account first.`;
}

/** The team, the account signed in now and the say line, when a team was asked for. */
function about(deps: SigninDeps, team: string | undefined) {
  if (!team) return {};
  const account = deps.user();
  return { team, account, say: say(team, account, account ? deps.email() : null) };
}

/** The pending sign-in's link, or a new one started and kept for the next run. */
async function pendingLink(deps: SigninDeps): Promise<{ url: string; code: string }> {
  let pending = readPending(deps.file);
  if (!pending) {
    pending = await deps.start();
    mkdirSync(dirname(deps.file), { recursive: true });
    writeFileSync(deps.file, `${JSON.stringify(pending)}\n`);
  }
  return { url: pending.url, code: pending.code };
}

/** Checks every two seconds until the sign-in is ready or the seconds run out. */
async function waitFor(deps: SigninDeps, team: string | undefined, seconds: number): Promise<string | null> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const user = ready(deps, team);
    if (user || Date.now() >= deadline) return user;
    await deps.sleep(2000);
  }
}

export async function main({ flags }: Args<typeof spec>, deps: SigninDeps = realDeps()) {
  const { team } = flags;
  const done = (user: string) => ({ signedIn: true, user, ...(team ? { team } : {}) });
  const user = ready(deps, team);
  if (user) return done(user);
  const link = await pendingLink(deps);
  const again = `design-hub signin${team ? ` --team ${team}` : ''} --wait 300`;
  if (flags.wait === undefined)
    return {
      signedIn: false,
      ...link,
      ...about(deps, team),
      next: team
        ? `Send the user the url as one button, with the say line beside it, then run ${again}.`
        : `Send the user the url to approve in their browser, then run ${again}.`,
    };
  const after = await waitFor(deps, team, flags.wait);
  if (after) return done(after);
  const now = about(deps, team);
  const wrong = 'account' in now && now.account;
  return {
    ok: false,
    signedIn: false,
    ...link,
    ...now,
    error: wrong
      ? `Signed in as ${now.account}, which cannot reach team ${team}.`
      : `Not approved within ${flags.wait}s.`,
    fix: wrong
      ? `Run design-hub signin --team ${team} for a new link, and send it with its say line.`
      : `Check the user opened the url and chose Allow; run ${again} again.`,
  };
}
