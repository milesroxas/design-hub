/// <reference types="node" />
// A project's build sent to its studio through the Mac door (M17, section 3
// "Sharing"). Before anything is built the Mac asks `builds.ready`, whose
// answer its git check needs (scripts/lib/git.ts). Once built, the Mac lists
// the built folder and asks the site to start a
// share (`builds.start`): the site checks the list and the studio's file
// budget, starts a build and answers one upload permit per file. The Mac
// uploads each file straight to the studio's file store with its permit, a
// few at a time, then asks the site to finish (`builds.finish`): the site
// checks the store holds every file as listed, claims the swap from the
// build that was live when the share started, moves the pointer, records
// who shared it and prunes old builds. No store is opened here and no
// studio key is read: a permit writes one path of this build, once.
//
// A share that stops part way changes nothing anyone sees. Files uploaded
// by a share that never finished are removed by the next share that goes
// live; a share another went live ahead of stops, and the site removes its
// files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isBuildId, type Permit } from '../../core/files.ts';
import { isDeckToken, isPrototypeSlug, isSegment } from '../../core/prototype.ts';
import { type Repo, repoOf } from '../../core/review/model.ts';
import type { Upload } from '../../server/blob.ts';
import { CliError } from './cli.ts';
import { isCommit } from './git.ts';
import { siteTooOld } from './mac.ts';
import type { DoorCall } from './review.ts';

/** How many files go up at once. */
const AT_ONCE = 8;

/**
 * Every file under `dir` as a `/`-joined path, sorted. Dotfiles and anything
 * in a dot folder are skipped: a build never serves one, and an editor's or
 * a tool's leftovers (`.DS_Store`, `.vite/`) are not the project's. A link
 * is never followed.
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

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs `fn` over `items`, at most `at` at once; the first failure stops any not yet begun. */
async function atMost<T>(items: T[], at: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(at, items.length) }, worker));
}

/** What the door answers before anything is built: the live build, who shared it and from which commit, and the project's repo and who recorded it. */
export type Ready = {
  build: string | null;
  shared: { by: { name: string }; commit: string | null; at: string } | null;
  /** The repo the studio records, or null for none. */
  repo: Repo | null;
  /** Who recorded the repo, or null when the record does not say. */
  repoBy: string | null;
  /** The presentations with a link of their own; none from a studio older than them. */
  decks: DeckLink[];
};

export type DeckLink = { prototype: string; token: string };

const isDeckLink = (v: unknown): v is DeckLink =>
  isPrototypeSlug((v as DeckLink | null)?.prototype) && isDeckToken((v as DeckLink).token);

const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** Who shared the live build as the door answered it, or undefined for an answer of the wrong shape. */
function sharedOf(v: unknown): Ready['shared'] | undefined {
  if (v === null || v === undefined) return null;
  const s = v as { by?: { name?: unknown }; commit?: unknown; at?: unknown };
  if (!isName(s.by?.name) || !(s.commit === null || isCommit(s.commit)) || typeof s.at !== 'string')
    return undefined;
  return { by: { name: s.by.name }, commit: s.commit, at: s.at };
}

/**
 * Asks the door once, before anything is built (`builds.ready`), whether
 * this Mac can share there: the token holds, the client and project are the
 * studio's, the person may share in them, and the site has its file store.
 * The answer is what the Mac's git check needs (M18, M10): the live build,
 * who shared it from which commit, the project's repo and who recorded it.
 * Each is checked before use, since a commit and a repo become git's
 * arguments: an answer of the wrong shape is a studio that needs updating.
 * Any refusal stops the share as the door said it.
 */
export async function readyToShare(call: DoorCall): Promise<Ready> {
  const ready = await call('builds.ready');
  const shared = sharedOf(ready.shared);
  const build = ready.build ?? null;
  const repo = ready.repo == null ? null : repoOf(ready.repo);
  const repoBy = ready.repoBy ?? null;
  if (
    shared === undefined ||
    !(build === null || isBuildId(build)) ||
    (ready.repo != null && !repo) ||
    !(repoBy === null || isName(repoBy))
  )
    throw siteTooOld(null);
  const decks = Array.isArray(ready.decks) ? ready.decks.filter(isDeckLink) : [];
  return { build, shared, repo, repoBy, decks };
}

