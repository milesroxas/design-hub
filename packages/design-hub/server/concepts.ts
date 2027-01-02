/// <reference types="node" />
// A project's concepts on disk (core/concepts.ts): made from a prototype or from another concept,
// put in the prototype's place, or kept as a prototype of its own. `design-hub concept` and the
// dev server both go through here. A concept remembers what the prototype's files were when it
// was copied, so it never writes over work that came after.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { retitled, titleProblem } from '../core/catalog.ts';
import {
  CONCEPT_FILE,
  CONCEPTS_DIR,
  conceptFolder,
  conceptName,
  conceptOfFolder,
  isConceptName,
} from '../core/concepts.ts';
import type { Concept } from '../core/desktop.ts';
import { frontmatter } from '../core/frontmatter.ts';
import { isPrototypeSlug } from '../core/prototype.ts';

/** Why something was not done, in words for the person. */
export class ConceptRefused extends Error {}

/** Each file by its path in the folder, and what it held. */
type Hashes = Record<string, string>;
type Note = { title: string; base: Hashes };

const README = 'README.md';
/** Not the design: what the prototype is about, and what the concept says of itself. */
const OWN = [README, CONCEPT_FILE];

const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);

/** The design's files, by path from the folder. */
function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith('.'))
    .map((f) => join(f.parentPath, f.name).slice(dir.length + 1))
    .filter((file) => !OWN.includes(file))
    .sort();
}
const hashesIn = (dir: string): Hashes =>
  Object.fromEntries(filesIn(dir).map((file) => [file, hashOf(join(dir, file))]));

/** The files two sets do not agree on. */
const differ = (a: Hashes, b: Hashes) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((file) => a[file] !== b[file]).sort();

function prototypeDir(root: string, slug: string): string {
  const dir = join(root, 'prototypes', slug);
  if (!isPrototypeSlug(slug) || !existsSync(join(dir, 'index.tsx')))
    throw new ConceptRefused(`There is no prototype ${slug}.`);
  return dir;
}

function conceptDir(root: string, slug: string, name: string): string {
  const dir = join(root, CONCEPTS_DIR, conceptFolder(slug, name));
  if (!isPrototypeSlug(slug) || !isConceptName(name) || !existsSync(join(dir, CONCEPT_FILE)))
    throw new ConceptRefused(`${slug} has no concept ${name}.`);
  return dir;
}

function noteIn(dir: string): Note {
  try {
    const note = JSON.parse(readFileSync(join(dir, CONCEPT_FILE), 'utf8')) as Partial<Note>;
    return { title: note.title || basename(dir), base: note.base ?? {} };
  } catch {
    // Half-written, or a slip: the concept still shows, and counts as behind.
    return { title: basename(dir), base: {} };
  }
}
const writeNote = (dir: string, note: Note) =>
  writeFileSync(join(dir, CONCEPT_FILE), `${JSON.stringify(note, null, 2)}\n`);

const titled = (title: string) => {
  const problem = titleProblem(title.trim());
  if (problem) throw new ConceptRefused(`Pick another name. ${problem}.`);
  return title.trim();
};

/** A prototype's concepts, oldest name first. */
export function conceptsOf(root: string, slug: string): Concept[] {
  const all = join(root, CONCEPTS_DIR);
  if (!existsSync(all) || !existsSync(join(root, 'prototypes', slug))) return [];
  const now = hashesIn(join(root, 'prototypes', slug));
  return readdirSync(all).flatMap((folder) => {
    const of = conceptOfFolder(folder);
    if (of?.prototype !== slug || !existsSync(join(all, folder, CONCEPT_FILE))) return [];
    const { title, base } = noteIn(join(all, folder));
    return [{ name: of.name, title, behind: differ(base, now).length > 0 }];
  });
}

