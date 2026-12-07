#!/usr/bin/env node
/// <reference types="node" />
// Letting this Mac into a studio (M3), in two steps, because Claude shows a
// command's output only when it ends and the person must see the code
// before they press Allow:
//
//   join --studio <address>             asks the studio to start, opens its
//                                       /connect page in the browser and
//                                       answers the code at once
//   join --studio <address> --wait <s>  waits for Allow, collects the Mac's
//                                       token into the Keychain and checks it
//                                       with whoami
//
// The secret that collects the token waits between the two steps in the
// Keychain, as the token does after; neither is ever in a file, a log or an
// argument. The second step finds the waiting join by the address it is
// given (`pending` in ~/.design-hub/studios.json). Only a collected token
// records the studio's id and address there (`joined`, M16), and the token
// is only ever sent to that address; an id joined at another address is
// never re-pointed.
import { spawnSync } from 'node:child_process';
import { hostname } from 'node:os';
import { isGithub } from '../core/review/model.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type Gh, realGh, signedIn } from './lib/gh.ts';
import { deleteItem, readItem, type Security, security, TOKEN, writeItem } from './lib/keychain.ts';
import { type MacAnswer, macCall, macToken, studioAddress } from './lib/mac.ts';
import {
  homeDir,
  joinedOf,
  pendingAt,
  recordJoined,
  recordPending,
  refuseElsewhere,
  STUDIO_ID,
} from './lib/studios.ts';

/**
 * The wait `next` names: under the 120 seconds Claude Code gives a command
 * before it stops it, so the answer is always printed.
 */
const WAIT = 100;

export const spec = {
  name: 'join',
  summary:
    'Let this Mac into a studio. First run: opens the studio’s page in the browser and answers a code to show the user. Then run it again with --wait while they press Allow.',
  flags: {
    studio: {
      type: 'string',
      required: true,
      description: 'The studio’s address, from the invite, such as studio.example.com.',
    },
    wait: {
      type: 'number',
      description: `Seconds to wait for Allow, after the first run: ${WAIT} at most, so the command ends before Claude stops a command (120 seconds). A wait that ends without Allow keeps the join: run it again while the code works. Absent, start: open the page and answer the code.`,
    },
  },
  output:
    'start: { ok, joined: false, code, mac, url, expiresAt, next }. --wait: { ok, joined: true, studio (its id), address, as (who this Mac works as), role, mac }; a wait that ended without Allow: { ok: false, joined: false, error, expiresAt, fix }; or { ok: false, error, fix }.',
} as const satisfies CommandSpec;

/** What join reaches outside itself, so a test runs it against the real handler with no browser or Keychain. */
export type JoinDeps = {
  fetch: typeof fetch;
  security: Security;
  /** Opens a URL in the person's browser. */
  open: (url: string) => void;
  /** This Mac's name, as the person sees it in System Settings. */
  computerName: () => string;
  home: string;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** The GitHub username `gh` on this Mac is signed in as, or null: no gh, signed out, or GitHub not answering. */
  githubLogin: () => string | null;
};

const realDeps = (): JoinDeps => ({
  fetch: globalThis.fetch,
  security,
  open: (url) => {
    spawnSync('/usr/bin/open', [url]);
  },
  computerName: () =>
    spawnSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).stdout?.trim() ||
    hostname(),
  home: homeDir(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  githubLogin: () => ghLogin(realGh),
});

/** Who `gh` is signed in as, by GitHub's rule, or null for anything that stops it: join never stops for GitHub. */
function ghLogin(gh: Gh): string | null {
  try {
    const login = signedIn(gh);
    return isGithub(login) ? login : null;
  } catch {
    return null;
  }
}

/** How often the second step asks whether Allow was pressed. */
const POLL_MS = 2000;

/** The studio's answer to a start, checked before anything of it is kept or opened. */
function started(body: Record<string, unknown>) {
  const { studio, code, secret, expiresAt } = body;
  if (
    typeof studio !== 'string' ||
    !STUDIO_ID.test(studio) ||
    typeof code !== 'string' ||
    !/^[A-Z]{4}-[A-Z]{4}$/.test(code) ||
    typeof secret !== 'string' ||
    !TOKEN.test(secret)
  )
    throw new CliError('That address is not a Design Hub studio.', {
      fix: 'Check the address, then try again.',
    });
  return { studio, code, secret, expiresAt: String(expiresAt) };
}

