// A share through the Mac door (M17, section 3 "Sharing"), over the storage
// port, as part of the review service (createReview spreads these in). The
// site does every check here, as the token's person, in the client and
// project the request names, and the Mac only uploads.
//
// startShare checks the file list, counts it against a free studio's file
// budget, and starts a build: a new id, the next number in the project's
// order of builds, who started it and the build live then. The Mac uploads
// each file with a permit the site makes for that one path.
//
// finishShare makes it live by a claim. Of two shares that started from the
// same live build, the store lets exactly one write `after:<that build>`
// (HSETNX); the other stops and its files go. Only a build whose files were
// checked is ever claimed, and the claim is the decision: the pointer write
// follows it, and any later share call for the project finishes a claim
// whose pointer write did not land (settle), so the pointer never moves
// without a claim and never returns to a build it left.
//
// Pruning runs on the site after each share goes live: the live build, the
// two live before it, every build started after it (which may still go
// live), and the build a claim names whose pointer has not landed are kept;
// every other build's files go, a lost share's late uploads included.
import { hex, sha256 } from '../bytes.ts';
import { buildPrefix, type Files, filePath, isBuildId, projectPrefix, removeAll, typeOf } from '../files.ts';
import { isSegment } from '../prototype.ts';
import {
  type Author,
  authorOf,
  NOT_VALID,
  type Person,
  type Project,
  type RecordedRepo,
  type Scope,
  type Shared,
} from './model.ts';
import { type KV, keyOf } from './store.ts';

/** How many builds of a project the store keeps: the live one and the two that were live before it. */
export const KEEP_BUILDS = 3;

/**
 * What one share may hold, and a free studio's file budget (findings,
 * section 5): at most 1,800 files permitted over today and the 31 days
 * before it, UTC days, since Vercel's free Blob plan allows 2,000 uploads a
 * month and stops every read for 30 days past it.
 */
export const SHARE = {
  files: 2_000,
  fileBytes: 100 * 1024 * 1024,
  bytes: 1024 * 1024 * 1024,
  pathLength: 512,
  budget: 1_800,
  days: 32,
} as const;

/**
 * How long a share's upload permits last, and so how long its build may
 * still take files: an hour from its start, enough for a large build on a
 * slow uplink. A build not live and started longer ago than this is one
 * pruning may forget, since nothing can upload to it any more.
 */
const PERMIT_MS = 60 * 60_000;

/** Whether the studio's hosting plan is free (the file budget holds) or paid (none). */
export type Plan = 'free' | 'paid';

/**
 * A started build of a project: the order it was started in, and whether
 * the project ever pointed at it. A share through the Mac door adds who
 * started it and when, the build live then (`expected`), and once its files
 * are checked, its commit and when it was finished.
 */
export type BuildEntry = {
  n: number;
  live: boolean;
  by?: Author;
  started?: string;
  expected?: string | null;
  commit?: string | null;
  at?: string;
  /** The digest of the file list the share started with, which its finish must send again. */
  files?: string;
};
export type Build = BuildEntry & { build: string };

const isAuthor = (v: unknown): v is Author =>
  !!v &&
  typeof (v as Author).id === 'string' &&
  typeof (v as Author).name === 'string' &&
  typeof (v as Author).team === 'string';

/** The optional fields of a stored entry that are well formed, each kept alone. */
function extras(v: Record<string, unknown>): Omit<BuildEntry, 'n' | 'live'> {
  const out: Omit<BuildEntry, 'n' | 'live'> = {};
  if (isAuthor(v.by)) out.by = { id: v.by.id, name: v.by.name, team: v.by.team };
  if (typeof v.started === 'string') out.started = v.started;
  if (v.expected === null || isBuildId(v.expected)) out.expected = v.expected;
  if (v.commit === null || isCommit(v.commit)) out.commit = v.commit;
  if (typeof v.at === 'string') out.at = v.at;
  if (typeof v.files === 'string') out.files = v.files;
  return out;
}

