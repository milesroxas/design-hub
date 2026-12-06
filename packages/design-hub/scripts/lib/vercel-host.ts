/// <reference types="node" />
// The host port's Vercel adapter (scripts/lib/host.ts), through its CLI. Every call names the
// studio's team (`--scope`), so no command ever acts in whichever team the CLI
// last switched to. A call that acts through the folder's link (deploy, env,
// the stores) runs only once the link is the studio's project in that team,
// and the CLI never sees the env vars that would pick another. No call prints
// a value: secrets go in on stdin and come back only into the folder's `.env`.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostName, proofPath } from '../../core/prototype.ts';
import { readEnv } from '../../server/env.ts';
import type { StoreKind } from '../../server/stores/index.ts';
import { CliError } from './cli.ts';
import { upstashTerms } from './deploy.ts';
import type { Deployment, Host, Proof } from './host.ts';
import { BLOB_NAME, hasStore, STORE_NAMES } from './studios.ts';
import { type Run, vercel } from './vercel.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HTTPS_TRIES = 20;
const HTTPS_GAP_MS = 3000;

type VercelOptions = {
  dir: string;
  team: string;
  project: string;
  run?: (cwd: string, args: string[], input?: string) => Run | null;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<unknown>;
};

/**
 * A DELETE through `vercel api`. The CLI (59.x) asks before every DELETE and,
 * with no terminal (as every design-hub command runs), refuses one unless it is
 * told to skip that question. Only the two removals send it, each on a path
 * built from a checked deployment id or host. `vercel remove` is not used: it
 * also looks its argument up as a project and deletes any project it matches.
 * No CLI command takes one host off one project (`vercel domains rm` takes the
 * domain off the whole team).
 */
const DELETE = ['-X', 'DELETE', '--dangerously-skip-permissions'];
const DEPLOYMENT_ID = /^dpl_[A-Za-z0-9]+$/;
/** A Marketplace resource's name, as `vercel integration resource connect` takes it. */
const RESOURCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** What the Marketplace answers a plan the team cannot have (studios-findings.md, section 5). */
const PLAN_NOT_FOUND = /billing plan not found|plan[^\n]*not (found|available)/i;

/**
 * The plan the Marketplace labels exactly Free, from the plans its refusal of
 * an unknown plan id lists (`Available plans: free_v3 (Free), launch_v3
 * (Launch), …`), or null when it lists none so labelled.
 */
function freePlanOf(stderr: string): string | null {
  const listed = stderr.split(/Available plans:/i)[1]?.split(/\.\s|\n/)[0] ?? '';
  for (const [, id, label] of listed.matchAll(/([A-Za-z0-9_-]+) \(([^)]*)\)/g))
    if (label === 'Free') return id;
  return null;
}

/** The Marketplace product a new review store of each kind is made from, and its free plan's id as last seen. */
const MARKETPLACE: Record<StoreKind, { product: string; label: string; plan: string }> = {
  upstash: { product: 'upstash/upstash-kv', label: 'Upstash for Redis', plan: 'free' },
  postgres: { product: 'neon', label: 'Neon Postgres', plan: 'free_v3' },
};

/**
 * Why no new free database was added: the free plan's id refused again (the
 * team may still have one), no plan labelled Free (the team cannot have
 * one), or anything else, most often the terms (addFailed).
 */
function notAdded(kind: StoreKind, stderr: string, free: string | null, team: string): CliError {
  const { label } = MARKETPLACE[kind];
  const tail = stderr.trim().slice(-600);
  const own = `If team ${team} has a database no studio uses (its Storage page on Vercel), run this again with --database <its name>.`;
  if (!PLAN_NOT_FOUND.test(stderr)) return addFailed(kind, stderr, team);
  if (free)
    return new CliError(`The Marketplace did not take ${label}'s free plan (${free}); nothing was bought.`, {
      stderr: tail,
      fix: `Run this again in a few minutes. ${own}`,
    });
  return new CliError(
    `Team ${team} cannot have a free review store (${label}): the Marketplace offers it no free plan; nothing was bought.`,
    {
      stderr: tail,
      fix: `A database serves one studio only: never connect one another studio uses. ${own} Else give this studio a team or a ${label} account of its own.`,
    },
  );
}

