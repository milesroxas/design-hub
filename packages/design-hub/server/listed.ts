/// <reference types="node" />
// The studio page's list of a build's prototypes, `_p/index.json`, from the
// project's READMEs: the build writes it (vite/registry.ts) and the dev
// studio answers it fresh (server/dev-studio.ts), so the two never disagree.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { byIndexOrder, isLive, readMeta } from '../core/catalog.ts';
import { isPrototypeSlug, type Listed } from '../core/prototype.ts';

/** The prototype folders with a README, when the caller has not scanned them already. */
const foldersIn = (prototypes: string) =>
  existsSync(prototypes)
    ? readdirSync(prototypes).filter(
        (slug) => isPrototypeSlug(slug) && existsSync(join(prototypes, slug, 'README.md')),
      )
    : [];

/** Each live prototype's slug, title, summary, status and feature, in the index's order, as `index.json` holds them. */
export function indexSource(prototypes: string, slugs: string[] = foldersIn(prototypes)): string {
  const listed: Listed[] = slugs
    .map((slug) => readMeta(slug, readFileSync(join(prototypes, slug, 'README.md'), 'utf8')))
    .filter(isLive)
    .sort(byIndexOrder)
    .map(({ slug, title, summary, status, feature }) => ({ slug, title, summary, status, feature }));
  return `${JSON.stringify(listed)}\n`;
}