export function readBuildEntry(json: string | null | undefined): BuildEntry | null {
  try {
    const v = json == null ? null : JSON.parse(json);
    return v && Number.isSafeInteger(v.n) && typeof v.live === 'boolean'
      ? { n: v.n, live: v.live, ...extras(v) }
      : null;
  } catch {
    return null;
  }
}

/** Every started build in a project's builds record, in the order they were started; claims and the counter left out. */
export function buildsIn(all: Record<string, string>): Build[] {
  return Object.entries(all)
    .map(([build, json]) => ({ build, entry: readBuildEntry(json) }))
    .filter((b): b is { build: string; entry: BuildEntry } => isBuildId(b.build) && b.entry !== null)
    .map(({ build, entry }) => ({ build, ...entry }))
    .sort((a, b) => a.n - b.n);
}

/** A git commit as `git rev-parse HEAD` prints it: 40 hex, or 64 in a SHA-256 repo. */
const isCommit = (v: unknown): v is string =>
  typeof v === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);

/** How far settle follows the chain of claims: each is a share that went live after the pointer was read. */
const CHAIN_STEPS = 16;

/** The claim field of a build, or of no build yet. */
const NONE = 'none';
const afterOf = (build: string | null) => `after:${build ?? NONE}`;

/** A file of a share as the Mac lists it: its path inside the build and its size. */
export type Listed = { path: string; size: number };
/** A file of a started share: its path, its size, and the type the site gives it from its path. */
export type Permitted = Listed & { type: string };

/** What the service gives this part of it: its store, its clock and randomness, and its own checks. */
export type ShareDeps = {
  kv: KV;
  now: () => Date;
  random: (bytes: number) => Uint8Array;
  /** Signed in, in scope, the scope's client live, and allowed to set up there: the actor, or a refusal. */
  allowSetup: (scope: Scope, actor: Person | null) => Promise<Person>;
  /** The actor, signed in and Studio who sees every client; throws otherwise. */
  studioActor: (actor: Person | null) => Person;
  /** The owner-only check (M13), naming what only the owner can do. */
  allowOwner: (actor: Person, task: string) => Promise<void>;
  projectAt: (scope: Scope) => Promise<Project | null>;
  saveProject: (p: Project) => Promise<void>;
  /** A refusal the adapters answer by its code, with a reason by name and a fix a command can act on. */
  refuse: (
    code: 'not_found' | 'invalid' | 'conflict',
    message: string,
    problems?: string[],
    said?: { reason: string; fix: string },
  ) => Error;
};

const NO_PROJECT = 'No such project.';
const NO_BUILD = 'No such build.';

const thousands = (n: number) => n.toLocaleString('en-US');

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** What is wrong with one listed file, or null: a path inside the build, listed once, and a size. */
function fileProblem(f: unknown, seen: Set<string>): string | null {
  if (!isRecord(f)) return 'an object with path and size';
  const { path, size } = f;
  if (typeof path !== 'string' || !path || path.length > SHARE.pathLength)
    return `path: a file's path inside the build, at most ${SHARE.pathLength} characters`;
  // isSegment refuses an empty part, `.` and `..`, so no path is absolute or climbs out of the build.
  if (!path.split('/').every(isSegment))
    return 'path: inside the build, with no `..`, no leading `/` and no empty part';
  if (seen.has(path)) return 'path: listed twice';
  if (!Number.isSafeInteger(size) || (size as number) < 0) return 'size: whole bytes';
  return null;
}

const MB = 1024 * 1024;

/** The refusal of a share over a cap: what the cap is, and what helps. */
function tooBig(refuse: ShareDeps['refuse'], message: string, problems: string[]): Error {
  return refuse('invalid', message, problems, {
    reason: 'share_too_big',
    fix: `A share holds at most ${thousands(SHARE.files)} files, ${SHARE.fileBytes / MB} MB a file and ${SHARE.bytes / MB / 1024} GB in all. Make the build smaller: move large media out of the project, or compress it. Then share again.`,
  });
}

