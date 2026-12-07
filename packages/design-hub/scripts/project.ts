#!/usr/bin/env node
/// <reference types="node" />
// A project's place in a studio. `project link` names the studio, the client
// and the project's slug, makes the project's record under that client
// through the studio's Mac door (`projects.create`, as the person this Mac
// works as, who is recorded as starting it), and writes
// `.design-hub/studio.json` (no secret, no address) to be committed, so
// `share`, `people` and `comments` act there from any Mac that joined the
// studio. `--repo <owner>/<name>` records the project's GitHub repo (M4),
// checked by GitHub's rules here and again by the site; a share is then
// checked against it (M18). A project is served at `/<project>/` on its
// client's own host; it has no deployment of its own.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SLUG } from '../core/feature.ts';
import { isProjectSlug, RESERVED } from '../core/prototype.ts';
import {
  isStudioClient,
  REPO_PROBLEM,
  type Repo,
  repoName,
  repoOf,
  STUDIO_CLIENT_SLUG,
  sameRepo,
} from '../core/review/model.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { mustLinkFrom } from './lib/git.ts';
import {
  LINK_FILE,
  type ProjectDeps,
  type ProjectLink,
  readLink,
  realProjectDeps,
  recordFolder,
  writeLink,
} from './lib/linked.ts';
import { siteTooOld, studioAddress } from './lib/mac.ts';
import { type DoorCall, openDoor } from './lib/review.ts';
import { findStudio, joinedAt, listedById } from './lib/studios.ts';

export const spec = {
  name: 'project',
  summary:
    'Link this project to a client of a studio: makes the project in the studio and writes .design-hub/studio.json, which share, people and comments then act through.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'link: the project in the studio under --client, and .design-hub/studio.json naming it. Run again with the same flags, on any Mac that joined the studio, it keeps both.',
    },
  ],
  flags: {
    studio: {
      type: 'string',
      required: true,
      description:
        'The studio: its address, as join was given it (studio.example.com), or its slug when this project’s link or this machine’s studio list has it. Either way this Mac must have joined it (design-hub join).',
    },
    client: { type: 'string', required: true, description: 'The client the project is for, by slug.' },
    project: {
      type: 'string',
      required: true,
      description: `The project’s slug, its path on the client’s host (/<project>/): kebab-case, never ${RESERVED.filter((r) => !r.includes('.')).join(', ')}.`,
    },
    name: { type: 'string', description: 'The project’s name in the client’s hub. Absent, the slug.' },
    repo: {
      type: 'string',
      description:
        'The project’s GitHub repo, as <owner>/<name> (acme/rebrand). Recorded on the project: a share then comes only from a pushed clone of it. Whoever may link the project sets it where none is recorded; changing a recorded one, or clearing it with none, is the studio owner’s alone. Absent, the recorded repo stays as it is.',
    },
  },
  output:
    '{ ok, studio, client, project: { slug, name, repo (<owner>/<name> or null) }, record: created | kept, repo?: set | kept (with --repo), file, gitignore: added | kept | unknown | ignored, fix? (with ignored: the .gitignore rule to change), address, next }; studio is the slug the link names. On a Mac that has not joined the studio: { ok: false, code: not_joined, join?, fix }. A --repo that is not <owner>/<name> by GitHub’s rules: { ok: false, code: repo_invalid, fix }, nothing sent.',
} as const satisfies CommandSpec;

const PROJECT_SLUG = `project: kebab-case, and not ${RESERVED.join(', ')}`;

/** Whether git ignores the link: 'yes', 'no', or 'unknown' when git cannot say (no git, or not a repo). */
function gitIgnores(root: string): 'yes' | 'no' | 'unknown' {
  const { status } = spawnSync('git', ['-C', root, 'check-ignore', '-q', LINK_FILE]);
  return status === 0 ? 'yes' : status === 1 ? 'no' : 'unknown';
}

/** What `git check-ignore -v` says ignores the link: its file, line and pattern, when git names one. */
function ruleOf(root: string): { source: string; line: string; pattern: string } | null {
  const out =
    spawnSync('git', ['-C', root, 'check-ignore', '-v', LINK_FILE], { encoding: 'utf8' }).stdout ?? '';
  const [, source, line, pattern] = out.match(/^(.*):(\d+):(.*)\t/) ?? [];
  return source ? { source, line, pattern } : null;
}

