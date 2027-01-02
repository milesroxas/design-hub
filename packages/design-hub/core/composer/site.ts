// The website's own list of blocks, and what the composer works out from it:
// what a block is called, what it holds, what it still needs, how it swaps
// for another. Nothing here knows any one website's blocks.
import { type Data, getPath, newId, setPath } from './paths.ts';
import type { ListedBlock, ListedCollection, ListedField, PageId, SiteList } from './protocol.ts';
import { isBlank, type Rich, toMarkdown } from './rich.ts';

export type Block = { id: string; blockType: string; blockName?: string | null; [field: string]: any };
/** A file added here, which the CMS does not hold yet. */
export type NewFile = { file: string };
export type MediaRef = PageId | NewFile | null | undefined;
export const isNewFile = (ref: unknown): ref is NewFile =>
  typeof ref === 'object' && ref !== null && typeof (ref as NewFile).file === 'string';

/** The field of a block that lists things, and the parts of one row. */
type List = { field: ListedField; title?: string; text?: string; media?: string; deep?: ListedField };
export type Spec = ListedBlock & {
  /** The field that holds other blocks. */
  holds?: ListedField;
  heading?: string;
  body?: ListedField;
  medias: string[];
  list?: List;
};

export type Site = { collections: ListedCollection[]; specs: Map<string, Spec> };

const firstOf = (fields: ListedField[], ...kinds: ListedField['kind'][]) => {
  for (const kind of kinds) {
    const hit = fields.find((f) => f.kind === kind);
    if (hit) return hit;
  }
};
const HEADING = /^(heading|title|headline)$/;

function listOf(field: ListedField | undefined): List | undefined {
  if (!field) return undefined;
  const inner = field.fields ?? [];
  const title = firstOf(inner, 'text');
  return {
    field,
    title: title?.name,
    text: firstOf(
      inner.filter((f) => f !== title),
      'area',
      'rich',
      'text',
    )?.name,
    media: firstOf(inner, 'media')?.name,
    deep: inner.find((f) => f.kind === 'items' && f.fields?.some((x) => x.kind === 'media')),
  };
}

function specFrom(block: ListedBlock): Spec {
  const fields = block.fields.filter((f) => !f.virtual);
  const heading = fields.find((f) => (f.kind === 'text' || f.kind === 'area') && HEADING.test(f.name));
  return {
    ...block,
    fields,
    holds: firstOf(fields, 'blocks'),
    heading: heading?.name,
    body: firstOf(
      fields.filter((f) => f !== heading),
      'rich',
      'area',
    ),
    medias: fields.filter((f) => f.kind === 'media').map((f) => f.name),
    list: listOf(firstOf(fields, 'items')),
  };
}

export const siteFrom = ({ collections, blocks }: SiteList): Site => ({
  collections,
  specs: new Map(blocks.map((b) => [b.slug, specFrom(b)])),
});

export const collectionOf = (site: Site, slug: string) => site.collections.find((c) => c.slug === slug);
export const layoutField = (collection: ListedCollection) =>
  collection.fields.find((f) => f.name === collection.layout);

/** The blocks inside this one; undefined for a block that holds none. */
export function kidsOf(site: Site, b: Block): Block[] | undefined {
  const holds = site.specs.get(b.blockType)?.holds;
  return holds && ((getPath(b, holds.name) as Block[] | null) ?? []);
}

export const labelOf = (site: Site, b: Block) => site.specs.get(b.blockType)?.label ?? b.blockType;

