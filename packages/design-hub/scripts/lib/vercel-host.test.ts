import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CliError } from './cli.ts';
import { deployAlone } from './host.ts';
import type { Run } from './vercel.ts';
import { cnameTarget, PICKERS, vercelHost } from './vercel-host.ts';

const ok = (stdout = ''): Run => ({ status: 0, stdout, stderr: '' });
const missing: Run = { status: 1, stdout: '', stderr: 'Error: Not Found (404)' };

/** What Vercel CLI 59.x answers a `vercel api` DELETE run without a terminal and without its flag that skips the question. */
const SKIP = '--dangerously-skip-permissions';
const unconfirmed: Run = {
  status: 1,
  stdout: '',
  stderr: `Error: DELETE operations require confirmation. Use ${SKIP} to skip confirmation in non-interactive mode.`,
};

/**
 * A Vercel CLI from memory: one answer per call, every argv kept. Like the
 * real one run through a pipe, it refuses a DELETE that does not skip its question.
 */
function cli(answer: (args: string[], cwd: string) => Run) {
  const seen: { args: string[]; input?: string }[] = [];
  const run = (cwd: string, args: string[], input?: string) => {
    seen.push({ args, input });
    if (args[0] === 'api' && args.includes('DELETE') && !args.includes(SKIP)) return unconfirmed;
    return answer(args, cwd);
  };
  return { seen, run };
}

/** The studio's project as the team holds it, and the link `vercel link` writes for it. */
const PROJECT = { id: 'prj_studio', accountId: 'team_studio' };
const LINK = { projectId: 'prj_studio', orgId: 'team_studio', projectName: 'studio' };
const writeLink = (dir: string, link: object) => {
  mkdirSync(join(dir, '.vercel'), { recursive: true });
  writeFileSync(join(dir, '.vercel', 'project.json'), JSON.stringify(link));
};

/** What the team's API answers for each path but the project's own lookup. */
function apiAnswer(path: string): Run {
  if (path.startsWith('/v13/deployments/studio')) return ok('{"id":"dpl_new","readyState":"READY"}');
  if (path.startsWith('/v6/deployments') && !path.includes('until'))
    return ok('{"deployments":[{"uid":"dpl_new","state":"READY"},{"uid":"dpl_a"}],"pagination":{"next":17}}');
  if (path.startsWith('/v6/deployments'))
    return ok('{"deployments":[{"uid":"dpl_b"}],"pagination":{"next":null}}');
  if (path.startsWith('/v6/domains/'))
    return ok(
      '{"recommendedCNAME":[{"rank":2,"value":"cname.vercel-dns.com."},{"rank":1,"value":"Abc.Vercel-Dns-016.com."}]}',
    );
  if (path.startsWith('/v10/projects/')) return ok('{"verified":true}');
  if (path.startsWith('/v9/projects/studio/domains/')) return missing;
  return ok('{}');
}

/**
 * What every call of the adapter is asked, for a team: the API paths, the env,
 * the domains and the deploy. The team has project `studio` unless `exists` is
 * false, until `project add` makes it; `link` writes the folder's link to it.
 */
function account(env = '', exists = true) {
  let made = exists;
  return (args: string[], cwd = ''): Run => {
    const [cmd, path = ''] = args;
    if (cmd === 'env' && args[1] === 'ls') return ok(env);
    if (cmd === 'deploy') return ok('Production: https://studio-abc123-team.vercel.app [3s]');
    if (cmd === 'project' && args[1] === 'add') made = true;
    if (cmd === 'link') writeLink(cwd, LINK);
    if (cmd !== 'api') return ok();
    if (path === '/v9/projects/studio') return made ? ok(JSON.stringify(PROJECT)) : missing;
    return apiAnswer(path);
  };
}

const folder = () => mkdtempSync(join(tmpdir(), 'host-'));
/** A folder `vercel link` linked to the studio's project. */
const linkedFolder = () => {
  const dir = folder();
  writeLink(dir, LINK);
  return dir;
};