/** What to change so git includes the link, naming the rule git reports, whatever it is. */
function ruleFix(root: string): string {
  const rule = ruleOf(root);
  const named = rule ? `${rule.source} line ${rule.line} (${rule.pattern})` : 'a rule git has';
  // git never takes a file back from inside an ignored folder, so a folder rule needs its files instead.
  const folder =
    rule && /^\/?\.design-hub\/?$/.test(rule.pattern)
      ? ' (it ignores the whole folder: make it .design-hub/*, the folder’s files, not the folder)'
      : '';
  return `${named} ignores ${LINK_FILE}, and the project’s .gitignore cannot take it back. Change that rule so git includes ${LINK_FILE}${folder}, then run this again: it names the link in the project’s .gitignore.`;
}

type Kept = { gitignore: 'added' | 'kept' | 'unknown' } | { gitignore: 'ignored'; fix: string };

/**
 * Keeps the link committed: when git ignores it, the project's own
 * .gitignore names it (`!.design-hub/studio.json`), which git honours over
 * a parent folder's .gitignore and this clone's exclude files, but not over
 * a rule that ignores the whole `.design-hub/` folder (git never takes a file
 * back from inside an ignored folder), a later line of the same file, or a
 * .gitignore nearer the link. The line goes in once, and stays only if git
 * then includes the link; otherwise the .gitignore is put back as it was and
 * the answer names the rule git reports, to change. No .gitignore is made
 * unless git ignores the link.
 */
function keepCommitted(root: string): Kept {
  const before = gitIgnores(root);
  if (before !== 'yes') return { gitignore: before === 'no' ? 'kept' : 'unknown' };
  const file = join(root, '.gitignore');
  const had = existsSync(file);
  const text = had ? readFileSync(file, 'utf8') : '';
  const line = `!${LINK_FILE}`;
  if (!text.split(/\r?\n/).includes(line)) {
    writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
    if (gitIgnores(root) === 'no') return { gitignore: 'added' };
    if (had) writeFileSync(file, text);
    else rmSync(file);
  }
  return { gitignore: 'ignored', fix: ruleFix(root) };
}

type Flags = Args<typeof spec>['flags'];

/** The studio a run names, by its id, and the slug the link calls it. */
type Named = { id: string; slug: string };

/**
 * A slug for people to read when only the address is known, the project has
 * no link yet and no studio folder here has the id: the first label of the apex (`studio.north.example` is
 * `north`). Commands find the studio by its id, never by this.
 */
function slugOfAddress(address: string): string {
  const label = address.replace(/^studio\./, '').split('.')[0];
  return SLUG.test(label) ? label : 'studio';
}

/**
 * The studio `--studio` names, by id. An address is a studio this Mac
 * joined there. A slug is the one this project's link already names, else
 * the one this machine's studio list has (its studio.json gives the id;
 * its .env is never opened). Either way the Mac door then needs this Mac to
 * have joined it.
 */
function named(given: string, before: ProjectLink | null, deps: ProjectDeps): Named {
  if (SLUG.test(given)) {
    if (before?.studio === given) return { id: before.id, slug: given };
    let config: ReturnType<typeof findStudio>['config'];
    try {
      config = findStudio(deps.home, given, deps.cwd).config;
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      throw new CliError(error.message, {
        ...error.detail,
        fix: 'Give the studio’s address instead, the one join was given, such as --studio studio.example.com.',
      });
    }
    if (!config.id)
      throw new CliError(`Studio ${given} has no id yet, so no Mac can join it.`, {
        fix: `Run design-hub studio create again in its folder, with the flags it was made with, then design-hub join.`,
      });
    return { id: config.id, slug: given };
  }
  const address = studioAddress(given);
  const id = joinedAt(deps.home, address);
  if (!id)
    throw new CliError(`This Mac has not joined the studio at ${address}.`, {
      code: 'not_joined',
      fix: `Run design-hub join --studio ${address}, show the user the code it prints, and once they press Allow run it again with --wait 100. Then run this again.`,
    });
  const slug =
    before?.id === id ? before.studio : (listedById(deps.home, id)?.config.slug ?? slugOfAddress(address));
  return { id, slug };
}

/**
 * `--repo` checked by GitHub's rules before anything is sent: a repo, null
 * for `none` (clear), undefined when absent. It takes what a person pastes:
 * `<owner>/<name>`, with `.git` or not, or the repo's GitHub address.
 */
