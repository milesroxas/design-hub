#!/usr/bin/env node
/// <reference types="node" />
// One command from a passing project to the address to send: the pre-flight,
// a build at the project's base (`/<project>/`), and the share through the
// studio's Mac door as the person this Mac joined as (scripts/lib/builds.ts):
// the site starts it, the Mac uploads each file with its permit, and the
// site points the project at the new build only once its file store holds
// every file, recording who shared it and from which commit. No store is
// opened and no studio folder or .env is read here. The address is the
// client's own host and the project's path: a project has no deployment of
// its own.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isOpen } from '../core/catalog.ts';
import { KEEP_BUILDS } from '../core/review/shares.ts';
import { blobUpload, type Upload } from '../server/blob.ts';
import { DOCS, ROOT } from '../server/paths.ts';
import { buildHub } from '../vite/plugin.ts';
import { canShare, sendBuild } from './lib/builds.ts';
import { prototypes } from './lib/catalog.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { LINK_FILE, type ProjectDeps, readLink, realProjectDeps } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';
import * as preflight from './preflight.ts';

export const spec = {
  name: 'share',
  summary: `Pre-flight, build the project for its studio, and share it through the studio as the person this Mac joined as: upload the build and point the project at it, keeping the last ${KEEP_BUILDS} builds. Returns the address to send. Needs ${LINK_FILE} (design-hub project link) and a Mac that joined the studio (design-hub join).`,
  flags: {
    skip: {
      type: 'list',
      description:
        'A pre-flight step to skip, only with the user’s word (design-hub preflight --help lists them).',
    },
  },
  output:
    '{ ok, studio, client, project, build, files, shared: { by, commit, at } (who shared, this copy’s git commit or null, when), address, open: [{ title, url, guide? }], removed, old?, next } or { ok: false, error, fix, stage? (preflight, build, upload), code? }. Codes: not_joined, mac_refused, client_unknown, project_unknown, shared_meanwhile (another person’s share went live first, named), file_budget, share_too_big, upload_too_slow, no_file_store, studio_outdated, studio_down.',
} as const satisfies CommandSpec;

/** A prototype a reviewer is sent to open, by its path below the project. */
type Open = { title: string; path: string; guide?: string };

export type ShareDeps = ProjectDeps & {
  /** Builds the project with this base into `outDir`. */
  build(base: string, outDir: string): Promise<void>;
  preflight(skip: string[]): Promise<{ ok: boolean; steps: { ok: boolean }[] }>;
  /** What a reviewer is sent to open. */
  opens(): Open[];
  /** Uploads one file with its permit, straight to the studio's file store. */
  upload: Upload;
  /** This copy's commit (`git rev-parse HEAD`), or null when the project is not a git repo. */
  commit(): string | null;
};

/** Each open sprint (not archived, not a presented take) and its walkthrough, by its path below the project. */
function opens(): Open[] {
  return prototypes()
    .filter((p) => isOpen(p) && p.kind === 'sprint')
    .map((p) => ({
      title: p.title,
      path: `${p.slug}/`,
      ...(p.feature && existsSync(join(DOCS, 'sprints', p.feature, 'guide.md'))
        ? { guide: `guide/${p.feature}/` }
        : {}),
    }));
}

/** The commit HEAD names in `root`, or null outside a git repo (or one with no commit yet). */
export function headOf(root: string): string | null {
  const out = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const head = out.status === 0 ? out.stdout.trim() : '';
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ? head : null;
}

/** What a share that left older builds says: nothing is wrong, the next share removes them. */
const OLD_LEFT = {
  error: 'Older builds were not removed.',
  fix: 'Nothing is wrong with this share. The next share removes them.',
};

export async function run({ flags }: Args<typeof spec>, deps: ShareDeps) {
  const link = readLink(deps.root);
  if (!link)
    throw new CliError('This project is not linked to a studio, so a share has nowhere to go.', {
      code: 'not_linked',
      fix: 'design-hub project link --studio <slug> --client <slug> --project <slug>, then share again.',
    });
  // A Mac that has not joined the studio stops here, and one the studio will not take a share from
  // (removed, a client or project it lacks, a site down or too old) at its one call, before anything is built.
  const { call } = openDoor(deps, link.id, { client: link.client, project: link.project });
  await canShare(call);
  const checked = await deps.preflight(flags.skip);
  if (!checked.ok)
    return {
      ok: false,
      stage: 'preflight',
      error: 'The pre-flight failed; nothing was uploaded.',
      steps: checked.steps.filter((s) => !s.ok),
      fix: 'Fix each step (miles-deploy says how), then run this again.',
    };
  const out = mkdtempSync(join(tmpdir(), 'design-hub-share-'));
  try {
    try {
      await deps.build(`/${link.project}/`, out);
    } catch (error) {
      throw new CliError('The build failed; nothing was uploaded.', {
        stage: 'build',
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const sent = await sendBuild(call, deps.upload, out, deps.commit(), () =>
      (deps.now?.() ?? new Date()).getTime(),
    );
    const address = `https://${sent.host}/${link.project}/`;
    return {
      studio: link.studio,
      client: link.client,
      project: link.project,
      build: sent.build,
      files: sent.files,
      shared: { by: sent.shared.by.name, commit: sent.shared.commit, at: sent.shared.at },
      address,
      open: deps.opens().map(({ title, path, guide }) => ({
        title,
        url: `${address}${path}`,
        ...(guide ? { guide: `${address}${guide}` } : {}),
      })),
      removed: sent.removed,
      ...(sent.old ? { old: OLD_LEFT } : {}),
      next: `Send ${address} with each person’s own sign-in link: pnpm people add --name "<name>" prints one on ${sent.host}. Someone already signed in there sees the project at once. A link signs in one device, then stops working.`,
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const realShareDeps = (): ShareDeps => ({
  ...realProjectDeps(),
  build: (base, outDir) => buildHub({ root: ROOT, base, outDir }),
  preflight: (skip) => preflight.main({ flags: { skip, 'allow-contact': [] }, positionals: [] }),
  opens,
  upload: blobUpload,
  commit: () => headOf(ROOT),
});

export const main = (args: Args<typeof spec>) => run(args, realShareDeps());