/** Copies the prototype, or its concept `from`, into a new concept. */
export function makeConcept(
  root: string,
  slug: string,
  { title, name = conceptName(title), from }: { title: string; name?: string; from?: string },
): Concept & { folder: string } {
  const prototype = prototypeDir(root, slug);
  if (existsSync(join(prototype, 'deck.json')))
    throw new ConceptRefused('A presentation has its own editor. Duplicate it there.');
  const source = from ? conceptDir(root, slug, from) : prototype;
  const shown = titled(title);
  if (!isConceptName(name)) throw new ConceptRefused('The name needs at least one letter or number.');
  const folder = `${CONCEPTS_DIR}/${conceptFolder(slug, name)}`;
  const dir = join(root, folder);
  if (existsSync(dir)) throw new ConceptRefused('There is already a concept with that name. Pick another.');
  mkdirSync(dirname(dir), { recursive: true });
  cpSync(source, dir, { recursive: true, filter: (file) => file !== join(source, CONCEPT_FILE) });
  // Last: the app places a concept once its note is there.
  writeNote(dir, { title: shown, base: from ? noteIn(source).base : hashesIn(prototype) });
  return { name, title: shown, behind: false, folder };
}

export function renameConcept(root: string, slug: string, name: string, title: string): void {
  const dir = conceptDir(root, slug, name);
  writeNote(dir, { ...noteIn(dir), title: titled(title) });
}

/** Deletes a concept, and answers the files that went. */
export function removeConcept(root: string, slug: string, name: string): string[] {
  const dir = conceptDir(root, slug, name);
  const gone = [...filesIn(dir), ...OWN.filter((file) => existsSync(join(dir, file)))];
  rmSync(dir, { recursive: true });
  return gone.map((file) => `${CONCEPTS_DIR}/${conceptFolder(slug, name)}/${file}`);
}

/**
 * Puts a concept in its prototype's place, and answers the files that changed. The prototype's
 * README stays: it is the problem, not the design. Refused when the prototype changed since the
 * copy, for what changed there would be lost.
 */
export function adoptConcept(root: string, slug: string, name: string): string[] {
  const from = conceptDir(root, slug, name);
  const to = prototypeDir(root, slug);
  const [was, is] = [hashesIn(to), hashesIn(from)];
  const since = differ(noteIn(from).base, was);
  if (since.length > 0)
    throw new ConceptRefused(
      `The original changed after this concept was made, in ${since.join(', ')}. Ask Claude to combine the two.`,
    );
  const changed = differ(was, is);
  for (const file of changed) {
    if (!is[file]) rmSync(join(to, file));
    else {
      mkdirSync(dirname(join(to, file)), { recursive: true });
      copyFileSync(join(from, file), join(to, file));
    }
  }
  return [...changed.map((file) => `prototypes/${slug}/${file}`), ...removeConcept(root, slug, name)];
}

/** Its README as a prototype of its own: never a second primary, and nothing that was decided of the first. */
function ownReadme(readme: string, title: string, was: string, slug: string): string {
  const { kind } = frontmatter(readme).data;
  const own = kind === 'sprint' ? 'alternate' : kind === 'tool' ? 'exploration' : kind;
  return (retitled(readme, title) ?? readme)
    .replace(/^kind:.*$/m, `kind: ${own || 'exploration'}`)
    .replace(/^status:.*$/m, 'status: exploring')
    .replace(/^presented:.*\n/m, '')
    .replaceAll(`/${was}/`, `/${slug}/`);
}

/** Makes a concept a prototype of its own, and answers its slug. */
export function exploreConcept(root: string, slug: string, name: string): { slug: string; files: string[] } {
  const from = conceptDir(root, slug, name);
  const wanted = `${slug}-${name}`;
  const taken = (one: string) => existsSync(join(root, 'prototypes', one));
  let own = wanted;
  for (let n = 2; taken(own); n++) own = `${wanted}-${n}`;
  const to = join(root, 'prototypes', own);
  const { title } = noteIn(from);
  cpSync(from, to, { recursive: true, filter: (file) => !OWN.some((one) => file === join(from, one)) });
  const made = filesIn(to);
  // Last: the hub lists it once its README is there.
  const readme = existsSync(join(from, README)) ? readFileSync(join(from, README), 'utf8') : '';
  writeFileSync(join(to, README), ownReadme(readme, title, slug, own));
  return {
    slug: own,
    files: [
      ...[...made, README].map((file) => `prototypes/${own}/${file}`),
      ...removeConcept(root, slug, name),
    ],
  };
}