function repoFlag(given: string | undefined): Repo | null | undefined {
  if (given === undefined) return undefined;
  const plain = given
    .trim()
    .replace(/^(?:https:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '');
  if (plain === 'none') return null;
  const repo = repoOf(plain);
  if (repo) return repo;
  throw new CliError(`${given} is not a GitHub repo.`, {
    code: 'repo_invalid',
    problems: [REPO_PROBLEM],
    fix: 'Give it as <owner>/<name>, such as acme/rebrand. The owner is a GitHub username or organization, and the name has only letters, digits, dots, hyphens and underscores.',
  });
}

type Shown = { slug: string; name: string; repo: string | null };

/** The project the site answered, its repo the one asked for: a site that does not answer the repo needs updating. */
function answered(project: unknown, repo: Repo | null): Shown {
  const p = project as Partial<Shown> | null;
  const holds = p?.repo === null ? repo === null : sameRepo(repoOf(p?.repo), repo);
  if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string' || !holds) throw siteTooOld(null);
  return p as Shown;
}

/**
 * The project's repo as `--repo` names it, when that differs from the one
 * recorded: set through the door (`projects.repo`), which keeps changing or
 * clearing a recorded repo to whoever set it and the studio's owner.
 */
async function withRepo(door: { call: DoorCall }, made: Shown, repo: Repo | null | undefined) {
  if (repo === undefined) return { project: made };
  // Always asked, a repo already recorded too: the owner's link takes over one a member recorded (setRepo).
  const set = await door.call('projects.repo', { project: made.slug, repo: repo && repoName(repo) });
  if (set.record !== 'set' && set.record !== 'kept') throw siteTooOld(null);
  return { project: answered(set.project, repo), repo: set.record };
}

/** A new project as the site made it, with the repo it took: `set`, or `kept` for none. */
function createdWith(project: unknown, repo: Repo | null | undefined) {
  return {
    project: answered(project, repo ?? null),
    ...(repo === undefined ? {} : { repo: repo ? 'set' : 'kept' }),
  };
}

/** Stops when this folder's link names another studio, client or project: nothing is changed. */
function mustBeSameLink(before: ProjectLink | null, studio: Named, flags: Flags): void {
  if (
    !before ||
    (before.id === studio.id && before.client === flags.client && before.project === flags.project)
  )
    return;
  throw new CliError(
    `This project is linked to studio ${before.studio}, client ${before.client}, project ${before.project}; nothing was changed.`,
    {
      code: 'linked_elsewhere',
      fix: `To move it, delete ${LINK_FILE} and run this again. What it shared there stays until that client is archived.`,
    },
  );
}

async function link(flags: Flags, deps: ProjectDeps) {
  if (!isStudioClient(flags.client))
    throw new CliError(`${flags.client} cannot be a client.`, { problems: [STUDIO_CLIENT_SLUG] });
  if (!isProjectSlug(flags.project))
    throw new CliError(`${flags.project} cannot be a project.`, { problems: [PROJECT_SLUG] });
  const repo = repoFlag(flags.repo);
  // Recorded only from a copy of that repo, so a fork or a typo never becomes what every share is checked against.
  if (repo) mustLinkFrom(deps.root, repo);
  const before = readLink(deps.root);
  const studio = named(flags.studio, before, deps);
  mustBeSameLink(before, studio, flags);
  // The studio checks the client is live and added, and makes the project, or keeps the one it has.
  const door = openDoor(deps, studio.id, { client: flags.client });
  const made = await door.call('projects.create', {
    project: flags.project,
    name: flags.name ?? flags.project,
    ...(repo ? { repo: repoName(repo) } : {}),
  });
  // A new project took the repo with it; a kept one has it set now, or stops before anything is written here.
  const repoed =
    made.record === 'created'
      ? createdWith(made.project, repo)
      : await withRepo(door, made.project as Shown, repo);
  const { project } = repoed;
  const linked = { studio: studio.slug, id: studio.id, client: flags.client, project: project.slug };
  writeLink(deps.root, linked);
  // So work finds this folder again on this Mac (M9).
  recordFolder(deps.home, linked, deps.root);
  const committed = keepCommitted(deps.root);
  return {
    studio: studio.slug,
    client: flags.client,
    project,
    record: made.record,
    ...(repoed.repo ? { repo: repoed.repo } : {}),
    file: LINK_FILE,
    ...committed,
    address: `https://${made.host}/${project.slug}/`,
    next: `${committed.gitignore === 'ignored' ? 'Change that .gitignore rule (fix), then commit' : 'Commit'} ${LINK_FILE}. Then design-hub share builds the project and uploads it to the address, which opens once it has.`,
  };
}

export async function run({ positionals: [action], flags }: Args<typeof spec>, deps: ProjectDeps) {
  if (action !== 'link') throw new CliError(`Unknown action ${action}.`, { fix: 'link' });
  return link(flags, deps);
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