test('every call the Vercel adapter makes names the studio’s team, and a secret goes in on stdin only', async () => {
  const { seen, run } = cli(account('', false));
  const host = vercelHost({
    dir: folder(),
    team: 'studio-team',
    project: 'studio',
    run,
    fetcher: (async () => new Response('')) as typeof fetch,
  });
  await host.link(true);
  await host.setSecret('GATE_SECRET', 's'.repeat(43));
  await host.pullEnv(['KV_REST_API_URL']);
  await host.provisionDatabase('upstash');
  await host.provisionFiles('iad1');
  await host.addDomain('acme.example.com');
  await host.removeDomain('acme.example.com');
  await host.recordFor('acme.example.com');
  await host.deploy();
  await host.deployments();
  await host.removeDeployment('dpl_a');
  assert.ok(seen.length > 12);
  for (const { args } of seen) {
    assert.deepEqual(args.slice(-2), ['--scope', 'studio-team'], args.join(' '));
    assert.equal(args.filter((a) => a === '--scope').length, 1, args.join(' '));
    assert.equal(args.join(' ').includes('s'.repeat(43)), false, 'no secret in argv');
  }
  const secret = seen.find(({ args }) => args[0] === 'env' && args[1] === 'add');
  assert.equal(secret?.input, 's'.repeat(43));
  assert.ok(secret?.args.includes('--sensitive'));
  assert.ok(
    seen.some(({ args }) =>
      args.join(' ').startsWith('blob create-store studio-files --access private --region iad1'),
    ),
  );
});

test('create refuses a project the team already has, and link refuses one it does not', async () => {
  const exists = cli((args) => (args[0] === 'api' ? ok('{"id":"prj"}') : ok()));
  const taken = vercelHost({ dir: folder(), team: 't', project: 'studio', run: exists.run });
  await assert.rejects(taken.link(true), /already has a project named studio/);
  assert.equal(
    exists.seen.some(({ args }) => args[0] === 'link' || args[0] === 'project'),
    false,
  );
  const none = cli(account('', false));
  await assert.rejects(
    vercelHost({ dir: folder(), team: 't', project: 'studio', run: none.run }).link(false),
    /has no project/,
  );
  // A folder already linked to the project, by its id and its team's, is kept: one lookup, no link.
  const quiet = cli(account());
  assert.equal(
    await vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: quiet.run }).link(true),
    'kept',
  );
  assert.deepEqual(
    quiet.seen.map(({ args }) => args.join(' ')),
    ['api /v9/projects/studio --raw --scope t'],
  );
});

test('a link to the project’s name in another team, or to another project, is linked again, and a link that does not take fails', async () => {
  for (const wrong of [
    { ...LINK, orgId: 'team_other' },
    { ...LINK, projectId: 'prj_other' },
    { projectName: 'studio' },
  ]) {
    const dir = folder();
    writeLink(dir, wrong);
    const fixed = cli(account());
    assert.equal(
      await vercelHost({ dir, team: 't', project: 'studio', run: fixed.run }).link(false),
      'linked',
    );
    assert.ok(fixed.seen.some(({ args }) => args.join(' ') === 'link --yes --project studio --scope t'));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.vercel', 'project.json'), 'utf8')), LINK);
  }
  // A CLI that answers but leaves the other team's link in place: refused, not 'linked'.
  const dir = folder();
  writeLink(dir, { ...LINK, orgId: 'team_other' });
  const stays = cli((args, cwd) => (args[0] === 'link' ? ok() : account()(args, cwd)));
  await assert.rejects(
    vercelHost({ dir, team: 't', project: 'studio', run: stays.run }).link(false),
    /did not link the studio folder to project studio in team t/,
  );
});