async function start(host: string, deps: JoinDeps) {
  const mac = deps.computerName();
  const { status, body } = await macCall(deps.fetch, host, 'devices.start', { name: mac });
  if (status !== 200) throw new CliError(String(body.error ?? 'The studio refused.'), {});
  const { studio, code, secret, expiresAt } = started(body);
  // Before the secret is kept: a studio this Mac joined at another address is refused.
  refuseElsewhere(deps.home, studio, host);
  writeItem(deps.security, 'pending', studio, secret);
  recordPending(deps.home, host, { id: studio, expiresAt });
  const url = `https://${host}/connect?code=${code.replace('-', '')}`;
  deps.open(url);
  return {
    joined: false,
    code,
    mac,
    url,
    expiresAt,
    next: `Show the user the code ${code}. In the page that opened, they press Allow only if it shows the same code. Then run design-hub join --studio ${host} --wait ${WAIT}.`,
  };
}

/**
 * What one collect answer means: the token and the owner's name once Allow
 * was pressed, or null to wait on. Only the studio saying the code is gone
 * (404: used, late or unknown) ends the join; anything else that stops (the
 * store down, too many tries) keeps it for another --wait.
 */
function collected(
  { status, body }: MacAnswer,
  host: string,
  expiresAt: string,
  ended: () => void,
): { token: string; owner: string | null } | null {
  if (status === 200 && typeof body.token === 'string')
    return { token: body.token, owner: typeof body.owner === 'string' ? body.owner : null };
  if (status === 202) return null;
  if (status === 404) {
    ended();
    throw new CliError(String(body.error ?? 'This code no longer works.'), {
      fix: `Run design-hub join --studio ${host} for a new code.`,
    });
  }
  throw new CliError(String(body.error ?? 'The studio did not answer.'), {
    fix: `Run design-hub join --studio ${host} --wait ${WAIT} again; the code works until ${expiresAt}.`,
  });
}

async function collect(host: string, seconds: number, deps: JoinDeps) {
  const pending = pendingAt(deps.home, host);
  const secret = pending ? readItem(deps.security, 'pending', pending.id) : null;
  if (!pending || !secret)
    throw new CliError('No join is waiting for that studio.', {
      fix: `Run design-hub join --studio ${host} first.`,
    });
  const { id: studio, expiresAt } = pending;
  const ended = () => {
    deleteItem(deps.security, 'pending', studio);
    recordPending(deps.home, host, null);
  };
  // A Mac joining again sends the token it holds, so the studio removes that row (one row a Mac). Only to the
  // address this Mac joined that studio at: never to another.
  const held =
    joinedOf(deps.home, studio)?.address === host ? readItem(deps.security, 'token', studio) : null;
  // The GitHub username gh reports here (section 3): the studio keeps it for a person who has none.
  const github = deps.githubLogin();
  const sent = { secret, ...(held ? { earlier: held } : {}), ...(github ? { github } : {}) };
  const deadline = deps.now() + seconds * 1000;
  for (;;) {
    const answer = await macCall(deps.fetch, host, 'devices.collect', sent);
    const done = collected(answer, host, expiresAt, ended);
    if (done) {
      ended();
      // M16 again, before the token is kept: never under an id joined at another address.
      refuseElsewhere(deps.home, studio, host);
      writeItem(deps.security, 'token', studio, done.token);
      recordJoined(deps.home, studio, { address: host, owner: done.owner });
      return confirm(studio, deps);
    }
    if (deps.now() >= deadline)
      throw new CliError(`Allow was not pressed within ${seconds} seconds.`, {
        joined: false,
        expiresAt,
        fix: `Until ${expiresAt}, ask the user to press Allow and run design-hub join --studio ${host} --wait ${WAIT} again. After that, run design-hub join --studio ${host} for a new code.`,
      });
    await deps.sleep(POLL_MS);
  }
}

/** Reads the token back from the Keychain and asks the studio who it works as. */
async function confirm(studio: string, deps: JoinDeps) {
  const { host, token, owner } = macToken(deps.security, deps.home, studio);
  const { status, body } = await macCall(deps.fetch, host, 'whoami', {}, { token, owner });
  const person = body.person as { name?: unknown } | undefined;
  const mac = body.mac as { name?: unknown } | undefined;
  if (status !== 200 || typeof person?.name !== 'string')
    throw new CliError(String(body.error ?? 'The studio did not take the token.'), {
      fix: `Run design-hub join --studio ${host} again.`,
    });
  return {
    joined: true,
    studio,
    address: host,
    as: person.name,
    role: body.role ?? null,
    mac: mac?.name ?? null,
  };
}

export async function main({ flags }: Args<typeof spec>, deps: JoinDeps = realDeps()) {
  const host = studioAddress(flags.studio);
  return flags.wait === undefined ? start(host, deps) : collect(host, flags.wait, deps);
}
