/// <reference types="node" />
// The host port: what the studio commands ask of the account that runs the
// studio site. One adapter, Vercel, through its CLI. Every call names the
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
import { CliError } from './cli.ts';
import { upstashTerms } from './deploy.ts';
import { BLOB_NAME, STORE_NAMES } from './studios.ts';
import { type Run, vercel } from './vercel.ts';

export type Deployment = { id: string; state: string };
export type Verification = { type: string; domain: string; value: string };
export type DomainState = { verified: boolean; verification: Verification[] };
/** A host proof from the review store (startProof): the ask goes out, and only the studio's gate sends the answer back. */
export type Proof = { ask: string; answer: string };

export interface Host {
  /** Links the studio folder to its project, creating the project when `create` and it is missing. */
  link(create: boolean): Promise<'created' | 'linked' | 'kept'>;
  /** Sets a production secret that is not there yet, its value on stdin. */
  setSecret(name: string, value: string): Promise<'set' | 'kept'>;
  /** Whether Production has an env var of this name; its value is never read. */
  hasEnv(name: string): Promise<boolean>;
  /** Production values of these names, read into memory, never into a file left behind. */
  pullEnv(names: readonly string[]): Promise<Record<string, string>>;
  /**
   * The review store (Upstash for Redis) when production has none: the
   * team's existing database of the name given, connected, or else a new
   * one, only ever on the free plan. A database serves one studio only:
   * `studio create` checks the one connected is no other studio's before it
   * writes to it (server/mark.ts).
   */
  provisionDatabase(existing?: string): Promise<'created' | 'connected' | 'kept'>;
  /**
   * Takes the team's database of this name off the studio project, its
   * env vars with it, for a `studio create` that connected another studio's.
   * True once Production holds neither store name; false when the
   * disconnect failed or left them, so the refusal can say what is left.
   */
  disconnectDatabase(name: string): Promise<boolean>;
  /** The private file store (Vercel Blob), made and connected when production has none. */
  provisionFiles(region: string): Promise<'created' | 'kept'>;
  /** Puts a host on the studio project, or asks Vercel to verify one already there. */
  addDomain(host: string): Promise<DomainState>;
  removeDomain(host: string): Promise<'removed' | 'absent'>;
  /** The CNAME target Vercel asks a host under another DNS provider to point at. */
  recordFor(host: string): Promise<string>;
  /** Whether the host answers the proof over HTTPS from this studio's own gate, waiting up to a minute. */
  reaches(host: string, proof: Proof): Promise<boolean>;
  /** A production deployment of the studio folder, once it is ready. */
  deploy(): Promise<Deployment>;
  /** Every deployment of the studio project, of any target or state. */
  deployments(): Promise<Deployment[]>;
  removeDeployment(id: string): Promise<void>;
}

/**
 * Deploys the studio site and then puts every older deployment out of reach,
 * since a request can name a deployment by its id and be served by that
 * deployment's gate and functions (studios-findings.md, section 1, pinning):
 * a fix, or a rotated secret, is in force only once no older one answers.
 * It deletes nothing unless the project's list holds the new deployment, since
 * one made on another project would leave the list without a live one. It
 * deletes them, then lists the project again and fails unless the new
 * deployment is the only one left.
 */
export async function deployAlone(host: Host): Promise<{ deployment: string; removed: string[] }> {
  const live = await host.deploy();
  if (live.state !== 'READY')
    throw new CliError(`The new deployment is ${live.state}, not ready; nothing older was removed.`, {
      deployment: live.id,
      fix: 'Run design-hub studio deploy again once its build log is fixed.',
    });
  const listed = await host.deployments();
  if (!listed.some((d) => d.id === live.id))
    throw new CliError('The new deployment is not one of the studio project’s; nothing was removed.', {
      deployment: live.id,
      fix: 'Run design-hub studio link --dir <the studio folder>, then design-hub studio deploy again. The new deployment is on another project: delete it there on Vercel.',
    });
  const older = listed.filter((d) => d.id !== live.id).map((d) => d.id);
  for (const id of older) await host.removeDeployment(id);
  const left = await host.deployments();
  const still = left.filter((d) => d.id !== live.id).map((d) => d.id);
  if (still.length || !left.some((d) => d.id === live.id))
    throw new CliError('An older deployment of the studio site can still be reached.', {
      deployment: live.id,
      left: still,
      fix: 'Delete each one listed in the project’s Deployments page on Vercel, then run design-hub studio deploy again.',
    });
  return { deployment: live.id, removed: older };
}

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
const NO_FREE_PLAN = /billing plan not found|plan[^\n]*not (found|available)/i;

/** What `vercel api` answered, parsed; null for a 404, which some calls read as "not there". */
type Api = (path: string, method?: string, fields?: string[]) => Promise<Record<string, any> | null>;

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
    async provisionDatabase(existing) {
      const have = await names();
      if (STORE_NAMES.every((n) => have.has(n))) return 'kept';
      if (existing !== undefined) {
        if (!RESOURCE_NAME.test(existing))
          throw new CliError('--database takes the name of a database the team has.', { got: existing });
        const out = await linked(['integration', 'resource', 'connect', existing, project, '--yes']);
        if (out.status !== 0)
          throw new CliError(`Could not connect the database ${existing} to the studio project.`, {
            stderr: out.stderr.trim().slice(-600),
            fix: `Check the name on team ${team}'s Storage page on Vercel, then run this again.`,
          });
        return 'connected';
      }
      // Only ever the free plan: a team without one is refused by the Marketplace, and nothing is bought.
      const args = [
        'integration',
        'add',
        'upstash/upstash-kv',
        '--name',
        `${project}-review`,
        '--plan',
        'free',
      ];
      const out = await linked([...args, '-e', 'production', '--no-env-pull']);
      if (out.status !== 0) {
        if (NO_FREE_PLAN.test(out.stderr))
          throw new CliError(
            `Team ${team} cannot have a free review store (Upstash for Redis); nothing was bought.`,
            {
              stderr: out.stderr.trim().slice(-600),
              fix: `A team gets one free database from the Marketplace, and a database serves one studio only: never connect one another studio uses. If team ${team} has a database no studio uses (its Storage page on Vercel), run this again with --database <its name>; else give this studio a team or an Upstash account of its own.`,
            },
          );
        const terms = upstashTerms(out.stderr, team);
        throw new CliError('Could not add the review store (Upstash for Redis) to the studio project.', {
          stderr: out.stderr.trim().slice(-600),
          terms: terms.url,
          fix: `Most often the team has not accepted the Upstash terms. Tell the user, word for word: "${terms.say}" Then run this again; or connect a database the team has that no studio uses with --database <its name>.`,
        });
      }
      return 'created';
    },
    async disconnectDatabase(name) {
      if (!RESOURCE_NAME.test(name)) return false;
      const out = await linked(['integration', 'resource', 'disconnect', name, project, '--yes']);
      if (out.status !== 0) return false;
      const have = await names();
      return !STORE_NAMES.some((n) => have.has(n));
    },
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