test('nothing that acts through the folder’s link runs unless the link is the studio’s project in the studio’s team', async () => {
  const unlinked = folder();
  const otherTeam = folder();
  writeLink(otherTeam, { ...LINK, orgId: 'team_other' });
  const otherProject = folder();
  writeLink(otherProject, { ...LINK, projectId: 'prj_other' });
  const nameOnly = folder();
  writeLink(nameOnly, { projectName: 'studio' });
  for (const dir of [unlinked, otherTeam, otherProject, nameOnly]) {
    const { seen, run } = cli(account());
    const host = vercelHost({ dir, team: 't', project: 'studio', run });
    const refused = /not linked to project studio in team t; nothing was changed/;
    await assert.rejects(host.deploy(), refused);
    await assert.rejects(host.setSecret('GATE_SECRET', 'x'.repeat(40)), refused);
    await assert.rejects(host.pullEnv(['KV_REST_API_URL']), refused);
    await assert.rejects(host.provisionDatabase('upstash'), refused);
    await assert.rejects(host.provisionFiles('iad1'), refused);
    // Only the lookup of the studio's project ran: no deploy, env, integration or store call.
    assert.deepEqual(
      new Set(seen.map(({ args }) => args.join(' '))),
      new Set(['api /v9/projects/studio --raw --scope t']),
    );
  }
  // The team has no project of that name: refused too.
  const gone = cli(account('', false));
  await assert.rejects(
    vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: gone.run }).deploy(),
    /not linked/,
  );
  assert.equal(
    gone.seen.some(({ args }) => args[0] === 'deploy'),
    false,
  );
});

test('the CLI never sees the env vars that pick a project or team over the link and --scope', async () => {
  const bin = folder();
  const saw = join(bin, 'saw');
  // A stand-in `vercel` on PATH that writes down the names (never the values) of the
  // VERCEL_ and NOW_ vars it was given, and answers like an empty API. Run through the
  // adapter's pipe, it refuses a DELETE that does not skip the question, as the real CLI does.
  writeFileSync(
    join(bin, 'vercel'),
    `#!/bin/sh\n{ echo RAN; env | grep -E '^(VERCEL|NOW)_' | cut -d= -f1; } > '${saw}'\n` +
      `case " $* " in *" DELETE "*) case " $* " in *" ${SKIP} "*) ;; *) exit 1 ;; esac ;; esac\n` +
      `echo '{}'\n`,
  );
  chmodSync(join(bin, 'vercel'), 0o755);
  const pickers = ['VERCEL_ORG_ID', 'VERCEL_PROJECT_ID', 'NOW_ORG_ID', 'NOW_PROJECT_ID', 'VERCEL_TEAM_ID'];
  assert.deepEqual([...PICKERS].sort(), [...pickers].sort());
  const kept = { PATH: process.env.PATH, ...Object.fromEntries(pickers.map((n) => [n, process.env[n]])) };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  for (const name of pickers) process.env[name] = `${name.toLowerCase()}_other`;
  try {
    const host = vercelHost({ dir: folder(), team: 't', project: 'studio' });
    assert.equal(await host.removeDomain('acme.example.com'), 'removed');
  } finally {
    for (const [name, value] of Object.entries(kept))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
  const given = readFileSync(saw, 'utf8').split('\n');
  assert.equal(given[0], 'RAN');
  for (const name of pickers) assert.equal(given.includes(name), false, name);
});

test('what is already on the project is kept: the secret, the stores, a domain', async () => {
  const names =
    'GATE_SECRET  Encrypted\nKV_REST_API_URL  Encrypted\nKV_REST_API_TOKEN  Encrypted\nBLOB_READ_WRITE_TOKEN  Encrypted\n';
  const { seen, run } = cli((args) => {
    if (args[0] === 'api' && args[1].startsWith('/v9/projects/studio/domains/'))
      return ok('{"verified":true}');
    return account(names)(args);
  });
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
  assert.equal(await host.setSecret('GATE_SECRET', 'x'.repeat(40)), 'kept');
  assert.equal(await host.provisionDatabase('upstash'), 'kept');
  assert.equal(await host.provisionFiles('iad1'), 'kept');
  assert.deepEqual(await host.addDomain('acme.example.com'), { verified: true, verification: [] });
  assert.equal(await host.removeDomain('acme.example.com'), 'removed');
  const writes = seen.filter(
    ({ args }) => ['add', 'create-store'].includes(args[1]) || args.includes('POST'),
  );
  assert.deepEqual(writes, []);
});

test('a new review store is only ever asked for on the free plan; a team refused it stops with nothing bought', async () => {
  const integration = (args: string[]) => args[0] === 'integration';
  const made = cli(account());
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: made.run });
  assert.equal(await host.provisionDatabase('upstash'), 'created');
  const add = made.seen.filter(({ args }) => integration(args));
  assert.equal(add.length, 1);
  assert.deepEqual(add[0].args.slice(0, 7), [
    'integration',
    'add',
    'upstash/upstash-kv',
    '--name',
    'studio-review',
    '--plan',
    'free',
  ]);
  // What the Marketplace answered a team with no free plan (studios-findings.md, section 5).
  const refused = cli((args) =>
    integration(args)
      ? {
          status: 1,
          stdout: '',
          stderr:
            'Error: Billing plan not found: free. Available plans: paid (Pay As You Go), fixed_250mb (Fixed 250MB) (400)',
        }
      : account()(args),
  );
  const none = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: refused.run });
  await assert.rejects(
    none.provisionDatabase('upstash'),
    (e: Error & { detail?: Record<string, string> }) => {
      assert.match(e.message, /Team t cannot have a free review store .*nothing was bought/);
      assert.match(String(e.detail?.fix), /--database <its name>/);
      return true;
    },
  );
  // Exactly one ask, on the free plan; nothing else was tried.
  const asks = refused.seen.filter(({ args }) => integration(args));
  assert.equal(asks.length, 1);
  assert.ok(asks[0].args.includes('free'));
  assert.equal(
    asks.some(({ args }) => args.includes('paid')),
    false,
  );
});

