// From words clicked on the page to the field that holds them.
import { type Data, getPath } from './paths.ts';
import type { ListedField } from './protocol.ts';
import { plainText, type Rich } from './rich.ts';
import { isShown } from './site.ts';

type Held = { path: string; text: string };
const COPY: ListedField['kind'][] = ['text', 'area', 'rich'];
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

const heldWords = (fields: ListedField[], data: Data, nested = false): Held[] =>
  fields
    .filter((f) => isShown(f, data, nested))
    .flatMap((f) => {
      const value = getPath(data, f.name);
      if (COPY.includes(f.kind)) {
        const text = f.kind === 'rich' ? plainText(value as Rich) : tidy(String(value ?? ''));
        return text ? [{ path: f.name, text }] : [];
      }
      if (f.kind !== 'items') return [];
      return ((value as Data[]) ?? []).flatMap((row, i) =>
        heldWords(f.fields ?? [], row).map((h) => ({ ...h, path: `${f.name}.${i}.${h.path}` })),
      );
    });

/**
 * The path of the field that holds these words, or null. `words` is what each
 * element around the click reads, the closest first. A field that says exactly
 * that wins; then one the words are a part of, such as a paragraph of several.
 */
export function pathOfWords(
  fields: ListedField[],
  data: Data,
  words: string[],
  nested = false,
): string | null {
  const held = heldWords(fields, data, nested);
  const asked = words.map(tidy).filter(Boolean);
  for (const word of asked) {
    const same = held.find((h) => h.text === word);
    if (same) return same.path;
  }
  for (const word of asked) {
    const part = word.length > 2 && held.find((h) => h.text.includes(word));
    if (part) return part.path;
  }
  return null;
}
