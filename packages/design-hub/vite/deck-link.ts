/// <reference types="node" />
// The build of one presentation for its own link (core/review/decks.ts):
// the deck, and the prototypes on its slides, with nothing else of the
// project in it, not even their names. `share` builds it into the project's
// build, in a folder the gate opens to whoever has the link. A file in the
// deck's `media/` that no slide shows stays out.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig, type Plugin } from 'vite';
import { readMeta } from '../core/catalog.ts';
import { mediaOf, prototypesOf, readDeck } from '../core/deck.ts';
import { deckPath, isPrototypeSlug } from '../core/prototype.ts';
import { PACKAGE_KIT, SHELL } from '../server/paths.ts';
import { kitResolver } from './kit.ts';

const LINK_ID = 'virtual:design-hub/deck-link';

type Linked = { slug: string; title: string; media: string[]; pages: Record<string, string> };

/** The presentation in `prototypes/<slug>/`, or null when there is none to build. */
export function linkedDeck(root: string, slug: string): Linked | null {
  const at = (of: string, file: string) => join(root, 'prototypes', of, file);
  if (!isPrototypeSlug(slug) || !existsSync(at(slug, 'deck.json'))) return null;
  const read = readDeck(JSON.parse(readFileSync(at(slug, 'deck.json'), 'utf8')));
  if ('problems' in read) return null;
  const shown = [slug, ...prototypesOf(read.deck)].filter((p) => existsSync(at(p, 'index.tsx')));
  return {
    slug,
    title: readMeta(slug, readFileSync(at(slug, 'README.md'), 'utf8')).title,
    media: mediaOf(read.deck),
    pages: Object.fromEntries(shown.map((p) => [p, at(p, 'index.tsx')])),
  };
}

export function linkSource({ slug, title, pages }: Linked): string {
  const loads = Object.entries(pages).map(
    ([page, file]) => `  ${JSON.stringify(page)}: () => import(${JSON.stringify(file)}),`,
  );
  return `export const deck = ${JSON.stringify({ slug, title })};\nexport const pages = {\n${loads.join('\n')}\n};\n`;
}

function deckLink(root: string, linked: Linked): Plugin {
  const media = join(root, 'prototypes', linked.slug, 'media');
  return {
    name: 'design-hub-deck-link',
    resolveId: (id) => (id === LINK_ID ? `\0${LINK_ID}` : null),
    load: (id) => (id === `\0${LINK_ID}` ? linkSource(linked) : null),
    generateBundle(_, bundle) {
      const unused = (file: string) =>
        dirname(join(SHELL, 'link', file)) === media && !linked.media.includes(basename(file));
      for (const [name, file] of Object.entries(bundle))
        if (file.type === 'asset' && file.originalFileNames.length && file.originalFileNames.every(unused))
          delete bundle[name];
    },
  };
}

/** Builds the presentation for the link of `token` into `outDir`. False when the project no longer has it. */
export async function buildDeckLink(options: {
  root: string;
  slug: string;
  token: string;
  outDir: string;
}): Promise<boolean> {
  const { root, slug, token, outDir } = options;
  const linked = linkedDeck(root, slug);
  if (!linked) return false;
  const config: InlineConfig = {
    configFile: false,
    base: deckPath(token),
    root: join(SHELL, 'link'),
    publicDir: false,
    envDir: root,
    cacheDir: join(root, 'node_modules', '.vite'),
    logLevel: 'warn',
    plugins: [react(), kitResolver(join(root, 'kit'), PACKAGE_KIT), deckLink(root, linked)],
    resolve: { dedupe: ['react', 'react-dom'] },
    // A file no slide shows is left out by its name, so none goes inside the code.
    build: { outDir, emptyOutDir: true, assetsInlineLimit: 0 },
  };
  await build(config);
  return true;
}