test('an existing database of the team is connected by its name, and never made', async () => {
  // Vercel puts the database's names on Production once it is connected.
  let connected = false;
  const { seen, run } = cli((args) => {
    if (args[0] === 'integration' && args[2] === 'connect') connected = true;
    return account(connected ? 'KV_REST_API_URL  Encrypted\nKV_REST_API_TOKEN  Encrypted\n' : '')(args);
  });
  const host = vercelHost({ dir: linkedFolder(), team: 'north', project: 'studio', run });
  assert.equal(await host.provisionDatabase('upstash', 'hub-e2e-review'), 'connected');
  const asks = seen.filter(({ args }) => args[0] === 'integration');
  assert.deepEqual(
    asks.map(({ args }) => args.join(' ')),
    ['integration resource connect hub-e2e-review studio --yes --scope north'],
  );
  const empty = vercelHost({
    dir: linkedFolder(),
    team: 'north',
    project: 'studio',
    run: cli(account()).run,
  });
  await assert.rejects(empty.provisionDatabase('upstash', 'two words'), /--database takes the name/);
  const failing = cli((args) =>
    args[0] === 'integration'
      ? { status: 1, stdout: '', stderr: 'Error: Resource not found' }
      : account()(args),
  );
  await assert.rejects(
    vercelHost({ dir: linkedFolder(), team: 'north', project: 'studio', run: failing.run }).provisionDatabase(
      'upstash',
      'nope',
    ),
    /Could not connect the database nope/,
  );
});

test('a new Postgres store is a Neon database on the free plan only; a refused team stops with nothing bought', async () => {
  const integration = (args: string[]) => args[0] === 'integration';
  const made = cli(account());
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: made.run });
  assert.equal(await host.provisionDatabase('postgres'), 'created');
  const add = made.seen.filter(({ args }) => integration(args));
  assert.deepEqual(
    add.map(({ args }) => args.join(' ')),
    ['integration add neon --name studio-review --plan free_v3 -e production --no-env-pull --scope t'],
  );
  const refused = cli((args) =>
    integration(args)
      ? {
          status: 1,
          stdout: '',
          stderr: 'Error: Billing plan not found: free. Available plans: launch (400)',
        }
      : account()(args),
  );
  const none = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: refused.run });
  await assert.rejects(
    none.provisionDatabase('postgres'),
    /Team t cannot have a free review store \(Neon Postgres\): the Marketplace offers it no free plan; nothing was bought/,
  );
  assert.equal(refused.seen.filter(({ args }) => integration(args)).length, 1);
  // Any other failure, most often the terms: the link the CLI printed, else Neon's Marketplace page.
  for (const [stderr, link] of [
    [
      'Error: accept at https://vercel.com/t/~/integrations/accept-terms/neon?source=cli first',
      'https://vercel.com/t/~/integrations/accept-terms/neon?source=cli',
    ],
    ['Error: something else', 'https://vercel.com/marketplace/neon'],
  ]) {
    const failing = cli((args) => (integration(args) ? { status: 1, stdout: '', stderr } : account()(args)));
    await assert.rejects(
      vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run: failing.run }).provisionDatabase(
        'postgres',
      ),
      (e: Error & { detail?: Record<string, string> }) => {
        assert.match(e.message, /Could not add the review store \(Neon Postgres\)/);
        assert.equal(e.detail?.terms, link);
        assert.match(String(e.detail?.fix), /--database <its name>/);
        return true;
      },
    );
  }
});