/**
 * Why a new review store could not be added, most often terms the team has
 * not accepted: for Upstash the words to send the user (upstashTerms), for
 * Neon the link the CLI printed, else its Marketplace page.
 */
function addFailed(kind: StoreKind, stderr: string, team: string): CliError {
  const tail = stderr.trim().slice(-600);
  const or = 'or connect a database the team has that no studio uses with --database <its name>.';
  if (kind === 'upstash') {
    const terms = upstashTerms(stderr, team);
    return new CliError('Could not add the review store (Upstash for Redis) to the studio project.', {
      stderr: tail,
      terms: terms.url,
      fix: `Most often the team has not accepted the Upstash terms. Tell the user, word for word: "${terms.say}" Then run this again; ${or}`,
    });
  }
  const url =
    stderr.match(/https:\/\/vercel\.com\/\S*accept-terms\S*/)?.[0] ?? 'https://vercel.com/marketplace/neon';
  return new CliError('Could not add the review store (Neon Postgres) to the studio project.', {
    stderr: tail,
    terms: url,
    fix: `Most often the team has not accepted the Neon terms. Tell the user, word for word: "Open ${url} for the ${team} team and accept the Neon terms. Stop once they are accepted: the rerun creates the database and connects it to this project." Then run this again; ${or}`,
  });
}

/**
 * What Vercel CLI 59.x prints, before it runs any command, for a `--scope` the
 * signed-in account cannot reach: a team it is not a member of, or one that
 * does not exist.
 */
const SCOPE_REFUSED = /specified scope does not exist|do not have access to the specified (team|account)/i;

/** The account `vercel whoami` names, or null when the CLI is signed out. */
function signedInAs(run: NonNullable<VercelOptions['run']>, dir: string): string | null {
  const out = run(dir, ['whoami']);
  if (out?.status !== 0) return null;
  return out.stdout.trim().split('\n').pop()?.trim() || null;
}

/**
 * The stop for a sign-in that cannot reach the studio's team. It names the
 * account signed in and the team it needs, and its fix starts a new sign-in:
 * the person picks the right account in the browser.
 */
function cannotReach(team: string, account: string | null): CliError {
  const who = account ? `is signed in as ${account}, which` : 'is signed in to an account that';
  return new CliError(`Vercel on this Mac ${who} cannot reach team ${team}. Nothing was changed on Vercel.`, {
    code: 'team_unreachable',
    account,
    team,
    fix: `Run design-hub signin --team ${team}. Send the user its url as one button, with its say line beside it. Then run design-hub signin --team ${team} --wait 300, and run this again.`,
  });
}

/** What `vercel api` answered, parsed; null for a 404, which some calls read as "not there". */
type Api = (path: string, method?: string, fields?: string[]) => Promise<Record<string, any> | null>;

/** A team's plan as Vercel names it, as the file budget reads it: Hobby is free, any other plan pays for its usage. */
export const planOf = (name: string): 'free' | 'paid' => (name === 'hobby' ? 'free' : 'paid');

/** The env vars the Vercel CLI (59.x) reads to pick a project or team over the folder's link and `--scope`. */
export const PICKERS = [
  'VERCEL_ORG_ID',
  'VERCEL_PROJECT_ID',
  'NOW_ORG_ID',
  'NOW_PROJECT_ID',
  'VERCEL_TEAM_ID',
];

/** The caller's env without the names that would send a studio command to another project or team. */
function studioCliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of PICKERS) delete out[name];
  return out;
}

const studioCli = (cwd: string, args: string[], input?: string) =>
  vercel(cwd, args, input, studioCliEnv(process.env));