/** Whether an upload failed because its file is already in the store: an upload the SDK sent again after it landed. */
const landedBefore = (error: unknown) => /already exists/i.test(messageOf(error));

/** Uploads one file; a file already at its permit's path counts as uploaded, since a permit names this share's own new build and finish checks every size. */
async function uploadOnce(upload: Upload, permit: Permit, body: Uint8Array<ArrayBuffer>): Promise<void> {
  try {
    await upload(permit, body);
  } catch (error) {
    if (!landedBefore(error)) throw error;
  }
}

/** The stop for an upload that failed: why, when the permits ended, and what helps. */
function uploadStop(error: unknown, build: string, until: number, now: number): CliError {
  const after = { stage: 'upload', build, pointer: 'unchanged' };
  if (now >= until)
    return new CliError(
      'The upload took over an hour, so its upload permits ended before every file went up.',
      {
        ...after,
        code: 'upload_too_slow',
        fix: 'Nothing changed for anyone who opens the project. Running share again on the same connection stops the same way, and on a free studio each try counts against its file budget. Share from a faster connection, or make the build smaller by moving large media out of the project or compressing it. Then share again.',
      },
    );
  return new CliError(`The upload failed: ${messageOf(error)}`, {
    ...after,
    fix: 'Nothing changed for anyone who opens the project. Run share again. The next share removes what this one uploaded.',
  });
}

/** The permits the site answered, one for each listed file, or a stop before any upload. */
function permitsFor(paths: string[], answered: unknown): Map<string, Permit> {
  const byFile = new Map<string, Permit>();
  for (const p of Array.isArray(answered) ? (answered as Permit[]) : []) byFile.set(p.file, p);
  if (paths.some((path) => !byFile.has(path)))
    throw new CliError('The studio sent no permit for some files, so nothing was uploaded.', {
      stage: 'upload',
      fix: 'Nothing changed for anyone who opens the project. Run share again.',
    });
  return byFile;
}

/** Who shared, from which commit and when, as the site recorded it. */
export type Shared = { by: { id: string; name: string; team: string }; commit: string | null; at: string };

export type Sent = {
  build: string;
  files: number;
  /** The client's own host, from the studio's record. */
  host: string;
  shared: Shared;
  removed: string[];
  old?: 'left';
};

/**
 * What a share sends beside its files: this copy's commit (HEAD, or null
 * when the project is not its own git repo), the build the Mac found live
 * before it checked its copy (`seen`, which the site holds the start to),
 * and the live commit `share --replace` names, or null.
 */
export type SendAs = {
  commit: string | null;
  seen: string | null;
  replace: string | null;
  now?: () => number;
};

/** Sends the built folder `dist` as a share through the door: start, upload with each file's permit, finish. */
export async function sendBuild(
  call: DoorCall,
  upload: Upload,
  dist: string,
  { commit, seen, replace, now = Date.now }: SendAs,
): Promise<Sent> {
  const paths = filesUnder(dist);
  if (!paths.length) throw new CliError('The build has no files; nothing was uploaded.', { stage: 'build' });
  const bad = paths.filter((p) => !p.split('/').every(isSegment));
  if (bad.length)
    throw new CliError('The build names files a studio cannot serve; nothing was uploaded.', {
      stage: 'build',
      files: bad.slice(0, 20),
      fix: 'Rename them: a file name holds no control character, %, ?, # or backslash.',
    });
  const files = paths.map((path) => ({ path, size: statSync(join(dist, path)).size }));
  const started = await call('builds.start', { files, expected: seen });
  const build = String(started.build);
  const permits = permitsFor(paths, started.permits);
  const until = Date.parse(String(started.until));
  try {
    await atMost(paths, AT_ONCE, (path) =>
      uploadOnce(upload, permits.get(path) as Permit, new Uint8Array(readFileSync(join(dist, path)))),
    );
  } catch (error) {
    throw uploadStop(error, build, until, now());
  }
  const finished = await call('builds.finish', {
    build,
    expected: started.expected ?? null,
    commit,
    files,
    ...(replace ? { replace } : {}),
  });
  return {
    build,
    files: paths.length,
    host: String(started.host),
    shared: finished.shared as Shared,
    removed: (finished.removed as string[] | undefined) ?? [],
    ...(finished.old === 'left' ? { old: 'left' as const } : {}),
  };
}