test('a free plan id the Marketplace no longer has is asked once more by the plan it labels Free, and never by another', async () => {
  const integration = (args: string[]) => args[0] === 'integration';
  const plans = (args: string[]) => args[args.indexOf('--plan') + 1];
  /** A Marketplace whose free plan is now `free_v4`, as it answered team acme for free_v3's predecessor. */
  const moved = (accept: (plan: string) => boolean, list: string) =>
    cli((args) => {
      if (!integration(args)) return account()(args);
      if (accept(plans(args))) return ok();
      return {
        status: 1,
        stdout: '',
        stderr: `Error: Billing plan not found: ${plans(args)}. Available plans: ${list}. To list the billing plans, run \`vercel integration billing-plans neon\`. (400)`,
      };
    });
  const asked = (c: ReturnType<typeof cli>) =>
    c.seen.filter(({ args }) => integration(args)).map(({ args }) => plans(args));
  const host = (c: ReturnType<typeof cli>) =>
    vercelHost({ dir: linkedFolder(), team: 'acme', project: 'studio', run: c.run });

  const renamed = moved((p) => p === 'free_v4', 'free_v4 (Free), launch_v4 (Launch), scale_v4 (Scale)');
  assert.equal(await host(renamed).provisionDatabase('postgres'), 'created');
  assert.deepEqual(asked(renamed), ['free_v3', 'free_v4']);

  // No plan labelled Free: the team cannot have one, said as that, after one ask.
  const paidOnly = moved(() => false, 'launch_v4 (Launch), scale_v4 (Scale)');
  await assert.rejects(
    host(paidOnly).provisionDatabase('postgres'),
    (e: Error & { detail?: Record<string, string> }) => {
      assert.match(
        e.message,
        /Team acme cannot have a free review store \(Neon Postgres\): the Marketplace offers it no free plan; nothing was bought/,
      );
      return true;
    },
  );
  assert.deepEqual(asked(paidOnly), ['free_v3']);

  // The Free plan refused too: two asks, never a third, and the message names the plan, not the team.
  const stuck = moved(() => false, 'free_v4 (Free), launch_v4 (Launch)');
  await assert.rejects(host(stuck).provisionDatabase('postgres'), (e: Error) => {
    assert.match(
      e.message,
      /The Marketplace did not take Neon Postgres's free plan \(free_v4\); nothing was bought/,
    );
    return true;
  });
  assert.deepEqual(asked(stuck), ['free_v3', 'free_v4']);
  for (const c of [renamed, paidOnly, stuck])
    assert.equal(
      asked(c).some((p) => /launch|scale/.test(p)),
      false,
    );
});

test('a database of the other kind connected by --database is disconnected again by the same run, and said to be the wrong kind', async () => {
  const integration = (args: string[]) => args[0] === 'integration';
  for (const [kind, other, says] of [
    ['postgres', 'KV_REST_API_URL  Encrypted\nKV_REST_API_TOKEN  Encrypted\n', /not a Postgres database/],
    ['upstash', 'DATABASE_URL  Encrypted\nPOSTGRES_URL  Encrypted\n', /not an Upstash for Redis database/],
  ] as const) {
    let connected = false;
    const c = cli((args) => {
      if (integration(args) && args[2] === 'connect') connected = true;
      if (integration(args) && args[2] === 'disconnect') connected = false;
      return account(connected ? other : '')(args);
    });
    const host = vercelHost({ dir: linkedFolder(), team: 'north', project: 'studio', run: c.run });
    await assert.rejects(
      host.provisionDatabase(kind, 'their-db'),
      (e: Error & { detail?: Record<string, string> }) => {
        assert.match(e.message, says);
        assert.match(e.message, /their-db/);
        assert.match(e.message, /disconnected again/);
        return true;
      },
    );
    assert.deepEqual(
      c.seen.filter(({ args }) => integration(args)).map(({ args }) => args.slice(0, 4).join(' ')),
      ['integration resource connect their-db', 'integration resource disconnect their-db'],
    );
    assert.equal(connected, false);
  }
});

