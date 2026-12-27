/// <reference types="node" />
// The build of one presentation for its own link (core/review/decks.ts):
// the deck, and the prototypes on its slides, with nothing else of the
// project in it, not even their names. `share` builds it into the project's
// build, in a folder the gate opens to whoever has the link. A file in the
// deck's `media/` that no slide shows stays out.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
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

function linkSource({ slug, title, pages }: Linked): string {
  const loads = Object.entries(pages).map(
    ([page, file]) => `  ${JSON.stringify(page)}: () => import(${JSON.stringify(file)}),`,
  );
  return `export const deck = ${JSON.stringify({ slug, title })};\nexport const pages = {\n${loads.join('\n')}\n};\n`;
}

/** Where a file really is, in the letter case it has on disk (`real` in boundary.ts says why), or the path itself for none. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** The pattern a deck's page reads its media with (templates/deck/index.tsx). */
const EVERY_MEDIA = /(['"`])\.\/media\/\*\1/;

/** That pattern for these files alone, so the page does not even name the others. */
const onlyMedia = (names: string[]) =>
  JSON.stringify(names.map((name) => `./media/${name.replace(/[\\()[\]{}!*?+@]/g, '\\$&')}`));

/**
 * The files in the deck's `media/` that no slide shows, each where it really
 * is: the project, the folder or the file may be a symlink, and the build
 * names every file by its real path. A file a slide shows too, by another
 * name, is not one.
 */
function unusedMedia(root: string, { slug, media }: Linked): Set<string> {
  const dir = join(root, 'prototypes', slug, 'media');
  if (!existsSync(dir)) return new Set();
  const shown = new Set(media.map((name) => real(join(dir, name))));
  const all = readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => real(join(dir, name)));
  return new Set(all.filter((file) => !shown.has(file)));
}

function deckLink(root: string, linked: Linked): Plugin {
  const page = real(linked.pages[linked.slug]);
  const unused = unusedMedia(root, linked);
  return {
    name: 'design-hub-deck-link',
    enforce: 'pre',
    resolveId: (id) => (id === LINK_ID ? `\0${LINK_ID}` : null),
    load: (id) => (id === `\0${LINK_ID}` ? linkSource(linked) : null),
    transform: (code, id) =>
      real(id) === page
        ? { code: code.replace(EVERY_MEDIA, () => onlyMedia(linked.media)), map: null }
        : null,
    // A page that reads its media another way still sends none that no slide shows.
    generateBundle(_, bundle) {
      const left = (file: string) => unused.has(real(join(SHELL, 'link', file)));
      for (const [name, file] of Object.entries(bundle))
        if (file.type === 'asset' && file.originalFileNames.length && file.originalFileNames.every(left))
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
