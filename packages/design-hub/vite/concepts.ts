/// <reference types="node" />
// What the desktop app asks of a prototype's concepts (core/desktop.ts, CONCEPTS_PATH), read and
// done on the project's files (server/concepts.ts). vite/desktop.ts checks the app's token. Dev only.
import { isConceptName } from '../core/concepts.ts';
import type { ConceptDo, ConceptDone } from '../core/desktop.ts';
import { isPrototypeSlug } from '../core/prototype.ts';
import {
  adoptConcept,
  ConceptRefused,
  conceptsOf,
  exploreConcept,
  makeConcept,
  removeConcept,
  renameConcept,
} from '../server/concepts.ts';

type Did = { files?: string[]; made?: string };
type Doing = { [K in ConceptDo['do']]: (root: string, ask: Extract<ConceptDo, { do: K }>) => Did };

const DOES: Doing = {
  list: () => ({}),
  make: (root, { prototype, name, title, from }) => {
    makeConcept(root, prototype, { name, title, from });
    return {};
  },
  rename: (root, { prototype, name, title }) => {
    renameConcept(root, prototype, name, title);
    return {};
  },
  remove: (root, { prototype, name }) => ({ files: removeConcept(root, prototype, name) }),
  use: (root, { prototype, name }) => ({ files: adoptConcept(root, prototype, name) }),
  explore: (root, { prototype, name }) => {
    const { slug, files } = exploreConcept(root, prototype, name);
    return { made: slug, files };
  },
};

const isTitle = (v: unknown) => typeof v === 'string' && v.length <= 200;

/** What a request asks to have done, or null when it is nothing the app asks. */
export function readConceptDo(body: string): ConceptDo | null {
  let ask: Record<string, unknown> | null;
  try {
    ask = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof ask !== 'object' || ask === null || !isPrototypeSlug(ask.prototype)) return null;
  const { do: what, name, title, from } = ask;
  if (typeof what !== 'string' || !Object.hasOwn(DOES, what)) return null;
  const fits =
    (what === 'list' || isConceptName(name)) &&
    (!['make', 'rename'].includes(what) || isTitle(title)) &&
    (from === undefined || isConceptName(from));
  return fits ? (ask as unknown as ConceptDo) : null;
}

/** Does it, or says in words why not. */
export function doConcept(root: string, ask: ConceptDo): ConceptDone {
  try {
    const { files = [], made } = (DOES[ask.do] as (root: string, ask: ConceptDo) => Did)(root, ask);
    return { ok: true, concepts: conceptsOf(root, ask.prototype), files, ...(made ? { made } : {}) };
  } catch (error) {
    if (error instanceof ConceptRefused) return { ok: false, error: error.message };
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
