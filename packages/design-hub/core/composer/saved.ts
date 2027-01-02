// A composition as the project keeps it: one page, every take of it, in
// `prototypes/<slug>/compositions/<key>.json`, with the files added to it
// beside them in `files/`. The composer's page saves as someone works, through
// the dev server (vite/composer.ts); a build has neither.
import type { Data } from './paths.ts';
import type { Media, PageId } from './protocol.ts';

export const COMPOSER_PATH = '/_dh/composer';

/** One arrangement of the page, and the page as the CMS had it when this one was started; null for a new page. */
export type Take = { id: string; name: string; data: Data; base: Data | null };
/** What is known of a file added here; its bytes are in `files/`. */
export type Added = Pick<Media, 'kind' | 'alt' | 'w' | 'h'>;
export type Composition = {
  format: 'composer/1';
  page: { collection: string; id: PageId | null; title: string };
  takes: Take[];
  active: string;
  files: Record<string, Added>;
};
export type Saved = Composition['page'] & { key: string; at: number };

const KEY = /^[a-z0-9][a-z0-9-]{0,120}$/;
export const isKey = (key: unknown): key is string => typeof key === 'string' && KEY.test(key);

const kebab = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The file a page's composition is kept in. `fresh` tells new pages apart. */
export const keyOf = (collection: string, id: PageId | null, fresh: string) =>
  kebab(`${collection}-${id ?? `new-${fresh}`}`);

const FILE = /^[a-z0-9][a-z0-9.-]{0,120}\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mov)$/;
export const isFileName = (name: unknown): name is string => typeof name === 'string' && FILE.test(name);

/** `Tour (final).MP4` as the project keeps it, `tour-final.mp4`, with a number when `taken` has the name; null for no picture or video. */
export function fileName(name: string, taken: ReadonlySet<string>): string | null {
  const dot = name.lastIndexOf('.');
  const end = name.slice(dot).toLowerCase();
  const stem = (dot > 0 && kebab(name.slice(0, dot)).slice(0, 100)) || 'media';
  for (let n = 1; ; n++) {
    const next = `${stem}${n > 1 ? `-${n}` : ''}${end}`;
    if (!isFileName(next)) return null;
    if (!taken.has(next)) return next;
  }
}

/** A composition read from disk, or null for anything else. */
export function readComposition(text: string): Composition | null {
  try {
    const value = JSON.parse(text) as Composition | null;
    const whole =
      value?.format === 'composer/1' &&
      typeof value.page?.collection === 'string' &&
      Array.isArray(value.takes) &&
      value.takes.length > 0 &&
      value.takes.every((t) => typeof t?.id === 'string' && typeof t.data === 'object' && t.data !== null);
    return whole ? { ...value, files: value.files ?? {} } : null;
  } catch {
    return null;
  }
}