/** What a person would call the block: its name in the CMS, its heading, then the first words in it. */
export function nameOf(site: Site, b: Block): string {
  const spec = site.specs.get(b.blockType);
  const at = (path?: string) => (path ? getPath(b, path) : '');
  const copy = b.blockName || at(spec?.heading) || toMarkdown(at(spec?.body?.name) as Rich);
  return String(copy || '')
    .replace(/[#*`]/g, '')
    .trim()
    .slice(0, 80);
}

/** Whether the CMS shows this field, given the values beside it. */
export function isShown(field: ListedField, beside: Data, nested = false): boolean {
  if (field.topOnly && nested) return false;
  const rule = field.when;
  if (!rule) return true;
  const now = rule.fields.map((name) => getPath(beside, name) ?? null);
  return rule.pass.some((row) => row.every((value, i) => value === now[i]));
}

const emptyValue = (field: ListedField): unknown => {
  if (field.kind === 'items') return Array.from({ length: field.min ?? 0 }, () => blankRow(field));
  if (field.kind === 'blocks') return [];
  return field.def ?? null;
};
const blankFields = (fields: ListedField[]): Data =>
  fields
    .filter((f) => !f.virtual && (f.kind !== null || f.def !== undefined))
    .reduce<Data>((data, f) => setPath(data, f.name, emptyValue(f)), {});

export const blankRow = (field: ListedField): Data => ({ id: newId(), ...blankFields(field.fields ?? []) });
/** A saved page always has a title, so the website may count on one. */
export const blankPage = ({ fields, title }: ListedCollection): Data => {
  const data = blankFields(fields);
  return fields.some((f) => f.name === title && f.kind === 'text') ? setPath(data, title, 'Untitled') : data;
};
export const newBlock = (site: Site, blockType: string): Block => ({
  id: newId(),
  blockType,
  ...blankFields(site.specs.get(blockType)?.fields ?? []),
});

// ---- Swapping. A block gives up its parts, the next one takes what it has a place for, and the rest is kept.

type Row = { title?: unknown; text?: unknown; media?: MediaRef };
export type Parts = {
  words: Record<string, unknown>;
  heading?: unknown;
  body?: Rich;
  medias: MediaRef[];
  rows: Row[];
};

const WORDS: ListedField['kind'][] = ['text', 'area'];
const filled = (value: unknown) => (isBlank(value) ? undefined : value);

function rowsOf(b: Block, list: List | undefined): { rows: Row[]; deep: MediaRef[] } {
  const source: Data[] = (list && getPath(b, list.field.name)) ?? [];
  const inner = list?.deep;
  const media = inner?.fields?.find((f) => f.kind === 'media')?.name;
  const deep = (row: Data): MediaRef[] =>
    inner && media ? ((getPath(row, inner.name) as Data[]) ?? []).map((r) => r[media]) : [];
  return {
    rows: source
      .map((row) => ({
        title: list?.title && filled(getPath(row, list.title)),
        text: list?.text && filled(getPath(row, list.text)),
        media: list?.media ? getPath(row, list.media) : deep(row)[0],
      }))
      .filter((r) => r.title || r.text || r.media != null),
    deep: source.flatMap(deep),
  };
}

function partsOf(b: Block, spec: Spec): Parts {
  const { rows, deep } = rowsOf(b, spec.list);
  const words = spec.fields
    .filter((f) => WORDS.includes(f.kind) && f.name !== spec.heading && f !== spec.body)
    .map((f) => [f.name, filled(getPath(b, f.name))] as const)
    .filter(([, value]) => value !== undefined);
  return {
    words: Object.fromEntries(words),
    heading: spec.heading && filled(getPath(b, spec.heading)),
    body: spec.body && (filled(getPath(b, spec.body.name)) as Rich),
    medias: [
      ...spec.medias.map((name) => getPath(b, name) as MediaRef),
      ...(deep.length ? deep : rows.map((r) => r.media)),
    ].filter((m) => m != null),
    rows,
  };
}

const sameRef = (a: MediaRef, b: MediaRef) => JSON.stringify(a) === JSON.stringify(b);

const withKept = (own: Parts, kept?: Parts): Parts =>
  kept
    ? {
        words: { ...kept.words, ...own.words },
        heading: own.heading ?? kept.heading,
        body: own.body ?? kept.body,
        medias: [...own.medias, ...kept.medias.filter((m) => !own.medias.some((n) => sameRef(m, n)))],
        rows: own.rows.length ? own.rows : kept.rows,
      }
    : own;

/** Copy as the field takes it: rich text stays rich in a rich field, and is plain words in any other. */
const copyFor = (field: ListedField | undefined, value: unknown) =>
  field?.kind === 'rich'
    ? value
    : toMarkdown(value as Rich)
        .replace(/[#*`]/g, '')
        .trim();

function filledRow(list: List, row: Row, media: MediaRef): Data {
  let out = blankRow(list.field);
  const put = (name: string | undefined, value: unknown) => {
    const field = list.field.fields?.find((f) => f.name === name);
    if (name && value != null)
      out = setPath(out, name, field?.kind === 'media' ? value : copyFor(field, value));
  };
  put(list.title, row.title);
  put(list.text, row.text);
  put(list.media, row.media ?? media);
  const inner = list.deep?.fields?.find((f) => f.kind === 'media');
  if (list.deep && inner && row.media != null)
    out = setPath(out, list.deep.name, [setPath(blankRow(list.deep), inner.name, row.media)]);
  return out;
}

function filledRows(list: List, parts: Parts): Data[] {
  const pictures = list.media ? parts.medias.map((media): Row => ({ media })) : [];
  const rows = (parts.rows.length ? parts.rows : pictures).slice(0, list.field.max);
  const out = rows.map((row, i) => filledRow(list, row, parts.medias[i]));
  while (out.length < (list.field.min ?? 0)) out.push(blankRow(list.field));
  return out;
}

/** Sets what a hidden field depends on, so what was put in it shows. */
function shown(b: Block, field: ListedField): Block {
  const row = field.when?.pass[0];
  if (!row || isShown(field, b, true)) return b;
  return row.reduce<Block>((next, value, i) => setPath(next, field.when?.fields[i] ?? '', value), b);
}

const CHOICES: ListedField['kind'][] = ['select', 'check'];
/** A choice both blocks offer under one name carries over, when the next one has that option. */
function withChoices(next: Block, b: Block, from: Spec, to: Spec): Block {
  const was = new Set(from.fields.filter((f) => CHOICES.includes(f.kind)).map((f) => f.name));
  return to.fields
    .filter((f) => CHOICES.includes(f.kind) && was.has(f.name))
    .reduce((out, f) => {
      const value = getPath(b, f.name);
      const fits =
        f.kind === 'check' ? typeof value === 'boolean' : f.options?.some((o) => o.value === value);
      return fits ? setPath(out, f.name, value) : out;
    }, next);
}

/** The next block with the parts it has a place for. */
function withParts(next: Block, to: Spec, { words, heading, body, medias }: Parts): Block {
  const copy = to.fields.filter((f) => WORDS.includes(f.kind)).map((f) => [f.name, words[f.name]] as const);
  const pictures = to.medias.map((name, i) => [name, medias[i] ?? null] as const);
  const all = [...copy, [to.heading, heading], [to.body?.name, body && copyFor(to.body, body)], ...pictures];
  return (all as [string | undefined, unknown][]).reduce(
    (out, [name, value]) => (name && value !== undefined ? setPath(out, name, value) : out),
    next,
  );
}

function withRows(next: Block, to: Spec, parts: Parts): Block {
  if (!to.list) return next;
  const out = setPath(next, to.list.field.name, filledRows(to.list, parts));
  return parts.rows.length && !parts.body ? shown(out, to.list.field) : out;
}

/** The block as another type, and every part of it, so a later swap can bring back what this one has no place for. */
export function swap(site: Site, b: Block, blockType: string, kept?: Parts): { block: Block; parts: Parts } {
  const from = site.specs.get(b.blockType);
  const to = site.specs.get(blockType);
  if (!from || !to) return { block: b, parts: { words: {}, medias: [], rows: [] } };
  const parts = withKept(partsOf(b, from), kept);
  const next = withChoices({ ...newBlock(site, blockType), blockName: b.blockName }, b, from, to);
  return { block: withRows(withParts(next, to, parts), to, parts), parts };
}

// ---- What still stands between a block and the page.

function rowProblems(field: ListedField, rows: Data[]): string[] {
  const out: string[] = [];
  if (rows.length < (field.min ?? 0)) out.push(`${field.label}: at least ${field.min}`);
  if (field.max && rows.length > field.max) out.push(`${field.label}: ${field.max} at most`);
  for (const f of field.fields ?? []) {
    const showing = rows.filter((row) => isShown(f, row));
    if (f.kind === 'items') out.push(...showing.flatMap((row) => rowProblems(f, getPath(row, f.name) ?? [])));
    else if (f.req && f.kind) {
      const empty = showing.filter((row) => isBlank(getPath(row, f.name))).length;
      if (empty) out.push(`${f.label} missing in ${empty} of ${rows.length} ${field.label.toLowerCase()}`);
    }
  }
  return out;
}

export function fieldProblems(fields: ListedField[], data: Data, nested = false): string[] {
  const out = fields
    .filter((f) => f.kind && !f.virtual && isShown(f, data, nested))
    .flatMap((f) => {
      const value = getPath(data, f.name);
      if (f.kind === 'items') return rowProblems(f, value ?? []);
      if (f.kind === 'blocks') return f.req && isBlank(value) ? ['No blocks in it yet'] : [];
      return f.req && isBlank(value) ? [`${f.label} missing`] : [];
    });
  return [...new Set(out)];
}

export const problemsOf = (site: Site, b: Block, nested: boolean): string[] =>
  fieldProblems(site.specs.get(b.blockType)?.fields ?? [], b, nested);
