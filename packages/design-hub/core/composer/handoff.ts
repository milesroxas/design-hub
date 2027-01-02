// What leaves the composer: the page as the CMS takes it, and the same page
// as a table a person or an agent reads.
import { type Data, getPath, newId, setPath } from './paths.ts';
import type { ListedField, Media, PageId } from './protocol.ts';
import { isBlank, type Rich, toLexical, toMarkdown } from './rich.ts';
import {
  type Block,
  fieldProblems,
  isNewFile,
  isShown,
  labelOf,
  type MediaRef,
  nameOf,
  problemsOf,
  type Site,
} from './site.ts';
import { allBlocks, type Tree } from './tree.ts';

/** What the CMS keeps for itself. */
const OWN = new Set(['id', 'createdAt', 'updatedAt', 'deletedAt', '_status']);
const UPLOAD = 'UPLOAD: ';

function without(data: Data, path: string): Data {
  const [key, ...rest] = path.split('.');
  if (!data || !(key in data)) return data;
  if (rest.length) return { ...data, [key]: without(data[key], rest.join('.')) };
  const { [key]: _, ...others } = data;
  return others;
}

type Convert = { site: Site; file: (ref: { file: string }) => unknown };

function fieldValue(field: ListedField, value: unknown, to: Convert): unknown {
  if (field.kind === 'rich') return toLexical(value as Rich, newId);
  if (field.kind === 'media') return isNewFile(value) ? to.file(value) : value;
  if (field.kind === 'items') return (value as Data[]).map((row) => fieldValues(field.fields ?? [], row, to));
  if (field.kind === 'blocks') return (value as Block[]).map((b) => blockValue(b, to));
  return value === '' ? null : value;
}

/** Only the fields someone could have edited are read; everything else goes out as it came in. */
const fieldValues = (fields: ListedField[], data: Data, to: Convert): Data =>
  fields.reduce((out, f) => {
    if (f.virtual) return without(out, f.name);
    const value = getPath(data, f.name);
    return value == null ? out : setPath(out, f.name, fieldValue(f, value, to));
  }, data);

const blockValue = (b: Block, to: Convert): Data =>
  fieldValues(to.site.specs.get(b.blockType)?.fields ?? [], b, to);

const pageValue = ({ site, collection }: Tree, data: Data, file: Convert['file']): Data =>
  fieldValues(collection.fields, data, { site, file });

/** The page as the website draws it. A new file stays a `{ file }`, which the canvas has the bytes of. */
export const drawData = (tree: Tree, data: Data): Data => pageValue(tree, data, (ref) => ref);

/** What the CMS's create or update takes: of a page it has, only the fields that changed since it was read. */
export function cmsData(tree: Tree, data: Data, base: Data | null): Data {
  const read = (from: Data) => pageValue(tree, from, ({ file }) => UPLOAD + file);
  const was = base && read(base);
  return Object.fromEntries(
    Object.entries(read(data)).filter(
      ([key, value]) =>
        !OWN.has(key) &&
        (was ? JSON.stringify(value) !== JSON.stringify(was[key]) : value !== null && value !== undefined),
    ),
  );
}

/** Every picture these fields hold, in the order the fields are in. */
export function mediaPaths(fields: ListedField[], data: Data, nested = false): string[] {
  return fields
    .filter((f) => isShown(f, data, nested))
    .flatMap((f) => {
      if (f.kind === 'media') return [f.name];
      if (f.kind !== 'items') return [];
      const rows: Data[] = getPath(data, f.name) ?? [];
      return rows.flatMap((row, i) =>
        mediaPaths(f.fields ?? [], row).map((path) => `${f.name}.${i}.${path}`),
      );
    });
}

const blockFields = (site: Site, b: Block) => site.specs.get(b.blockType)?.fields ?? [];

const heldMedia = (fields: ListedField[], data: Data, nested: boolean): MediaRef[] =>
  mediaPaths(fields, data, nested)
    .map((path) => getPath(data, path) as MediaRef)
    .filter((ref) => ref != null);

/** Every picture on the page, the CMS's and the new ones. */
export const pageMedia = (tree: Tree, data: Data): MediaRef[] => [
  ...heldMedia(tree.collection.fields, data, false),
  ...allBlocks(tree, data).flatMap(({ block, parent }) =>
    heldMedia(blockFields(tree.site, block), block, parent !== null),
  ),
];

export const uploadsOf = (tree: Tree, data: Data): string[] => [
  ...new Set(
    pageMedia(tree, data)
      .filter(isNewFile)
      .map((ref) => ref.file),
  ),
];