test('a Postgres store is kept when Production has either of its names; another kind there is refused before any change', async () => {
  for (const names of ['DATABASE_URL  Encrypted\n', 'POSTGRES_URL  Encrypted\n']) {
    const { seen, run } = cli(account(names));
    const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
    assert.equal(await host.provisionDatabase('postgres'), 'kept');
    assert.equal(seen.filter(({ args }) => args[0] === 'integration').length, 0);
  }
  for (const [kind, names] of [
    ['postgres', 'KV_REST_API_URL  Encrypted\nKV_REST_API_TOKEN  Encrypted\n'],
    ['upstash', 'POSTGRES_URL  Encrypted\n'],
  ] as const) {
    const { seen, run } = cli(account(names));
    const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
    await assert.rejects(
      host.provisionDatabase(kind, 'some-db'),
      /another database's names .*nothing was connected/,
    );
    assert.equal(seen.filter(({ args }) => args[0] === 'integration').length, 0);
  }
  // Disconnected: gone once neither Postgres name is left.
  let connected = true;
  const gone = cli((args) => {
    if (args[0] === 'integration' && args[2] === 'disconnect') connected = false;
    return account(connected ? 'DATABASE_URL  Encrypted\nPOSTGRES_URL  Encrypted\n' : '')(args);
  });
  const host = vercelHost({ dir: linkedFolder(), team: 'north', project: 'studio', run: gone.run });
  assert.equal(await host.disconnectDatabase('postgres', 'north-db'), true);
});

test('a database is disconnected by its name, and reported gone only once Production holds no store name', async () => {
  const disconnect = (args: string[]) => args[0] === 'integration' && args[2] === 'disconnect';
  // Vercel takes the store's env vars off the project with the connection.
  let connected = true;
  const store = 'KV_REST_API_URL  Encrypted\nKV_REST_API_TOKEN  Encrypted\n';
  const gone = cli((args) => {
    if (disconnect(args)) connected = false;
    return account(connected ? store : '')(args);
  });
  const host = vercelHost({ dir: linkedFolder(), team: 'north', project: 'studio', run: gone.run });
  assert.equal(await host.disconnectDatabase('upstash', 'north-review'), true);
  assert.deepEqual(
    gone.seen.filter(({ args }) => args[0] === 'integration').map(({ args }) => args.join(' ')),
    ['integration resource disconnect north-review studio --yes --scope north'],
  );
  // Left on Production, refused by Vercel, or a name no resource can have: not gone.
  const left = cli(account(store));
  assert.equal(
    await vercelHost({
      dir: linkedFolder(),
      team: 'north',
      project: 'studio',
      run: left.run,
    }).disconnectDatabase('upstash', 'north-review'),
    false,
  );
  const failing = cli((args) =>
    disconnect(args) ? { status: 1, stdout: '', stderr: 'Error' } : account(store)(args),
  );
  assert.equal(
    await vercelHost({
      dir: linkedFolder(),
      team: 'north',
      project: 'studio',
      run: failing.run,
    }).disconnectDatabase('upstash', 'north-review'),
    false,
  );
  assert.equal(await host.disconnectDatabase('upstash', 'two words'), false);
});

test('the deploy is read back by its id, and the deployment list follows every page', async () => {
  const { run } = cli(account());
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
  assert.deepEqual(await host.deploy(), { id: 'dpl_new', state: 'READY' });
  assert.deepEqual(
    (await host.deployments()).map((d) => d.id),
    ['dpl_new', 'dpl_a', 'dpl_b'],
  );
  const refused = cli((args) =>
    args.includes('DELETE') ? { status: 1, stdout: '', stderr: 'Forbidden' } : ok(),
  );
  await assert.rejects(
    vercelHost({ dir: folder(), team: 't', project: 'studio', run: refused.run }).removeDeployment('dpl_a'),
    /would not delete the older deployment dpl_a/,
  );
});