/** The ids `.vercel/project.json` links the folder to, or none when it is missing or unreadable. */
function linkOf(dir: string): { projectId?: unknown; orgId?: unknown } {
  try {
    return JSON.parse(readFileSync(join(dir, '.vercel', 'project.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** The Vercel adapter. Every call goes through `call`, which adds `--scope <team>`. */
export function vercelHost({
  dir,
  team,
  project,
  run = studioCli,
  fetcher = fetch,
  wait = sleep,
}: VercelOptions): Host {
  const call = (args: string[], input?: string): Run => {
    const out = run(dir, [...args, '--scope', team], input);
    if (!out)
      throw new CliError('The Vercel CLI is not installed.', {
        fix: 'npm i -g vercel, then design-hub signin.',
      });
    // Vercel refuses the scope before the command runs, so this stops ahead of any change.
    if (out.status !== 0 && SCOPE_REFUSED.test(out.stderr)) throw cannotReach(team, signedInAs(run, dir));
    return out;
  };
  const must = (args: string[], input?: string): string => {
    const out = call(args, input);
    if (out.status !== 0) throw failed(args, out);
    return out.stdout;
  };
  const api: Api = async (path, method = 'GET', fields = []) => {
    const verb = method === 'GET' ? [] : method === 'DELETE' ? DELETE : ['-X', method];
    const args = ['api', path, '--raw', ...verb];
    const out = call([...args, ...fields.flatMap((f) => ['-F', f])]);
    if (out.status !== 0) {
      if (/\b404\b|not[_ ]found/i.test(`${out.stdout}\n${out.stderr}`)) return null;
      throw failed(['api', method, path], out);
    }
    return out.stdout.trim() ? (JSON.parse(out.stdout) as Record<string, any>) : {};
  };
  /** The studio's project on its team, as ids, or null when the team has none of that name. */
  const studioProject = async (): Promise<{ id: unknown; org: unknown } | null> => {
    const found = await api(`/v9/projects/${encodeURIComponent(project)}`);
    return found ? { id: found.id, org: found.accountId } : null;
  };
  /** Whether `.vercel/project.json` is that project, in that team, by id: a name alone can be another team's. */
  const linkedTo = (want: { id: unknown; org: unknown } | null): boolean => {
    const have = linkOf(dir);
    return (
      !!want &&
      typeof want.id === 'string' &&
      typeof want.org === 'string' &&
      have.projectId === want.id &&
      have.orgId === want.org
    );
  };
  /** A call the CLI sends wherever the folder is linked: refused, before it runs, unless that is the studio. */
  const linked = async (args: string[], input?: string): Promise<Run> => {
    if (!linkedTo(await studioProject()))
      throw new CliError(
        `The studio folder is not linked to project ${project} in team ${team}; nothing was changed.`,
        {
          dir,
          fix: `design-hub studio link --dir ${dir}, then run this again.`,
        },
      );
    return call(args, input);
  };
  const linkedMust = async (args: string[], input?: string): Promise<string> => {
    const out = await linked(args, input);
    if (out.status !== 0) throw failed(args, out);
    return out.stdout;
  };
  const names = async (): Promise<Set<string>> =>
    new Set(
      [...(await linkedMust(['env', 'ls', 'production'])).matchAll(/^\s*([A-Z][A-Z0-9_]*)\s/gm)].map(
        (m) => m[1],
      ),
    );
  /**
   * The team's database of this name, connected. One of another kind brings
   * none of this kind's names: this run connected it, so this run lets it go.
   */
  const connectExisting = async (kind: StoreKind, existing: string): Promise<'connected'> => {
    if (!RESOURCE_NAME.test(existing))
      throw new CliError('--database takes the name of a database the team has.', { got: existing });
    const out = await linked(['integration', 'resource', 'connect', existing, project, '--yes']);
    if (out.status !== 0)
      throw new CliError(`Could not connect the database ${existing} to the studio project.`, {
        stderr: out.stderr.trim().slice(-600),
        fix: `Check the name on team ${team}'s Storage page on Vercel, then run this again.`,
      });
    const now = await names();
    if (hasStore(kind, (n) => now.has(n))) return 'connected';
    const gone = await disconnect(kind === 'upstash' ? 'postgres' : 'upstash', existing);
    throw new CliError(
      `${existing} is not ${kind === 'upstash' ? 'an Upstash for Redis' : 'a Postgres'} database; ${gone ? 'it was disconnected again from' : 'it is still connected to'} project ${project}, and nothing was written to it.`,
      {
        fix: gone
          ? `Run this again with --database <a ${kind} database the team has>, or without --database for a new free one.`
          : `Disconnect ${existing} from project ${project} on team ${team}'s Storage page on Vercel, then run this again with --database <a ${kind} database the team has>, or without it.`,
      },
    );
  };
  /**
   * A new database on the free plan only: a team without one is refused by
   * the Marketplace, and nothing is bought. The plan id changes now and then,
   * so a refused id is asked once more by the plan the Marketplace labels
   * Free, never by another.
   */
  const addFree = async (kind: StoreKind): Promise<'created'> => {
    const { product, plan } = MARKETPLACE[kind];
    const add = (id: string) =>
      linked([
        'integration',
        'add',
        product,
        '--name',
        `${project}-review`,
        '--plan',
        id,
        '-e',
        'production',
        '--no-env-pull',
      ]);
    let out = await add(plan);
    const free = PLAN_NOT_FOUND.test(out.stderr) ? freePlanOf(out.stderr) : null;
    if (out.status !== 0 && free && free !== plan) out = await add(free);
    if (out.status !== 0) throw notAdded(kind, out.stderr, free, team);
    return 'created';
  };
  /** Takes a team database off the project; true once Production holds none of the kind's names. */
  const disconnect = async (kind: StoreKind, name: string): Promise<boolean> => {
    if (!RESOURCE_NAME.test(name)) return false;
    const out = await linked(['integration', 'resource', 'disconnect', name, project, '--yes']);
    if (out.status !== 0) return false;
    const have = await names();
    return !STORE_NAMES[kind].some((n) => have.has(n));
  };
  const domainPath = (host: string) =>
    `/v9/projects/${encodeURIComponent(project)}/domains/${encodeURIComponent(host)}`;

  return {
    async link(create) {
      const want = await studioProject();
      if (linkedTo(want)) return 'kept';
      if (create && want)
        throw new CliError(`Team ${team} already has a project named ${project}.`, {
          fix: 'Pick another --project, or run design-hub studio link on the folder that made it.',
        });
      if (!create && !want)
        throw new CliError(`Team ${team} has no project named ${project}.`, {
          fix: 'Check vercel.team and vercel.project in studio.json.',
        });
      if (create) must(['project', 'add', project]);
      must(['link', '--yes', '--project', project]);
      if (!linkedTo(await studioProject()))
        throw new CliError(
          `vercel link did not link the studio folder to project ${project} in team ${team}.`,
          {
            dir,
            fix: `Delete ${join(dir, '.vercel')}, then run this again.`,
          },
        );
      return create ? 'created' : 'linked';
    },
    async hasEnv(name) {
      return (await names()).has(name);
    },
    async setSecret(name, value) {
      if ((await names()).has(name)) return 'kept';
      await linkedMust(['env', 'add', name, 'production', '--sensitive', '--yes'], value);
      return 'set';
    },
    async removeSecret(name) {
      if (!(await names()).has(name)) return 'absent';
      await linkedMust(['env', 'rm', name, 'production', '--yes']);
      return 'removed';
    },
    async pullEnv(wanted) {
      const tmp = mkdtempSync(join(tmpdir(), 'studio-env-'));
      try {
        await linkedMust(['env', 'pull', join(tmp, '.env'), '--environment=production', '--yes']);
        const pulled = readEnv(tmp);
        return Object.fromEntries(wanted.filter((n) => pulled[n]).map((n) => [n, pulled[n]]));
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    async provisionDatabase(kind, existing) {
      const have = await names();
      if (hasStore(kind, (n) => have.has(n))) return 'kept';
      const other = kind === 'upstash' ? 'postgres' : 'upstash';
      const others = STORE_NAMES[other].filter((n) => have.has(n));
      if (others.length)
        throw new CliError(
          `Production on project ${project} holds another database's names (${others.join(', ')}), and the studio site refuses to guess between two; nothing was connected.`,
          {
            fix: `On team ${team}'s Storage page on Vercel, disconnect that database from project ${project}, then run this again.`,
          },
        );
      return existing === undefined ? addFree(kind) : connectExisting(kind, existing);
    },
    disconnectDatabase: (kind, name) => disconnect(kind, name),
    async provisionFiles(region) {
      if ((await names()).has(BLOB_NAME)) return 'kept';
      await linkedMust([
        'blob',
        'create-store',
        `${project}-files`,
        '--access',
        'private',
        '--region',
        region,
        '--yes',
      ]);
      return 'created';
    },
    async addDomain(host) {
      const existing = await api(domainPath(host));
      const state =
        existing === null
          ? await api(`/v10/projects/${encodeURIComponent(project)}/domains`, 'POST', [`name=${host}`])
          : existing.verified
            ? existing
            : await api(`${domainPath(host)}/verify`, 'POST');
      return {
        verified: state?.verified === true,
        verification: state?.verification ?? existing?.verification ?? [],
      };
    },
    async removeDomain(host) {
      if (hostName(host) !== host) throw new CliError(`${host} is not a host name; no domain was removed.`);
      if ((await api(domainPath(host))) === null) return 'absent';
      await api(domainPath(host), 'DELETE');
      return 'removed';
    },
    async recordFor(host) {
      const config = await api(
        `/v6/domains/${encodeURIComponent(host)}/config?projectIdOrName=${encodeURIComponent(project)}`,
      );
      return cnameTarget(config);
    },
    async reaches(host, proof) {
      for (let i = 0; i < HTTPS_TRIES; i++) {
        if (await answers(fetcher, host, proof)) return true;
        await wait(HTTPS_GAP_MS);
      }
      return false;
    },
    async deploy() {
      const out = await linked(['deploy', '--prod', '--yes']);
      const url = `${out.stdout}\n${out.stderr}`.match(/https:\/\/([\w.-]+\.vercel\.app)/)?.[1];
      if (out.status !== 0 || !url) throw failed(['deploy', '--prod'], out);
      const found = await api(`/v13/deployments/${encodeURIComponent(url)}`);
      if (!found?.id)
        throw new CliError('The new deployment could not be read back.', {
          fix: 'Run design-hub studio deploy again.',
        });
      return { id: String(found.id), state: String(found.readyState ?? found.status ?? '') };
    },
    async deployments() {
      const all: Deployment[] = [];
      let until = '';
      do {
        const page = await api(
          `/v6/deployments?projectId=${encodeURIComponent(project)}&limit=100${until ? `&until=${until}` : ''}`,
        );
        for (const d of (page?.deployments ?? []) as { uid: string; state?: string; readyState?: string }[])
          all.push({ id: d.uid, state: String(d.state ?? d.readyState ?? '') });
        until = page?.pagination?.next ? String(page.pagination.next) : '';
      } while (until);
      return all;
    },
    async plan() {
      // The team the studio's project is on, by id: its billing plan names it (hobby, pro, enterprise).
      const org = (await studioProject())?.org;
      const account = typeof org === 'string' ? await api(`/v2/teams/${encodeURIComponent(org)}`) : null;
      const plan = account?.billing?.plan;
      if (typeof plan !== 'string') throw new CliError(`Vercel did not say which plan team ${team} is on.`);
      return planOf(plan);
    },
    async removeDeployment(id) {
      if (!DEPLOYMENT_ID.test(id)) throw new CliError(`${id} is not a deployment id; nothing was removed.`);
      const out = call(['api', `/v13/deployments/${id}`, '--raw', ...DELETE]);
      if (out.status !== 0)
        throw new CliError(`Vercel would not delete the older deployment ${id}.`, {
          stderr: out.stderr.trim().slice(-600),
          fix: 'Delete it in the project’s Deployments page on Vercel, then run design-hub studio deploy again.',
        });
    },
  };
}

function failed(args: string[], out: Run): CliError {
  return new CliError(`vercel ${args.slice(0, 2).join(' ')} failed.`, {
    stderr: out.stderr.trim().slice(-600),
    fix: /log ?in|credentials|token|not authorized/i.test(out.stderr)
      ? 'design-hub signin, send the user its url, then run this again.'
      : undefined,
  });
}

/** Vercel's first-ranked CNAME for a host, without its trailing dot. */
export function cnameTarget(config: Record<string, any> | null): string {
  const ranked = ((config?.recommendedCNAME ?? []) as { rank: number; value: string }[])
    .slice()
    .sort((a, b) => a.rank - b.rank);
  const value = ranked[0]?.value?.replace(/\.$/, '').toLowerCase();
  if (!value)
    throw new CliError('Vercel named no record for this host.', { fix: 'Run this again in a minute.' });
  return value;
}

/**
 * A host answers from this studio's site: asked the proof's path over HTTPS,
 * it sends back the proof's answer, which only the gate reading this studio's
 * store has. Any other answer, whatever its status or headers, is another
 * server's, or a site that does not know the client yet.
 */
async function answers(fetcher: typeof fetch, host: string, { ask, answer }: Proof): Promise<boolean> {
  try {
    const res = await fetcher(`https://${host}${proofPath(ask)}`, { redirect: 'manual' });
    return res.status === 200 && (await res.text()) === answer;
  } catch {
    return false;
  }
}
