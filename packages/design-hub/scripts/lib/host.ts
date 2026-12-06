/// <reference types="node" />
// The host port: what the studio commands ask of the account that runs the
// studio site, whichever host that is. One adapter, Vercel, through its CLI
// (scripts/lib/vercel-host.ts); a studio names its host in studio.json
// (`providers.host`), and hostFor picks the adapter by that name.
import type { StoreKind } from '../../server/stores/index.ts';
import { CliError } from './cli.ts';
import type { StudioConfig } from './studios.ts';
import { vercelHost } from './vercel-host.ts';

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
  /** Takes a production env var off, so a new value can be set in its place (setSecret keeps one there). */
  removeSecret(name: string): Promise<'removed' | 'absent'>;
  /** Whether Production has an env var of this name; its value is never read. */
  hasEnv(name: string): Promise<boolean>;
  /** Production values of these names, read into memory, never into a file left behind. */
  pullEnv(names: readonly string[]): Promise<Record<string, string>>;
  /**
   * The review store of this kind (Upstash for Redis, or Postgres) when
   * production has none: the team's existing database of the name given,
   * connected, or else a new one, only ever on the free plan. A database
   * serves one studio only: `studio create` checks the one connected is no
   * other studio's before it writes to it (server/mark.ts).
   */
  provisionDatabase(kind: StoreKind, existing?: string): Promise<'created' | 'connected' | 'kept'>;
  /**
   * Takes the team's database of this name off the studio project, its
   * env vars with it, for a `studio create` that connected another studio's.
   * True once Production holds none of the kind's store names; false when
   * the disconnect failed or left them, so the refusal can say what is left.
   */
  disconnectDatabase(kind: StoreKind, name: string): Promise<boolean>;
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
  /**
   * The team's hosting plan, read with the owner's sign-in: `free` on
   * Hobby, else `paid`. Throws when it cannot be read; the caller
   * counts that as free, so the file budget holds (answer 8).
   */
  plan(): Promise<'free' | 'paid'>;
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

/** Every host adapter, by the name studio.json gives it in `providers.host`. */
const HOSTS: Record<string, (dir: string, config: StudioConfig) => Host> = {
  vercel: (dir, { vercel }) => vercelHost({ dir, team: vercel.team, project: vercel.project }),
};

/** The host adapter a studio names, or a refusal that names the ones there are. */
export function hostFor(dir: string, config: StudioConfig, hosts = HOSTS): Host {
  const name: unknown = config.providers?.host;
  const make = typeof name === 'string' && Object.hasOwn(hosts, name) ? hosts[name] : undefined;
  if (!make)
    throw new CliError(
      `Studio ${config.slug} names ${JSON.stringify(name)} as its host, which Design Hub has no adapter for; nothing was changed.`,
      {
        hosts: Object.keys(hosts),
        fix: `Set providers.host in ${dir}/studio.json to one of: ${Object.keys(hosts).join(', ')}.`,
      },
    );
  return make(dir, config);
}
