#!/usr/bin/env node
/// <reference types="node" />
// A project's place in a studio. `project link` names the studio, the client
// and the project's slug, makes the project's record in the studio's store
// under that client, and writes `.design-hub/studio.json` (no secrets) to be
// committed, so `share`, `people` and `comments` act there from any machine
// that lists the studio. A project is served at `/<project>/` on its client's
// own host; it has no deployment of its own.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isProjectSlug, RESERVED } from '../core/prototype.ts';
import { isStudioClient, STUDIO_CLIENT_SLUG } from '../core/review/model.ts';
import { localStudio } from '../server/local.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import {
  addressOf,
  inStudio,
  LINK_FILE,
  type ProjectDeps,
  type ProjectLink,
  readLink,
  realProjectDeps,
  writeLink,
} from './lib/linked.ts';

export const spec = {
  name: 'project',
  summary:
    'Link this project to a client of a studio: makes the project in the studio and writes .design-hub/studio.json, which share, people and comments then act through.',
  positionals: [
    {
      name: 'action',
      required: true,
      description:
        'link: the project in the studio under --client, and .design-hub/studio.json naming it. Run again with the same flags, on any machine that lists the studio, it keeps both.',
    },
  ],
  flags: {
    studio: {
      type: 'string',
      required: true,
      description:
        'The studio’s slug, as this machine lists it (design-hub studio link lists a studio folder).',
    },
    client: { type: 'string', required: true, description: 'The client the project is for, by slug.' },
    project: {
      type: 'string',
      required: true,
      description: `The project’s slug, its path on the client’s host (/<project>/): kebab-case, never ${RESERVED.filter((r) => !r.includes('.')).join(', ')}.`,
    },
    name: { type: 'string', description: 'The project’s name in the client’s hub. Absent, the slug.' },
  },
  output:
    '{ ok, studio, client, project: { slug, name }, record: created | kept, file, gitignore: added | kept | unknown | ignored, fix? (with ignored: the .gitignore rule to change), address, next }',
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

const sameSlugs = (l: ProjectLink, flags: Flags) =>
  l.studio === flags.studio && l.client === flags.client && l.project === flags.project;

async function link(flags: Flags, deps: ProjectDeps) {
  if (!isStudioClient(flags.client))
    throw new CliError(`${flags.client} cannot be a client.`, { problems: [STUDIO_CLIENT_SLUG] });
  if (!isProjectSlug(flags.project))
    throw new CliError(`${flags.project} cannot be a project.`, { problems: [PROJECT_SLUG] });
  const before = readLink(deps.root);
  if (before && !sameSlugs(before, flags))
    throw new CliError(
      `This project is linked to studio ${before.studio}, client ${before.client}, project ${before.project}; nothing was changed.`,
      {
        code: 'linked_elsewhere',
        fix: `To move it, delete ${LINK_FILE} and run this again. What it shared there stays until that client is archived.`,
      },
    );
  // Linked before, the studio listed under the slug must be the one of the link's id.
  const { studio, review, client } = await inStudio(deps, flags.studio, before?.id ?? null, flags.client);
  // Its database's mark was checked against the studio's id, so the id is there.
  const linked: ProjectLink = {
    studio: studio.config.slug,
    id: String(studio.config.id),
    client: client.slug,
    project: flags.project,
  };
  const scope = { client: client.slug, project: flags.project };
  const kept = await review.projectOf(scope);
  const made =
    kept ??
    (await review.addProject({ client: client.slug }, localStudio('cli', 'CLI'), {
      slug: flags.project,
      name: flags.name ?? flags.project,
    }));
  writeLink(deps.root, linked);
  const committed = keepCommitted(deps.root);
  return {
    studio: studio.config.slug,
    client: client.slug,
    project: { slug: made.slug, name: made.name },
    record: kept ? 'kept' : 'created',
    file: LINK_FILE,
    ...committed,
    address: addressOf(client, made.slug),
    next: `${committed.gitignore === 'ignored' ? 'Change that .gitignore rule (fix), then commit' : 'Commit'} ${LINK_FILE}. Then design-hub share builds the project and uploads it to the address, which opens once it has.`,
  };
}

export async function run({ positionals: [action], flags }: Args<typeof spec>, deps: ProjectDeps) {
  if (action !== 'link') throw new CliError(`Unknown action ${action}.`, { fix: 'link' });
  return link(flags, deps);
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