/** The share's file list, checked whole: every problem named at once, or the files. */
function checkedFiles(input: unknown, refuse: ShareDeps['refuse']): Listed[] {
  if (!Array.isArray(input) || input.length === 0)
    throw refuse('invalid', NOT_VALID, ['files: a list of { path, size }, at least one']);
  if (input.length > SHARE.files)
    throw tooBig(
      refuse,
      `This share has ${thousands(input.length)} files, over the ${thousands(SHARE.files)} one share may hold.`,
      [`files: at most ${SHARE.files}`],
    );
  const seen = new Set<string>();
  const problems: string[] = [];
  input.forEach((f, i) => {
    const problem = fileProblem(f, seen);
    if (problem) problems.push(`files[${i}] ${problem}`);
    else seen.add(f.path);
  });
  if (problems.length) throw refuse('invalid', NOT_VALID, problems.slice(0, 20));
  const files = input.map((f: Listed) => ({ path: f.path, size: f.size }));
  const large = files.filter((f) => f.size > SHARE.fileBytes);
  if (large.length)
    throw tooBig(
      refuse,
      `${large.length === 1 ? 'A file' : `${large.length} files`} of this share ${large.length === 1 ? 'is' : 'are'} over ${SHARE.fileBytes / MB} MB.`,
      large.slice(0, 20).map((f) => `${f.path}: ${Math.ceil(f.size / MB)} MB`),
    );
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (total > SHARE.bytes)
    throw tooBig(
      refuse,
      `This share is ${thousands(Math.ceil(total / MB))} MB, over the ${SHARE.bytes / MB / 1024} GB one share may hold.`,
      [`bytes: at most ${SHARE.bytes}`],
    );
  return files;
}

/** A file list's digest, in the order it was sent: a finish must send the list its start did. */
const digestOf = async (files: Listed[]) =>
  hex(await sha256(JSON.stringify(files.map((f) => [f.path, f.size]))));

const DAY_MS = 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The budget's days, oldest first: today and the 31 before it, UTC. */
const budgetDays = (now: Date) =>
  Array.from({ length: SHARE.days }, (_, i) => dayOf(now.getTime() - (SHARE.days - 1 - i) * DAY_MS));

