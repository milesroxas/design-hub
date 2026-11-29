/// <reference types="node" />
// A project's build into its studio's file store (studios.md, section 3,
// "How a build reaches the studio"). Every file of the built folder goes up
// under a new build id, `c/<client>/<project>/<build>/…`, and only once every
// file is up does the project's record point at it, so a share is atomic and
// a half-finished upload is never served. A share that fails part way removes
// what it uploaded and leaves the pointer where it was.
//
// Two rules keep one share from damaging another. The pointer moves to a
// build only once the store is read back holding every one of its files.
// And pruning removes only builds that are out of the running: each share
// starts its build in the studio's store first (startBuild), which numbers
// it, and setBuild refuses a build started before the live one. So once a
// build is live, every build started before it is out of the running, and
// the next prune removes all of them but the two that were live last; a
// build started after it may still go live, and stays. The order is the
// store's, never a machine's clock.
//
// What that does not cover: setBuild reads the pointer and then writes it,
// with no lock. Two shares of one project whose pointer steps run within the
// same few store calls can both pass its check, and the older build's write
// may land last. The project then shows the older build; and if the newer
// share pruned before the older one marked its build live, the older
// build's files are gone and the project answers 404. Either way the next
// share puts it right. Shares whose pointer steps do not overlap never do
// this, however long their uploads overlap.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildPrefix,
  type Files,
  filePath,
  isBuildId,
  projectPrefix,
  removeAll,
  typeOf,
} from '../../core/files.ts';
import { isSegment } from '../../core/prototype.ts';
import type { Person } from '../../core/review/model.ts';
import type { Build, Review } from '../../core/review/service.ts';
import { CliError } from './cli.ts';

/** How many builds of a project the store keeps: the live one and the two that were live before it. */
export const KEEP_BUILDS = 3;

/**
 * A new build id: 16 random bytes in hex. Never a counter: 128 random bits
 * mean an id never comes back for the life of the store, even for a project
 * deleted and made again, so a path never comes back with other bytes.
 * Inside the build-id rule (`[a-z0-9]{16,64}`, core/files.ts).
 */
export const newBuildId = (): string => randomBytes(16).toString('hex');

/**
 * Every file under `dir` as a `/`-joined path, sorted. Dotfiles and anything
 * in a dot folder are skipped: a build never serves one, and an editor's or
 * a tool's leftovers (`.DS_Store`, `.vite/`) are not the project's.
 */
