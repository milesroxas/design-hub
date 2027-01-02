// A concept: a working copy of a prototype that only `design-hub dev` serves, so an idea can be
// tried beside the original without touching it. Its folder stands as deep as a prototype's, so
// every relative path in the copy still holds.
import { SLUG } from './feature.ts';
import { isPrototypeSlug } from './prototype.ts';

/** The folder concepts are in, beside `prototypes/`. No build reads it. */
export const CONCEPTS_DIR = 'concepts';
/** What a concept's folder says of itself. */
export const CONCEPT_FILE = 'concept.json';
/** What opens a prototype's page as one of its concepts: `/<prototype>/?concept=<name>`. */
const CONCEPT_PARAM = 'concept';

/** Between the two names. Neither can hold it: a slug has no two hyphens in a row. */
const BETWEEN = '--';

export const isConceptName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= 60 && SLUG.test(name);

/** `sample-page--lead-story` */
export const conceptFolder = (prototype: string, name: string) => `${prototype}${BETWEEN}${name}`;

/** The prototype and the name a folder is of, or null when it is no concept's. */
export function conceptOfFolder(folder: string): { prototype: string; name: string } | null {
  const [prototype, name, ...more] = folder.split(BETWEEN);
  return more.length === 0 && isPrototypeSlug(prototype) && isConceptName(name) ? { prototype, name } : null;
}

/** The concept an address opens, or null for the prototype itself. */
export function conceptIn(search: string): string | null {
  const name = new URLSearchParams(search).get(CONCEPT_PARAM);
  return isConceptName(name) ? name : null;
}

/** `Lead story!` as a name: `lead-story`. Empty when nothing of it can be one. */
export const conceptName = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '');