test('each removal skips the CLI’s DELETE question, names the team, and deletes only the one deployment or host', async () => {
  const { seen, run } = cli((args) =>
    args[0] === 'api' && args[1].startsWith('/v9/projects/studio/domains/')
      ? ok('{"verified":true}')
      : account()(args),
  );
  const host = vercelHost({ dir: folder(), team: 't', project: 'studio', run });
  await host.removeDeployment('dpl_Ab12');
  assert.equal(await host.removeDomain('acme.example.com'), 'removed');
  assert.deepEqual(
    seen.filter(({ args }) => args.includes('DELETE')).map(({ args }) => args.join(' ')),
    [
      `api /v13/deployments/dpl_Ab12 --raw -X DELETE ${SKIP} --scope t`,
      `api /v9/projects/studio/domains/acme.example.com --raw -X DELETE ${SKIP} --scope t`,
    ],
  );
  // The flag is on the two DELETEs only.
  assert.equal(seen.filter(({ args }) => args.includes(SKIP)).length, 2);
  // Anything that is not a deployment id or a host name is refused before the CLI runs:
  // a project's name, a URL, a path.
  seen.length = 0;
  for (const id of ['studio', 'studio-abc123-team.vercel.app', 'dpl_a/../x', ''])
    await assert.rejects(host.removeDeployment(id), /not a deployment id; nothing was removed/, id);
  for (const name of ['Acme.example.com', 'acme.example.com/x', 'acme', '../x'])
    await assert.rejects(host.removeDomain(name), /not a host name; no domain was removed/, name);
  assert.deepEqual(seen, []);
});

test('studio deploy on the Vercel adapter deletes every older deployment, run without a terminal', async () => {
  // A team whose deployment list the DELETEs change, behind the CLI that refuses an unconfirmed one.
  let listed = ['dpl_new', 'dpl_old', 'dpl_preview'];
  const { seen, run } = cli((args) => {
    const path = args[1] ?? '';
    if (args[0] === 'api' && path.startsWith('/v13/deployments/dpl_') && args.includes('DELETE')) {
      listed = listed.filter((id) => `/v13/deployments/${id}` !== path);
      return ok('{"state":"DELETED"}');
    }
    if (args[0] === 'api' && path.startsWith('/v6/deployments'))
      return ok(
        JSON.stringify({ deployments: listed.map((uid) => ({ uid, state: 'READY' })), pagination: {} }),
      );
    return account()(args);
  });
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
  assert.deepEqual(await deployAlone(host), { deployment: 'dpl_new', removed: ['dpl_old', 'dpl_preview'] });
  assert.deepEqual(listed, ['dpl_new']);
  assert.equal(
    seen.some(({ args }) => args.includes('DELETE') && args.includes('dpl_new')),
    false,
  );
});

test('a signed-out CLI says to sign in; a missing CLI says to install it', async () => {
  const out = cli(() => ({
    status: 1,
    stdout: '',
    stderr: 'Error: No existing credentials found. Please run `vercel login`',
  }));
  await assert.rejects(
    vercelHost({ dir: folder(), team: 't', project: 'p', run: out.run }).deploy(),
    (e: Error & { detail?: { fix?: string } }) => /design-hub signin/.test(String(e.detail?.fix)),
  );
  await assert.rejects(
    vercelHost({ dir: folder(), team: 't', project: 'p', run: () => null }).deploy(),
    /not installed/,
  );
});

test('a sign-in that cannot reach the team stops before anything is made, names the account and the team, and works once signed in again', async () => {
  const dir = folder();
  let user = 'north';
  const team = { north: ['north-team'], kai: ['acme'] } as Record<string, string[]>;
  const studio = account('', false);
  const { seen, run } = cli((args, cwd) => {
    if (args[0] === 'whoami') return ok(`> ${user}\n${user}`);
    if (!team[user].includes(args[args.indexOf('--scope') + 1]))
      return { status: 1, stdout: '', stderr: 'Error: The specified scope does not exist' };
    return studio(args, cwd);
  });
  const host = vercelHost({ dir, team: 'acme', project: 'studio', run });
  await assert.rejects(host.link(true), (e: CliError) => {
    assert.equal(e.detail.code, 'team_unreachable');
    assert.equal(e.detail.account, 'north');
    assert.equal(e.detail.team, 'acme');
    assert.match(e.message, /signed in as north, which cannot reach team acme/);
    assert.match(String(e.detail.fix), /design-hub signin --team acme/);
    return true;
  });
  // Only the first read ran, and the who-is-signed-in ask: no project, no link.
  assert.deepEqual(
    seen.map(({ args }) => args[0]),
    ['api', 'whoami'],
  );

  // The CLI's other refusal of a team says the same.
  const other = cli(() => ({
    status: 1,
    stdout: '',
    stderr: 'Error: You do not have access to the specified team',
  }));
  await assert.rejects(
    vercelHost({ dir: folder(), team: 'acme', project: 'studio', run: other.run }).deploy(),
    (e: CliError) => e.detail.code === 'team_unreachable' && e.detail.account === null,
  );

  user = 'kai';
  assert.equal(await host.link(true), 'created');
});