export type Gap = { where: string; what: string };
export function gapsOf(tree: Tree, data: Data): Gap[] {
  const { collection, site } = tree;
  const gap = (where: string) => (what: string) => ({ where, what });
  return [
    ...fieldProblems(collection.fields, data).map(gap(collection.label)),
    ...allBlocks(tree, data).flatMap(({ block, parent }) => {
      const name = nameOf(site, block);
      const where = `${labelOf(site, block)}${name ? `, "${name}"` : ''}`;
      return problemsOf(site, block, parent !== null).map(gap(where));
    }),
  ];
}

const cell = (text: string) =>
  text
    .replace(/\|/g, '\\|')
    .replace(/\s*\n+\s*/g, ' ')
    .trim() || '-';

const CHOICES: ListedField['kind'][] = ['select', 'check', 'number'];
const COPY: ListedField['kind'][] = ['text', 'area', 'rich'];

export type MapContext = {
  take: string;
  id: PageId | null;
  media: (ref: MediaRef) => Media | null;
};

const mediaName = (ref: MediaRef, { media }: MapContext) =>
  isNewFile(ref) ? UPLOAD + ref.file : `${ref} (${media(ref)?.name ?? 'name not read'})`;

/** A block's row: where it is, what it is, the choices that are not the default, its copy and its pictures. */
function row({ site }: Tree, b: Block, depth: number, context: MapContext): string {
  const fields = blockFields(site, b).filter((f) => isShown(f, b, depth > 0));
  const at = (f: ListedField) => getPath(b, f.name);
  const choices = fields
    .filter((f) => CHOICES.includes(f.kind) && at(f) != null && at(f) !== f.def)
    .map((f) => `${f.name}: ${at(f)}`);
  const copy = fields.filter((f) => COPY.includes(f.kind) && !isBlank(at(f))).map((f) => toMarkdown(at(f)));
  const lists = fields
    .filter((f) => f.kind === 'items' && !isBlank(at(f)))
    .map((f) => `${at(f).length} ${f.label.toLowerCase()}`);
  const pictures = heldMedia(blockFields(site, b), b, depth > 0).map((ref) => mediaName(ref, context));
  const cells = [
    `${'> '.repeat(depth)}${labelOf(site, b)} (${b.blockType})`,
    choices.join(', '),
    [...copy, ...lists].join(' / '),
    pictures.join(', '),
  ];
  return `| ${cells.map(cell).join(' | ')} |`;
}

const section = (heading: string, lines: string[]) =>
  lines.length ? `\n## ${heading}\n\n${lines.join('\n')}\n` : '';

/** The page as a table, in page order, with what is still to do under it. */
export function blockMap(tree: Tree, data: Data, context: MapContext): string {
  const { collection } = tree;
  const shownAs = (f: ListedField, value: unknown) =>
    f.kind === 'media'
      ? mediaName(value as MediaRef, context)
      : cell(f.kind === 'rich' ? toMarkdown(value as Rich) : String(value));
  const opening = collection.fields
    .filter((f) => f.kind && f.kind !== 'blocks' && f.kind !== 'items' && !f.virtual)
    .map((f) => [f, getPath(data, f.name)] as const)
    .filter(([, value]) => !isBlank(value) && value !== false)
    .map(([f, value]) => `- ${f.label} (${f.name}): ${shownAs(f, value)}`);
  const depths = new Map<string, number>();
  const rows = allBlocks(tree, data).map(({ block, parent }) => {
    const depth = parent ? (depths.get(parent) ?? 0) + 1 : 0;
    depths.set(block.id, depth);
    return row(tree, block, depth, context);
  });
  const uploads = uploadsOf(tree, data).map((file) => {
    const m = context.media({ file });
    return `- ${file}${m?.w ? `, ${m.w} x ${m.h}` : ''}. Alt: ${m?.alt || 'missing'}`;
  });
  return `# Block map: ${getPath(data, collection.title) || 'Untitled'}

Take ${context.take}. ${context.id == null ? `A new document in ${collection.slug}.` : `Updates ${context.id} in ${collection.slug}.`}
${section('Page', opening)}
## Composition

A > is a block inside the one above it.

| Block | Options that differ from the default | Copy it holds | Media |
| --- | --- | --- | --- |
${rows.join('\n')}
${section('Upload first', uploads)}${section(
  'Still missing',
  gapsOf(tree, data).map((g) => `- ${g.where}: ${g.what}`),
)}`;
}
