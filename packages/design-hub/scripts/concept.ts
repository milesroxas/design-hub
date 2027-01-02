#!/usr/bin/env node
/// <reference types="node" />
// `design-hub concept <prototype> --title "Lead story"`: a working copy of a
// prototype, to try a direction without touching the original. The desktop
// app puts it on the prototype's canvas. Using one in the prototype's place
// is the person's to do, on the canvas.
import { CONCEPTS_DIR, conceptFolder } from '../core/concepts.ts';
import { ConceptRefused, conceptsOf, makeConcept } from '../server/concepts.ts';
import { devPort, readEnv } from '../server/env.ts';
import { ROOT } from '../server/paths.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';

export const spec = {
  name: 'concept',
  summary:
    'Make a concept: a working copy of a prototype to try a direction in, beside the original. Without --title, list the prototype’s concepts.',
  positionals: [
    { name: 'prototype', description: 'The prototype: its folder under prototypes/.', required: true },
  ],
  flags: {
    title: {
      type: 'string',
      description: 'What the direction is, in a few plain words: "Lead story". Makes the concept.',
    },
    from: { type: 'string', description: 'Copy this concept of the prototype instead of the prototype.' },
  },
  output:
    '{ ok, concepts: [{ name, title, behind (the prototype changed since the copy) }], made?: { name, folder, url, next } }',
} as const satisfies CommandSpec;

export function main({ positionals: [slug], flags }: Args<typeof spec>, root = ROOT) {
  const { title, from } = flags;
  if (title === undefined) {
    if (from) throw new CliError('A concept needs a name.', { fix: 'Add --title "<a few words>".' });
    return { concepts: conceptsOf(root, slug) };
  }
  try {
    const { name } = makeConcept(root, slug, { title, from });
    const folder = `${CONCEPTS_DIR}/${conceptFolder(slug, name)}/`;
    return {
      concepts: conceptsOf(root, slug),
      made: {
        name,
        folder,
        url: `http://localhost:${devPort(readEnv(root)) ?? '<port>'}/${slug}/?concept=${name}`,
        next: `Change the files in ${folder} only. The prototype and kit/ stay as they are, and a token this direction needs goes in the concept’s own styles.css. The person uses it in the prototype’s place from the canvas.`,
      },
    };
  } catch (error) {
    if (error instanceof ConceptRefused)
      throw new CliError(error.message, {
        fix: `Run design-hub concept ${slug} for the concepts it has, or pick another title.`,
      });
    throw error;
  }
}