function filesUnder(dir: string, at = ''): string[] {
  return readdirSync(join(dir, at), { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.'))
    .flatMap((entry) => {
      const path = at ? `${at}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return filesUnder(dir, path);
      return entry.isFile() ? [path] : [];
    })
    .sort();
}

type Scope = { client: string; project: string };
type Deps = { review: Review; files: Files; actor: Person };

/**
 * Removes everything under a build that never went live: whatever reached
 * the store, a put that failed after it landed included. The id is new, so
 * nothing else is under it. False when the store did not answer.
 */
async function dropBuild(files: Files, scope: Scope, build: string): Promise<boolean> {
  try {
    await removeAll(files, await files.list(buildPrefix(scope, build)));
    return true;
  } catch {
    return false;
  }
}

type Pointed = { pointer: 'moved' | 'stayed' | 'unknown'; cause?: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Points the project at the build, once the store is read back holding
 * every one of its files. A write that failed may still have landed, so the
 * record is read back: 'moved' when it names the build, 'stayed' when it
 * names another, 'unknown' when it cannot be read.
 */
async function point(
  { review, files, actor }: Deps,
  scope: Scope,
  build: string,
  paths: string[],
): Promise<Pointed> {
  try {
    const held = new Set(await files.list(buildPrefix(scope, build)));
    const missing = paths.filter((p) => !held.has(filePath(scope, build, p.split('/'))));
    if (missing.length)
      return { pointer: 'stayed', cause: `the store does not hold ${missing.length} of its files` };
  } catch (error) {
    return { pointer: 'stayed', cause: `the store could not list its files: ${messageOf(error)}` };
  }
  try {
    await review.setBuild(scope, actor, build);
    return { pointer: 'moved' };
  } catch (error) {
    const now = await review.projectOf(scope).catch(() => undefined);
    const cause = messageOf(error);
    if (now === undefined) return { pointer: 'unknown', cause };
    return { pointer: now?.build === build ? 'moved' : 'stayed', cause };
  }
}

/**
 * Starts a build in the studio's store, uploads every file of `dist` under
 * it, then points the project at it. A failed upload or pointer write
 * removes the build and leaves the pointer as it was; only a pointer write
 * whose result cannot be read back leaves the files, since they may be
 * live. Returns the build id and how many files went up.
 */
export async function publishBuild(
  deps: Deps,
  scope: Scope,
  dist: string,
): Promise<{ build: string; files: number }> {
  const paths = filesUnder(dist);
  if (!paths.length) throw new CliError('The build has no files; nothing was uploaded.', { stage: 'build' });
  const bad = paths.filter((p) => !p.split('/').every(isSegment));
  if (bad.length)
    throw new CliError('The build names files a studio cannot serve; nothing was uploaded.', {
      stage: 'build',
      files: bad.slice(0, 20),
      fix: 'Rename them: a file name holds no control character, %, ?, # or backslash.',
    });
  const build = newBuildId();
  try {
    await deps.review.startBuild(scope, deps.actor, build);
  } catch (error) {
    throw new CliError(`The studio did not start the build; nothing was uploaded: ${messageOf(error)}`, {
      stage: 'upload',
      fix: 'Nothing changed for anyone who opens the project. Run share again.',
    });
  }
  let failure: unknown;
  try {
    for (const p of paths)
      await deps.files.put(
        filePath(scope, build, p.split('/')),
        new Uint8Array(readFileSync(join(dist, p))),
        typeOf(p),
      );
  } catch (error) {
    failure = error;
  }
  const { pointer, cause } =
    failure === undefined ? await point(deps, scope, build, paths) : ({ pointer: 'stayed' } as Pointed);
  if (pointer === 'moved') return { build, files: paths.length };
  const removed = pointer === 'stayed' && (await dropBuild(deps.files, scope, build));
  throw new CliError(
    failure === undefined
      ? `The build went up, but the project could not be pointed at it: ${cause}`
      : `The upload failed: ${messageOf(failure)}`,
    {
      stage: 'upload',
      build,
      pointer: pointer === 'unknown' ? 'unknown' : 'unchanged',
      files: removed ? 'removed' : 'left',
      fix:
        pointer === 'unknown'
          ? 'The store did not answer, so the files are left in case the project points at them. Run share again: it keeps the live build and removes old ones.'
          : removed
            ? 'Nothing changed for anyone who opens the project. Run share again.'
            : 'Nothing changed for anyone who opens the project, but some files of this build are left in the store; the next share removes them. Run share again.',
    },
  );
}

/**
 * The builds pruning keeps: the live one, the two that were live before it,
 * and every build started after it, which may still go live. Every other
 * build was started before the live one, so setBuild refuses it, short of
 * the overlap the head of this file names. With no live build known, every
 * started build is kept.
 */
function kept(live: string | null, builds: Build[]): Set<string> {
  const at = builds.find((b) => b.build === live);
  if (!live || !at) return new Set([...(live ? [live] : []), ...builds.map((b) => b.build)]);
  const before = builds.filter((b) => b.n < at.n && b.live).slice(-(KEEP_BUILDS - 1));
  return new Set([
    live,
    ...before.map((b) => b.build),
    ...builds.filter((b) => b.n > at.n).map((b) => b.build),
  ]);
}

/**
 * Deletes every build of the project that is out of the running but the two
 * that were live last: partial builds of failed shares and shares overtaken
 * by a newer one included, and files no started build names. Returns the
 * builds whose files it removed.
 */
export async function pruneBuilds({ review, files, actor }: Deps, scope: Scope): Promise<string[]> {
  const prefix = projectPrefix(scope);
  // Listed before the builds are read: a build is started before its first file goes up, so every
  // build listed here is among those read next, and one that is not named there never went up.
  const byBuild = new Map<string, string[]>();
  for (const path of await files.list(prefix)) {
    const build = path.slice(prefix.length).split('/')[0];
    if (!isBuildId(build)) continue;
    const paths = byBuild.get(build) ?? [];
    paths.push(path);
    byBuild.set(build, paths);
  }
  const { live, builds } = await review.buildsOf(scope, actor);
  const keep = kept(live, builds);
  const drop = [...byBuild.keys()].filter((b) => !keep.has(b)).sort();
  await removeAll(
    files,
    drop.flatMap((b) => byBuild.get(b) ?? []),
  );
  await review.forgetBuilds(
    scope,
    actor,
    builds.map((b) => b.build).filter((b) => !keep.has(b)),
  );
  return drop;
}
