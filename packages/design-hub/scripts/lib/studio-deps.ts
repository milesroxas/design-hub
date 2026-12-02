/// <reference types="node" />
// What the studio and client commands run against, built from a studio's
// folder: its host (the adapter studio.json names, in its own team), its DNS
// adapter, its review store (Upstash or Postgres, as studio.json says) and
// its file store, each from the folder's own `.env`, how a host is seen to
// be served by its DNS, pnpm in the folder, and the network for Resend's
// API. Tests hand the commands
// fakes of the same shape instead. A command reaches the review store only
// through openReview, and writes or removes files only through openFiles,
// each of which first checks that the store is this studio's
// (server/mark.ts).
import { spawnSync } from 'node:child_process';
import type { Files } from '../../core/files.ts';
import type { Client } from '../../core/review/model.ts';
import { createReview, type Review, ReviewError } from '../../core/review/service.ts';
import type { KV } from '../../core/review/store.ts';
import { blobFiles } from '../../server/blob.ts';
import { readEnv } from '../../server/env.ts';
import { localStudio } from '../../server/local.ts';
import { chooseMailer, type Mailer } from '../../server/mailer.ts';
import { claimFiles, mustBeOwnDatabase } from '../../server/mark.ts';
import { chooseStore, type StoreChoice } from '../../server/stores/index.ts';
import { CliError } from './cli.ts';
import { cloudflareDns, type Dns, manualDns, wildcardDns } from './dns.ts';
import { type Host, hostFor } from './host.ts';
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
  /** Makes what the review store needs before its first write (Postgres: its table); for `studio create`. */
  prepareStore(studio: Studio): Promise<void>;
  /** The review service's clock; tests move it. */
  now?: () => Date;
  /** The studio's file store, unchecked: a command that writes or removes files opens it with openFiles. */
  files(studio: Studio): Files;
  /** pnpm with these arguments in the studio folder, its output captured; null when pnpm is missing. */
  pnpm(dir: string, args: string[]): Run | null;
  /** The studio's mailer, by the site's own rule (chooseMailer) on the studio's `.env`: null without its mail key and sender. */
  mailer(studio: Studio): Mailer | null;
  /** How `studio email` reaches Resend's API; tests hand a Resend from memory. */
  fetcher: typeof fetch;
  /** A pause between two looks at something that takes time (a domain's verification); tests skip it. */
  wait(ms: number): Promise<unknown>;
};

const pull = (dir: string) => ({
  fix: `design-hub studio link --dir ${dir} reads it back from the studio's Production env.`,
});

/**
 * The review store a studio's `.env` names, by the one rule the site uses
 * (chooseStore), and only when it is the kind studio.json says: a folder
 * whose `.env` names none, two, or the other kind is refused, never guessed.
 */
export function studioStore({ dir, config }: Studio): StoreChoice {
  const chosen = chooseStore(readEnv(dir));
  if (!chosen) throw new CliError("No review store in the studio's .env.", pull(dir));
  if ('error' in chosen)
    throw new CliError(`${chosen.error} Nothing was changed.`, {
      fix: `Keep only the ${config.providers.kv} database's names in ${dir}/.env, and on the site's Production env.`,
    });
  if (chosen.kind !== config.providers.kv)
    throw new CliError(
      `studio.json says studio ${config.slug}'s database is ${config.providers.kv}, and its .env names a ${chosen.kind} one; nothing was changed.`,
      { fix: `Put the ${config.providers.kv} database's names in ${dir}/.env in place of the others.` },
    );
  return chosen;
}

export function realDeps(): StudioDeps {
  return {
    home: homeDir(),
    cwd: process.cwd(),
    host: hostFor,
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
    store: (studio) => studioStore(studio).open(),
    prepareStore: (studio) => studioStore(studio).prepare(),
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
    mailer: ({ dir }) => chooseMailer(readEnv(dir)),
    fetcher: (input, init) => fetch(input, init),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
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

/**
 * The studio's file store, once its mark shows it is this studio's, or once
 * it is marked so when it had none (claimFiles): the way a command that
 * writes or removes files reaches the store.
 */
export async function openFiles(deps: StudioDeps, studio: Studio): Promise<Files> {
  const files = deps.files(studio);
  await claimFiles(files, studio);
  return files;
}

/** The client's record, or null when the studio has none; a store that does not answer is an error, never "none". */
export const recordOf = (review: Review, slug: string): Promise<Client | null> =>
  review.clientRecord({ client: slug }, localStudio('cli', 'CLI')).catch((error: unknown) => {
    if (error instanceof ReviewError && error.code === 'not_found') return null;
    throw error;
  });
