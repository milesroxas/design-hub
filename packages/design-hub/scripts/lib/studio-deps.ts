/// <reference types="node" />
// What the studio and client commands run against, built from a studio's
// folder: its host (Vercel, in its own team), its DNS adapter, its review
// store and its file store, each from the folder's own `.env`, how a host is
// seen to be served by its DNS, and pnpm in the folder. Tests hand the
// commands fakes of the same shape instead. A command reaches the review
// store only through openReview, which first checks that the database is
// this studio's (server/mark.ts).
import { spawnSync } from 'node:child_process';
import type { Files } from '../../core/files.ts';
import type { Client } from '../../core/review/model.ts';
import { createReview, type Review, ReviewError } from '../../core/review/service.ts';
import type { KV } from '../../core/review/store.ts';
import { blobFiles } from '../../server/blob.ts';
import { readEnv } from '../../server/env.ts';
import { localStudio } from '../../server/local.ts';
import { mustBeOwnDatabase } from '../../server/mark.ts';
import { storeConfig, upstashKV } from '../../server/upstash.ts';
import { CliError } from './cli.ts';
import { cloudflareDns, type Dns, manualDns, wildcardDns } from './dns.ts';
import { type Host, vercelHost } from './host.ts';
import { authoritativeNames, type Names } from './names.ts';
import { BLOB_NAME, CLOUDFLARE_NAME, homeDir, type Studio, type StudioConfig } from './studios.ts';
import type { Run } from './vercel.ts';

export type StudioDeps = {
  /** This machine's design-hub folder, which holds the studio list. */
  home: string;
  /** Where the command runs, so a studio folder names its own studio. */
  cwd: string;
  host(dir: string, config: StudioConfig): Host;
  dns(studio: Studio, host: Host): Dns;
  /** Whether a host is served by its DNS yet, asked of its zone's own nameservers before any system lookup of it. */
  names: Names;
  /** The studio's review store, as its `.env` names it, unchecked: a command opens it with openReview. */
  store(studio: Studio): KV;
  /** The review service's clock; tests move it. */
  now?: () => Date;
  files(studio: Studio): Files;
  /** pnpm with these arguments in the studio folder, its output captured; null when pnpm is missing. */
  pnpm(dir: string, args: string[]): Run | null;
};

const pull = (dir: string) => ({
  fix: `design-hub studio link --dir ${dir} reads it back from the studio's Production env.`,
});

export function realDeps(): StudioDeps {
  return {
    home: homeDir(),
    cwd: process.cwd(),
    host: (dir, { vercel }) => vercelHost({ dir, team: vercel.team, project: vercel.project }),
    dns({ dir, config }, host) {
      const target = (h: string) => host.recordFor(h);
      if (config.dns.provider === 'vercel') return wildcardDns();
      if (config.dns.provider === 'manual') return manualDns(target);
      const token = readEnv(dir)[CLOUDFLARE_NAME];
      if (!token)
        throw new CliError(`No ${CLOUDFLARE_NAME} in the studio's .env.`, {
          fix: `design-hub studio link --dir ${dir} --cloudflare-token-file <file> puts it there.`,
        });
      return cloudflareDns({ token, apex: config.apex, zone: config.dns.zone, studio: config.slug, target });
    },
    names: authoritativeNames(),
    store({ dir }) {
      const store = storeConfig(readEnv(dir));
      if (!store) throw new CliError("No review store in the studio's .env.", pull(dir));
      return upstashKV(store);
    },
    files({ dir }) {
      const token = readEnv(dir)[BLOB_NAME];
      if (!token) throw new CliError(`No ${BLOB_NAME} in the studio's .env.`, pull(dir));
      return blobFiles(token);
    },
    pnpm(dir, args) {
      // Captured, never passed through: the command's stdout is its one JSON object.
      const out = spawnSync('pnpm', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      if (out.error) return null;
      return { status: out.status ?? 1, stdout: out.stdout ?? '', stderr: out.stderr ?? '' };
    },
  };
}

/**
 * The studio's review service, once its database is shown to be this
 * studio's: the one way a command reads or changes a studio's clients,
 * people and links, so none can act on another studio's.
 */
export async function openReview(deps: StudioDeps, studio: Studio): Promise<Review> {
  const kv = deps.store(studio);
  await mustBeOwnDatabase(kv, studio);
  return createReview(kv, deps.now ? { now: deps.now } : {});
}

/** The client's record, or null when the studio has none; a store that does not answer is an error, never "none". */
export const recordOf = (review: Review, slug: string): Promise<Client | null> =>
  review.clientRecord({ client: slug }, localStudio('cli', 'CLI')).catch((error: unknown) => {
    if (error instanceof ReviewError && error.code === 'not_found') return null;
    throw error;
  });
