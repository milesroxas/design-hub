#!/usr/bin/env node
/// <reference types="node" />
// Renames a prototype: its title, the name the index, the studio page and
// the client's hub show. Only the README changes (the frontmatter's `title`
// and the heading that repeats it); the folder, and so the address and every
// comment on it, stay as they are. A studio shows the new title after the
// next share.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMeta, retitled, titleProblem } from '../core/catalog.ts';
import { isPrototypeSlug } from '../core/prototype.ts';
import { PROTOTYPES } from '../server/paths.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';

export const spec = {
  name: 'rename',
  summary:
    'Rename a prototype: its title in the index, on the studio page and on the client’s hub. Its folder and address stay.',
  positionals: [
    { name: 'slug', description: 'The prototype: its folder under prototypes/.', required: true },
  ],
  flags: {
    title: {
      type: 'string',
      required: true,
      description: 'The new title: plain words on one line, 80 characters at most.',
    },
  },
  output:
    '{ ok, prototype: { slug, title }, was (the title before), record: renamed | kept (it had that title already), file, next }',
} as const satisfies CommandSpec;

export function main({ positionals: [slug], flags }: Args<typeof spec>, root = PROTOTYPES) {
  const file = join(root, slug, 'README.md');
  if (!isPrototypeSlug(slug) || !existsSync(file))
    throw new CliError(`There is no prototype ${slug}.`, {
      fix: 'Name a folder under prototypes/ that has a README.md. The index lists them.',
    });
  const title = flags.title.trim();
  const problem = titleProblem(title);
  if (problem)
    throw new CliError('That cannot be a title. Nothing was changed.', {
      problems: [problem],
      fix: 'Ask the user for the title in plain words, 80 characters at most.',
    });
  const readme = readFileSync(file, 'utf8');
  const was = readMeta(slug, readme).title;
  const shown = `prototypes/${slug}/README.md`;
  if (was === title)
    return { prototype: { slug, title }, was, record: 'kept', file: shown, next: 'Nothing to do.' };
  const next = retitled(readme, title);
  if (next === null)
    throw new CliError(`${shown} has no frontmatter, so it has no title to change.`, {
      fix: 'Add the frontmatter block AGENTS.md lists to the top of the README, then run this again.',
    });
  writeFileSync(file, next);
  return {
    prototype: { slug, title },
    was,
    record: 'renamed',
    file: shown,
    next: 'The index shows it now. In a project linked to a studio, the studio page and the client’s hub show it after the next share (pnpm share).',
  };
}