export function shareOps(deps: ShareDeps) {
  const { kv, refuse } = deps;
  const now = () => deps.now().toISOString();

  /**
   * Counts this share's files against a free studio's budget, or refuses it.
   * Counted first, then summed, and given back when the sum passes the
   * budget: of two shares counted at once, each sum holds the other's files,
   * so both cannot pass. Days that left the budget are dropped as it goes.
   */
  async function spend(files: number): Promise<void> {
    if (files > SHARE.budget)
      throw refuse(
        'invalid',
        `This share has ${thousands(files)} files. A studio on a free plan can share ${thousands(SHARE.budget)} files in ${SHARE.days} days, so it can never send this one.`,
        [`files: at most ${SHARE.budget}`],
        {
          reason: 'file_budget',
          fix: `Make the build smaller than ${thousands(SHARE.budget)} files, or move the studio’s Vercel team to a paid plan and have the owner run design-hub studio deploy.`,
        },
      );
    const usage = keyOf('studio', 'usage');
    const at = deps.now();
    const days = budgetDays(at);
    await kv.hincrby(usage, days.at(-1) as string, files);
    const counts = await kv.hgetall(usage);
    const count = (day: string) => Number(counts[day] ?? 0) || 0;
    const used = days.reduce((sum, day) => sum + count(day), 0);
    if (used > SHARE.budget) {
      await kv.hincrby(usage, days.at(-1) as string, -files);
      const oldest = days.find((day) => count(day) > 0) as string;
      const drops = dayOf(Date.parse(oldest) + SHARE.days * DAY_MS);
      throw refuse(
        'invalid',
        `This share needs ${thousands(files)} files, and the studio has shared ${thousands(used - files)} of the ${thousands(SHARE.budget)} a free plan allows in ${SHARE.days} days. On ${drops}, the files shared on ${oldest} stop counting.`,
        [`used: ${used - files}`, `budget: ${SHARE.budget}`, `frees: ${drops}`],
        {
          reason: 'file_budget',
          fix: `Tell the user. Share again on or after ${drops}, share a smaller build, or move the studio’s Vercel team to a paid plan and have the owner run design-hub studio deploy.`,
        },
      );
    }
    for (const day of Object.keys(counts)) if (DAY.test(day) && day < days[0]) await kv.hdel(usage, day);
  }

  /** Who shared a claimed build, from which commit and when, from its entry. */
  const sharedOf = (entry: BuildEntry & { by: Author }): Shared => ({
    by: entry.by,
    commit: entry.commit ?? null,
    at: entry.at ?? now(),
  });

  /**
   * Points the project at a claimed build: its entry marked live first,
   * then the pointer, with who shared it. Null, and nothing written, for a
   * build with no person on its entry: only a share through the door is
   * ever claimed, so the pointer never moves to a share without a person.
   */
  async function land(scope: Scope, p: Project, build: string): Promise<Project | null> {
    const key = keyOf(scope, 'builds');
    const entry = readBuildEntry(await kv.hget(key, build));
    if (!entry?.by) return null;
    if (!entry.live) await kv.hset(key, build, JSON.stringify({ ...entry, live: true }));
    const next: Project = { ...p, build, shared: sharedOf({ ...entry, by: entry.by }) };
    await deps.saveProject(next);
    return next;
  }

  /**
   * The project with its pointer where the claims put it: a claim from the
   * live build whose pointer write did not land is finished here, by any
   * share call that reads or moves the pointer. The claim names a build
   * whose files were checked first. The chain of claims is followed to its
   * newest build before anything is written, and only that one is pointed
   * at: a call that read the project before later shares went live never
   * writes the pointer back to a build they left.
   */
  async function settle(scope: Scope): Promise<Project> {
    const found = await deps.projectAt(scope);
    if (!found) throw refuse('not_found', NO_PROJECT);
    let newest = found.build;
    for (let step = 0; step < CHAIN_STEPS; step++) {
      const next = await kv.hget(keyOf(scope, 'builds'), afterOf(newest));
      if (!isBuildId(next) || next === newest) break;
      newest = next;
    }
    if (!newest || newest === found.build) return found;
    return (await land(scope, found, newest)) ?? found;
  }

  /** Who shared a build, from which commit and when, from its entry: a build with no person on it (dev's, or one from before) has none. */
  async function sharedAt(scope: Scope, build: string | null): Promise<Shared | null> {
    const entry = build ? readBuildEntry(await kv.hget(keyOf(scope, 'builds'), build)) : null;
    return entry?.by ? sharedOf({ ...entry, by: entry.by }) : null;
  }

  /** The refusal of a share another went live ahead of, naming who shared, with what this one's files became. */
  const overtaken = (by: Author | null | undefined, files: string) =>
    refuse('conflict', `${by?.name || 'Someone else'} shared while you were sharing.`, [`files: ${files}`], {
      reason: 'shared_meanwhile',
      fix: 'Nothing from this share went live. Tell the user who shared. Ask before sharing again, because a new share replaces their work.',
    });

  /** Removes a build that will never go live: its files, then its entry. False when the store did not answer. */
  async function drop(files: Files, scope: Scope, build: string): Promise<boolean> {
    try {
      await removeAll(files, await files.list(buildPrefix(scope, build)));
      await kv.hdel(keyOf(scope, 'builds'), build);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stops a share that lost: another went live from the build this one
   * started from. That one is finished first, so the project shows it; then
   * this share's files go, and the refusal names who shared.
   */
  async function lose(scope: Scope, build: string, expected: string | null, files: Files): Promise<never> {
    const p = await settle(scope);
    const winner = await kv.hget(keyOf(scope, 'builds'), afterOf(expected));
    const by =
      (isBuildId(winner) ? readBuildEntry(await kv.hget(keyOf(scope, 'builds'), winner))?.by : null) ??
      p.shared?.by;
    const removed = await drop(files, scope, build);
    throw overtaken(by, removed ? 'removed' : 'left');
  }

  /**
   * Refuses a `share --replace` that does not name the live build's commit
   * in full, as the store has it now, just before the claim: a share that
   * went live since the Mac checked is the claim's to stop, and this one
   * never replaces work it did not name. Its files go.
   */
  async function mustReplace(
    scope: Scope,
    build: string,
    expected: string | null,
    replace: unknown,
    files: Files,
  ): Promise<void> {
    const live = await sharedAt(scope, expected);
    if (isCommit(replace) && live?.commit === replace) return;
    const removed = await drop(files, scope, build);
    throw refuse(
      'invalid',
      live?.commit
        ? `--replace names a commit that is not live. The live share is ${live.by.name}’s, from commit ${live.commit}.`
        : '--replace names a commit, but the live share records none, so there is nothing to replace.',
      [`replace: the live share’s commit, in full`, `files: ${removed ? 'removed' : 'left'}`],
      {
        reason: 'replace_mismatch',
        fix: 'Run share again without --replace. If it stops with newer work, ask the user before replacing it.',
      },
    );
  }

  /** Refuses a share whose files the store does not hold as listed: each missing, of another size, or not listed. */
  async function mustHold(files: Files, scope: Scope, build: string, listed: Listed[]): Promise<void> {
    const held = await files.sizes(buildPrefix(scope, build));
    const problems: string[] = [];
    for (const { path, size } of listed) {
      const at = filePath(scope, build, path.split('/'));
      const has = held.get(at);
      if (has === undefined) problems.push(`${path}: not uploaded`);
      else if (has !== size) problems.push(`${path}: ${has} bytes, listed as ${size}`);
      held.delete(at);
    }
    for (const at of held.keys()) problems.push(`${at.slice(buildPrefix(scope, build).length)}: not listed`);
    if (!problems.length) return;
    const removed = await drop(files, scope, build);
    throw refuse(
      'invalid',
      'Some files of this share are missing from the file store or have the wrong size, so nothing went live.',
      [...problems.slice(0, 20), `files: ${removed ? 'removed' : 'left'}`],
    );
  }

  /** The builds pruning keeps: the live one, the two live before it, every build started after it, and a pending claim's. */
  function kept(live: string | null, builds: Build[], pending: string | null): Set<string> {
    const at = builds.find((b) => b.build === live);
    const keep = new Set<string>(pending ? [pending] : []);
    if (live) keep.add(live);
    if (!live || !at) for (const b of builds) keep.add(b.build);
    else {
      for (const b of builds.filter((x) => x.n < at.n && x.live).slice(-(KEEP_BUILDS - 1))) keep.add(b.build);
      for (const b of builds.filter((x) => x.n > at.n)) keep.add(b.build);
    }
    return keep;
  }

  /** Whether a build not kept may be forgotten: one that went live, or one whose permits ended long ago. */
  const forgettable = (b: Build, at: number) =>
    b.live || !b.started || Date.parse(b.started) + PERMIT_MS < at;

  /**
   * Deletes every build of the project out of the running (kept), with its
   * files, and forgets their entries and claims. Files are listed before the
   * builds are read: a build is started before its first file goes up, so
   * one started after the listing is not in it. A store that does not answer
   * leaves them for the next share.
   */
  async function prune(
    scope: Scope,
    files: Files,
    live: string,
  ): Promise<{ removed: string[]; old?: 'left' }> {
    try {
      const prefix = projectPrefix(scope);
      const byBuild = new Map<string, string[]>();
      for (const path of await files.list(prefix)) {
        const build = path.slice(prefix.length).split('/')[0];
        if (isBuildId(build)) byBuild.set(build, [...(byBuild.get(build) ?? []), path]);
      }
      const all = await kv.hgetall(keyOf(scope, 'builds'));
      const builds = buildsIn(all);
      const pending = all[afterOf(live)];
      const keep = kept(live, builds, isBuildId(pending) ? pending : null);
      const removed = [...byBuild.keys()].filter((b) => !keep.has(b)).sort();
      await removeAll(
        files,
        removed.flatMap((b) => byBuild.get(b) ?? []),
      );
      const at = deps.now().getTime();
      for (const b of builds)
        if (!keep.has(b.build) && forgettable(b, at)) {
          await kv.hdel(keyOf(scope, 'builds'), b.build);
          await kv.hdel(keyOf(scope, 'builds'), afterOf(b.build));
        }
      return { removed };
    } catch {
      return { removed: [], old: 'left' };
    }
  }

  /**
   * What a finish names, checked: a build this person started for this
   * project through the door, the build live when it started, a commit or
   * none, and the very file list its start was sent. Refused otherwise.
   */
  async function finishing(
    scope: Scope,
    by: Person,
    input: { build: unknown; expected: unknown; commit: unknown; files: unknown },
  ) {
    const build = isBuildId(input.build) ? input.build : null;
    const entry = build ? readBuildEntry(await kv.hget(keyOf(scope, 'builds'), build)) : null;
    if (!build || !entry || entry.by?.id !== by.id || entry.expected === undefined)
      throw refuse('not_found', NO_BUILD, [], {
        reason: 'build_unknown',
        fix: 'Run share again. It starts a new build.',
      });
    const expected = entry.expected;
    if (input.expected !== expected)
      throw refuse('invalid', NOT_VALID, ['expected: the build live when this share started']);
    if (input.commit !== null && !isCommit(input.commit))
      throw refuse('invalid', NOT_VALID, ['commit: a git commit (40 or 64 hex), or null']);
    // A project with a repo shares a commit of it: its Mac checked the copy (M18), so none is a Mac that did not.
    if (!isCommit(input.commit) && (await deps.projectAt(scope))?.repo)
      throw refuse(
        'invalid',
        NOT_VALID,
        ['commit: this project has a repo, so a share sends its git commit'],
        {
          reason: 'studio_outdated',
          fix: 'Run design-hub upgrade, then share again: this Design Hub is older than the studio’s check of a project’s repo.',
        },
      );
    const listed = checkedFiles(input.files, refuse);
    if (entry.files !== (await digestOf(listed)))
      throw refuse('invalid', 'The file list differs from the one this share started with.', [
        'files: the list sent to builds.start, in the same order',
      ]);
    return { build, entry, expected, listed };
  }

  return {
    /**
     * What a Mac reads before it builds a share (M18, M10): the live build,
     * who shared it, from which commit and when (null for none, or one with
     * no person on it), and the project's repo, which decides whether the
     * Mac checks its copy with git. A pending claim is finished first, so
     * the answer is the build anyone opening the project sees. Nothing else
     * is written.
     */
    async readyShare(
      scope: Scope,
      actor: Person | null,
    ): Promise<{ build: string | null; shared: Shared | null; repo: RecordedRepo | null }> {
      await deps.allowSetup(scope, actor);
      const p = await settle(scope);
      return { build: p.build, shared: await sharedAt(scope, p.build), repo: p.repo };
    },

    /**
     * Starts a share of the scope's project, as the actor: the file list
     * checked (each path inside the build, once, with a size, within the
     * caps), the file budget spent on a free studio, then a new build id
     * started for the project with who started it and the build live now
     * (`expected`). Answers the id, `expected`, each file with the type the
     * site gives it from its path, and when its permits end. No file is
     * written here; the adapter makes one permit per file. `seen` is the
     * build the Mac found live before it checked its copy (readyShare), or
     * null for none, and is required: a share that went live since is refused
     * here, before any budget is spent, so the Mac's check of newer work is
     * never stale.
     */
    async startShare(
      scope: Scope,
      actor: Person | null,
      input: unknown,
      seen: unknown,
    ): Promise<{ build: string; expected: string | null; files: Permitted[]; until: number }> {
      const by = await deps.allowSetup(scope, actor);
      const files = checkedFiles(input, refuse);
      if (seen !== null && !isBuildId(seen))
        throw refuse('invalid', NOT_VALID, ['expected: the build builds.ready answered as live, or null']);
      const p = await settle(scope);
      if (seen !== p.build) throw overtaken((await sharedAt(scope, p.build))?.by, 'none');
      if ((await kv.hget(keyOf('studio', 'settings'), 'plan')) !== 'paid') await spend(files.length);
      const build = hex(deps.random(16));
      const key = keyOf(scope, 'builds');
      const n = await kv.hincrby(key, 'next', 1);
      const entry: BuildEntry = {
        n,
        live: false,
        by: authorOf(by),
        started: now(),
        expected: p.build,
        files: await digestOf(files),
      };
      if (!(await kv.hsetnx(key, build, JSON.stringify(entry))))
        throw refuse('invalid', 'That build was started already.', ['build: a new build id']);
      return {
        build,
        expected: p.build,
        files: files.map((f) => ({ ...f, type: typeOf(f.path) })),
        until: deps.now().getTime() + PERMIT_MS,
      };
    },

    /**
     * Makes the actor's started share live, once the file store holds every
     * file as listed: the claim of M17 from the build live when it started,
     * then the pointer, then who shared it, from which commit and when on the
     * project (M10), then pruning. Refused for a build this person did not
     * start for this project. A share another went live ahead of stops, its
     * files removed, naming who shared. A finish whose claim already holds
     * (a retry) finishes the pointer and answers the same. `replace`, sent
     * by `share --replace <commit>`, must name the live build's commit in
     * full at claim time (mustReplace); the Mac checked it first.
     */
    async finishShare(
      scope: Scope,
      actor: Person | null,
      input: { build: unknown; expected: unknown; commit: unknown; files: unknown; replace?: unknown },
      files: Files,
    ): Promise<{ build: string; files: number; shared: Shared; removed: string[]; old?: 'left' }> {
      const by = await deps.allowSetup(scope, actor);
      const key = keyOf(scope, 'builds');
      const { build, entry, expected, listed } = await finishing(scope, by, input);
      if ((await kv.hget(key, afterOf(expected))) !== build) {
        if ((await settle(scope)).build !== expected) return lose(scope, build, expected, files);
        if (input.replace !== undefined && input.replace !== null)
          await mustReplace(scope, build, expected, input.replace, files);
        await mustHold(files, scope, build, listed);
        await kv.hset(key, build, JSON.stringify({ ...entry, commit: input.commit, at: now() }));
        if (!(await kv.hsetnx(key, afterOf(expected), build))) return lose(scope, build, expected, files);
      }
      const p = await settle(scope);
      const done = readBuildEntry(await kv.hget(key, build)) ?? entry;
      return {
        build,
        files: listed.length,
        shared: sharedOf({ ...done, by: done.by ?? authorOf(by) }),
        ...(await prune(scope, files, p.build ?? build)),
      };
    },

    /** Records the studio's hosting plan, which `studio deploy` reads from the team: the file budget holds unless it is paid. The owner's alone. */
    async setPlan(actor: Person | null, plan: unknown): Promise<Plan> {
      const by = deps.studioActor(actor);
      await deps.allowOwner(by, 'set the studio’s plan');
      if (plan !== 'free' && plan !== 'paid') throw refuse('invalid', NOT_VALID, ['plan: free or paid']);
      await kv.hset(keyOf('studio', 'settings'), 'plan', plan);
      return plan;
    },
  };
}
