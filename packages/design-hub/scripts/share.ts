#!/usr/bin/env node
/// <reference types="node" />
// One command from a passing project to the address to send: the studio
// checked against the project's link, the pre-flight, a build at the
// project's base (`/<project>/`), and the upload into the studio's file store
// (scripts/lib/builds.ts), which points the project at the new build only
// once every file is up. The address is the client's own host and the
// project's path: a project has no deployment of its own.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isOpen } from '../core/catalog.ts';
import { DOCS, ROOT } from '../server/paths.ts';
import { buildHub } from '../vite/plugin.ts';
import { KEEP_BUILDS, pruneBuilds, publishBuild } from './lib/builds.ts';
import { prototypes } from './lib/catalog.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import {
  addressOf,
  LINK_FILE,
  openLinked,
  type ProjectDeps,
  readLink,
  realProjectDeps,
} from './lib/linked.ts';
import { cliActor } from './lib/review.ts';
import { openFiles } from './lib/studio-deps.ts';
import * as preflight from './preflight.ts';

export const spec = {
  name: 'share',
  summary: `Pre-flight, build the project for its studio, upload the build to the studio and point the project at it, keeping the last ${KEEP_BUILDS} builds. Returns the address to send. Needs ${LINK_FILE} (design-hub project link).`,
  flags: {
    skip: {
      type: 'list',
      description:
        'A pre-flight step to skip, only with the user’s word (design-hub preflight --help lists them).',
    },
  },
  output:
    '{ ok, studio, client, project, build, files, address, open: [{ title, url, guide? }], removed, next } or { ok: false, stage, ... }',
} as const satisfies CommandSpec;

/** A prototype a reviewer is sent to open, by its path below the project. */
type Open = { title: string; path: string; guide?: string };

export type ShareDeps = ProjectDeps & {
  /** Builds the project with this base into `outDir`. */
  build(base: string, outDir: string): Promise<void>;
  preflight(skip: string[]): Promise<{ ok: boolean; steps: { ok: boolean }[] }>;
  /** What a reviewer is sent to open. */
  opens(): Open[];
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

/** The studio's other builds of the project, down to the last few; a failure leaves them for the next share. */
async function prune(...[deps, scope]: Parameters<typeof pruneBuilds>) {
  try {
    return { removed: await pruneBuilds(deps, scope) };
  } catch (error) {
    return {
      removed: [],
      old: {
        error: `Older builds were not removed: ${error instanceof Error ? error.message : String(error)}`,
        fix: 'Nothing is wrong with this share. The next share removes them.',
      },
    };
  }
}

export async function run({ flags }: Args<typeof spec>, deps: ShareDeps) {
  const link = readLink(deps.root);
  if (!link)
    throw new CliError('This project is not linked to a studio, so a share has nowhere to go.', {
      code: 'not_linked',
      fix: 'design-hub project link --studio <slug> --client <slug> --project <slug>, then share again.',
    });
  // Still the keys in the studio folder, as the local actor: share moves to the Mac door in slice 3, part 2.
  // The studio must agree with the link before anything is built, and its file store must be its own (its mark).
  const { review, scope, client, studio } = await openLinked(deps, link);
  const files = await openFiles(deps, studio);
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
    const store = { review, files, actor: cliActor() };
    const published = await publishBuild(store, scope, out);
    const address = addressOf(client, link.project);
    return {
      studio: studio.config.slug,
      client: client.slug,
      project: link.project,
      ...published,
      address,
      open: deps.opens().map(({ title, path, guide }) => ({
        title,
        url: `${address}${path}`,
        ...(guide ? { guide: `${address}${guide}` } : {}),
      })),
      ...(await prune(store, scope)),
      next: `Send ${address} with each person’s own sign-in link: pnpm people add --name "<name>" prints one on ${client.host}. Someone already signed in there sees the project at once. A link signs in one device, then stops working.`,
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
});

export const main = (args: Args<typeof spec>) => run(args, realShareDeps());
