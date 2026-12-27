#!/usr/bin/env node
/// <reference types="node" />
// One command from a passing project to the address to send: the pre-flight,
// a build at the project's base (`/<project>/`), and the share through the
// studio's Mac door as the person this Mac joined as (scripts/lib/builds.ts):
// the site starts it, the Mac uploads each file with its permit, and the
// site points the project at the new build only once its file store holds
// every file, recording who shared it and from which commit. Before anything
// is built, a project whose repo the studio records is checked with git
// (M18, scripts/lib/git.ts): a clone at the project's root, origin that repo,
// HEAD the pushed tip of its default branch, nothing uncommitted, and the
// live share's commit in this copy's history (M10), or `--replace` naming
// it. A presentation with a link of its own (design-hub audience) is built
// again by itself for that link, in the same share. A project with no repo shares with no git rule. No store is opened and
// no studio folder or .env is read here. The address is the client's own
// host and the project's path: a project has no deployment of its own.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isOpen } from '../core/catalog.ts';
import { DECK_DIR, deckPath } from '../core/prototype.ts';
import { KEEP_BUILDS } from '../core/review/shares.ts';
import { blobUpload, type Upload } from '../server/blob.ts';
import { DOCS, ROOT } from '../server/paths.ts';
import { buildDeckLink } from '../vite/deck-link.ts';
import { buildHub } from '../vite/plugin.ts';
import { type DeckLink, type Ready, readyToShare, sendBuild } from './lib/builds.ts';
import { prototypes } from './lib/catalog.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { checkCopy, commitOf, isCommit } from './lib/git.ts';
import { LINK_FILE, type ProjectDeps, readLink, realProjectDeps } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';
import * as preflight from './preflight.ts';

export const spec = {
  name: 'share',
  summary: `Pre-flight, build the project for its studio, and share it through the studio as the person this Mac joined as: upload the build and point the project at it, keeping the last ${KEEP_BUILDS} builds. Returns the address to send. Needs ${LINK_FILE} (design-hub project link) and a Mac that joined the studio (design-hub join). A project whose repo the studio records shares only from a clone of it whose HEAD is the pushed tip of its default branch, with nothing uncommitted, and with the live share's commit in its history.`,
  flags: {
    skip: {
      type: 'list',
      description:
        'A pre-flight step to skip, only with the user’s word (design-hub preflight --help lists them).',
    },
    replace: {
      type: 'string',
      description:
        'The live share’s commit, in full, to replace work this copy does not have (a newer_work stop names it). Only after the user says yes to losing that person’s work. Refused when the project has no repo, when that commit is already in this copy, or when it names any other commit.',
    },
  },
  output:
    '{ ok, studio, client, project, build, files, shared: { by, commit, at } (who shared, this copy’s git commit or null, when), address, open: [{ title, url, guide? }], links?: [{ prototype, url }] (presentations with a link of their own: design-hub audience), removed, old?, next } or { ok: false, error, fix, stage? (preflight, build, upload), code? }. Codes: not_joined, mac_refused, client_unknown, project_unknown, shared_meanwhile (another person’s share went live first, named), file_budget, share_too_big, upload_too_slow, no_file_store, studio_outdated, studio_down. With a repo recorded (fix says what to offer the user): no_git, not_a_clone, wrong_origin, fetch_failed, nothing_pushed, newer_work (shared: { by, commit, at }: get it first), not_default_branch, behind, not_pushed, diverged, uncommitted (files), replace_mismatch, replace_not_needed.',
} as const satisfies CommandSpec;

/** A prototype a reviewer is sent to open, by its path below the project. */
type Open = { title: string; path: string; guide?: string };

export type ShareDeps = ProjectDeps & {
  /** Builds the project with this base into `outDir`. */
  build(base: string, outDir: string): Promise<void>;
  /** Builds one presentation for its own link into `outDir`: false when the project no longer has it. */
  buildDeck(link: DeckLink, outDir: string): Promise<boolean>;
  preflight(skip: string[]): Promise<{ ok: boolean; steps: { ok: boolean }[] }>;
  /** What a reviewer is sent to open. */
  opens(): Open[];
  /** Uploads one file with its permit, straight to the studio's file store. */
  upload: Upload;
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

/** What a share that left older builds says: nothing is wrong, the next share removes them. */
const OLD_LEFT = {
  error: 'Older builds were not removed.',
  fix: 'Nothing is wrong with this share. The next share removes them.',
};

/**
 * The commit this share records, checked first when the project has a repo
 * (M18, M10, `--replace`); with none, HEAD when the project's root is its
 * own git work tree, else null, and `--replace` is refused as not needed.
 */
function copyCommit(root: string, ready: Ready, replace: string | undefined): string | null {
  if (replace !== undefined && !isCommit(replace))
    throw new CliError('--replace takes the live share’s commit, in full.', {
      code: 'replace_mismatch',
      fix: 'Run share again without --replace. If it stops with newer work, its stop names the commit.',
    });
  if (ready.repo) return checkCopy(root, { repo: ready.repo, by: ready.repoBy }, ready.shared, replace);
  if (replace)
    throw new CliError(
      'There is nothing to replace. This project has no repo, so share never checks for newer work.',
      {
        code: 'replace_not_needed',
        fix: 'Run share again without --replace.',
      },
    );
  return commitOf(root);
}

/** Each presentation with a link of its own, built beside the hub in the share's folder: the ones the project still has. */
async function buildLinks(decks: DeckLink[], out: string, deps: ShareDeps): Promise<DeckLink[]> {
  const built: DeckLink[] = [];
  for (const deck of decks)
    if (await deps.buildDeck(deck, join(out, DECK_DIR, deck.prototype))) built.push(deck);
  return built;
}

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
  const ready = await readyToShare(call);
  const commit = copyCommit(deps.root, ready, flags.replace);
  const checked = await deps.preflight(flags.skip);
  if (!checked.ok)
    return {
      ok: false,
      stage: 'preflight',
      error: 'The pre-flight failed; nothing was uploaded.',
      steps: checked.steps.filter((s) => !s.ok),
      fix: 'Fix each step (miles-deploy says how), then run this again.',
    };
  let links: DeckLink[] = [];
  const out = mkdtempSync(join(tmpdir(), 'design-hub-share-'));
  try {
    try {
      await deps.build(`/${link.project}/`, out);
      links = await buildLinks(ready.decks, out, deps);
    } catch (error) {
      throw new CliError('The build failed; nothing was uploaded.', {
        stage: 'build',
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const sent = await sendBuild(call, deps.upload, out, {
      commit,
      seen: ready.build,
      replace: flags.replace ?? null,
      now: () => (deps.now?.() ?? new Date()).getTime(),
    });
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
      ...(links.length
        ? {
            links: links.map((l) => ({
              prototype: l.prototype,
              url: `https://${sent.host}${deckPath(l.token)}`,
            })),
          }
        : {}),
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
  buildDeck: ({ prototype, token }, outDir) => buildDeckLink({ root: ROOT, slug: prototype, token, outDir }),
  preflight: (skip) => preflight.main({ flags: { skip, 'allow-contact': [] }, positionals: [] }),
  opens,
  upload: blobUpload,
});

export const main = (args: Args<typeof spec>) => run(args, realShareDeps());
