import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Result } from './lib/cli.ts';
import { main, type Pending, type SigninDeps } from './signin.ts';

// `design-hub signin` with the Vercel CLI in memory: who is signed in, which
// teams that account reaches, and the device sign-in `vercel login` starts.

const URL = 'https://vercel.com/oauth/device?user_code=ABCD-EFGH';

/** A Vercel CLI signed in as `user`, whose account is in `teams`; a sign-in approved in the browser switches it. */
function vercelCli(user: string | null, teams: string[]) {
  const state = { user, teams, started: 0 };
  const deps: SigninDeps = {
    user: () => state.user,
    email: () => (state.user ? `${state.user}@example.com` : null),
    reaches: (team) => !!state.user && state.teams.includes(team),
    start: async (): Promise<Pending> => {
      state.started++;
      return { pid: process.pid, url: URL, code: 'ABCD-EFGH', at: Date.now() };
    },
    file: join(mkdtempSync(join(tmpdir(), 'signin-')), 'vercel-login.json'),
    sleep: async () => {},
  };
  /** The person approves the link in the browser as this account. */
  const approve = (as: string, in_: string[]) => {
    state.user = as;
    state.teams = in_;
  };
  return { state, deps, approve };
}

const run = (deps: SigninDeps, flags: { team?: string; wait?: number }): Promise<Result> =>
  main({ flags, positionals: [] } as Parameters<typeof main>[0], deps);

test('signed in to an account in the team: nothing to do, and no sign-in starts', async () => {
  const cli = vercelCli('miles', ['roxas']);
  assert.deepEqual(await run(cli.deps, { team: 'roxas' }), { signedIn: true, user: 'miles', team: 'roxas' });
  assert.deepEqual(await run(cli.deps, {}), { signedIn: true, user: 'miles' });
  assert.equal(cli.state.started, 0);
});

test('signed in to an account outside the team: one link, the account it is now and the team it needs', async () => {
  const cli = vercelCli('sas', ['sas-team']);
  const out = await run(cli.deps, { team: 'roxas' });
  assert.equal(out.signedIn, false);
  assert.equal(out.url, URL);
  assert.equal(out.account, 'sas');
  assert.equal(out.team, 'roxas');
  assert.match(String(out.say), /account in the team at vercel\.com\/roxas/);
  assert.match(String(out.say), /lists teams by name, so it may not say roxas/);
  assert.match(String(out.say), /keep that team ticked under "Grant access to"/);
  assert.match(String(out.say), /signed in as sas, sas@example\.com, which cannot reach that team/);
  assert.match(String(out.say), /If the page shows that account, switch account first/);
  assert.match(String(out.next), /signin --team roxas --wait 300/);
  // Without --team the same sign-in is fine as it is.
  assert.deepEqual(await run(cli.deps, {}), { signedIn: true, user: 'sas' });
  // A second ask reuses the pending link, not a new one.
  await run(cli.deps, { team: 'roxas' });
  assert.equal(cli.state.started, 1);
});

test('--wait returns once the new sign-in reaches the team, and keeps the account that still cannot', async () => {
  const cli = vercelCli('sas', ['sas-team']);
  cli.deps.sleep = async () => cli.approve('miles', ['roxas']);
  assert.deepEqual(await run(cli.deps, { team: 'roxas', wait: 5 }), {
    signedIn: true,
    user: 'miles',
    team: 'roxas',
  });

  const wrong = vercelCli('sas', ['sas-team']);
  const out = await run(wrong.deps, { team: 'roxas', wait: 0 });
  assert.equal(out.ok, false);
  assert.match(String(out.error), /Signed in as sas, which cannot reach team roxas/);
  assert.match(String(out.fix), /signin --team roxas/);
});

test('signed out: the link, and with --team the team to pick in the browser', async () => {
  const cli = vercelCli(null, []);
  const out = await run(cli.deps, { team: 'roxas' });
  assert.equal(out.url, URL);
  assert.equal(out.account, null);
  assert.equal(
    out.say,
    'Sign in to Vercel with an account in the team at vercel.com/roxas, and keep that team ticked under "Grant access to". The page lists teams by name, so it may not say roxas.',
  );
  const plain = await run(vercelCli(null, []).deps, { wait: 0 });
  assert.equal(plain.ok, false);
  assert.match(String(plain.error), /Not approved within 0s/);
});