test('the CNAME a host points at is Vercel’s first-ranked one, without its dot', () => {
  assert.equal(
    cnameTarget({
      recommendedCNAME: [
        { rank: 2, value: 'cname.vercel-dns.com.' },
        { rank: 1, value: 'Abc.vercel-dns-016.com.' },
      ],
    }),
    'abc.vercel-dns-016.com',
  );
  assert.throws(() => cnameTarget({}), /named no record/);
});

test('the host proof is waited for behind the port, never slept in a test, and only its answer passes', async () => {
  const proof = { ask: 'a'.repeat(43), answer: 'b'.repeat(43) };
  let tries = 0;
  const waits: number[] = [];
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(String(url));
    tries += 1;
    if (tries < 3) throw new Error('no certificate yet');
    return new Response(proof.answer, { status: 200 });
  }) as unknown as typeof fetch;
  const host = vercelHost({
    dir: folder(),
    team: 't',
    project: 'p',
    run: () => ok(),
    fetcher,
    wait: async (ms) => waits.push(ms),
  });
  assert.equal(await host.reaches('acme.example.com', proof), true);
  assert.equal(waits.length, 2);
  // It asks the proof's path on the host, and the answer never leaves this machine.
  assert.deepEqual(asked, Array(3).fill(`https://acme.example.com/_gate/proof/${proof.ask}`));
  // Any other server's answer, whatever its status and headers, and Vercel's own for a host on no project.
  const answers: [number, string, Record<string, string>][] = [
    [200, '<h1>Welcome</h1>', { server: 'nginx' }],
    [200, '', {}],
    [401, 'Sign in with the link the studio sent you.', {}],
    [404, 'Not found.', {}],
    [200, `${proof.answer}\n`, {}],
    [201, proof.answer, {}],
    [404, '', { 'x-vercel-error': 'DEPLOYMENT_NOT_FOUND' }],
  ];
  for (const [status, body, headers] of answers) {
    const elsewhere = (async () => new Response(body, { status, headers })) as unknown as typeof fetch;
    const never = vercelHost({
      dir: folder(),
      team: 't',
      project: 'p',
      run: () => ok(),
      fetcher: elsewhere,
      wait: async () => {},
    });
    assert.equal(await never.reaches('acme.example.com', proof), false, `${status} ${body}`);
  }
});

test('removeSecret takes a Production env var off through the studio’s link, and calls nothing for one not there', async () => {
  const { seen, run } = cli(account('RESEND_API_KEY  Encrypted\n'));
  const host = vercelHost({ dir: linkedFolder(), team: 't', project: 'studio', run });
  assert.equal(await host.removeSecret('RESEND_API_KEY'), 'removed');
  assert.equal(await host.removeSecret('MAIL_FROM'), 'absent');
  const removes = seen
    .filter(({ args }) => args[0] === 'env' && args[1] === 'rm')
    .map(({ args }) => args.join(' '));
  assert.deepEqual(removes, ['env rm RESEND_API_KEY production --yes --scope t']);
  const unlinked = cli(account('RESEND_API_KEY  Encrypted\n'));
  const elsewhere = vercelHost({ dir: folder(), team: 't', project: 'studio', run: unlinked.run });
  await assert.rejects(elsewhere.removeSecret('RESEND_API_KEY'), /not linked to project studio/);
  assert.equal(
    unlinked.seen.some(({ args }) => args[0] === 'env'),
    false,
  );
});
