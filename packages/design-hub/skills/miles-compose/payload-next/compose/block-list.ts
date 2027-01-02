import type {
  Block,
  CollectionConfig,
  Condition,
  Field,
  FieldAffectingData,
  SanitizedConfig,
  TabAsField,
} from 'payload'
import type { FieldKind, ListedBlock, ListedCollection, ListedField, Rule, SiteList } from './types'

/**
 * The website's blocks and pages as plain data, read from the Payload config
 * the CMS itself runs on, so the list can never be out of date.
 */

/** A field with the path to its value, and the tab or collapsible it is under. */
type NamedField = Exclude<FieldAffectingData, TabAsField>
type Placed = { field: NamedField; group?: string; path: string; prefix: string }

const KINDS: Partial<Record<Field['type'], FieldKind>> = {
  array: 'items',
  blocks: 'blocks',
  checkbox: 'check',
  email: 'text',
  number: 'number',
  radio: 'select',
  relationship: 'relation',
  richText: 'rich',
  select: 'select',
  text: 'text',
  textarea: 'area',
  upload: 'media',
}

const words = (label: unknown): string | undefined => {
  if (typeof label === 'string') return label
  // A label in several languages: the first one.
  const first = label && typeof label === 'object' ? Object.values(label)[0] : undefined
  return typeof first === 'string' ? first : undefined
}

/** Payload's own fallback label: `contentPosition` reads "Content Position". */
const toWords = (name: string) =>
  name
    .replace(/([A-Z])/g, ' $1')
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())

/** Every field that holds data, with what only lays out the editor taken away. */
const place = (fields: Field[], group?: string, prefix = ''): Placed[] =>
  fields.flatMap((field): Placed[] => {
    if (field.type === 'ui') return []
    if (field.type === 'row') return place(field.fields, group, prefix)
    if (field.type === 'collapsible') {
      return place(field.fields, words(field.label) ?? group, prefix)
    }
    if (field.type === 'tabs') {
      return field.tabs.flatMap((tab) => {
        const named = 'name' in tab && tab.name ? `${prefix}${tab.name}.` : prefix
        return place(tab.fields, words(tab.label) ?? group, named)
      })
    }
    if (field.type === 'group') {
      const named = 'name' in field && field.name ? `${prefix}${field.name}.` : prefix
      const label =
        words(field.label) ?? ('name' in field && field.name ? toWords(field.name) : group)
      return place(field.fields, label, named)
    }
    return [{ field, group, path: prefix + field.name, prefix }]
  })

const isVirtual = (field: Field) => 'virtual' in field && Boolean(field.virtual)
const isMany = (field: Field) => 'hasMany' in field && Boolean(field.hasMany)

const kindOf = (field: Field): FieldKind | null => {
  const single = !('relationTo' in field) || typeof field.relationTo === 'string'
  if (!single) return null
  if (isMany(field) && field.type !== 'relationship') return null
  return KINDS[field.type] ?? null
}

const optionsOf = (field: Field) =>
  'options' in field && Array.isArray(field.options)
    ? field.options.map((option) =>
        typeof option === 'string'
          ? { label: toWords(option), value: option }
          : { label: words(option.label) ?? option.value, value: option.value },
      )
    : []

/** A literal default, or what a default function returns with no request. */
const defaultOf = (field: Field): unknown => {
  const value = 'defaultValue' in field ? field.defaultValue : undefined
  if (typeof value !== 'function') return value
  try {
    const result = (value as (args: object) => unknown)({})
    return result instanceof Promise ? undefined : result
  } catch {
    return undefined
  }
}

/** Every value someone can give a choice; an unset one is `undefined`. */
const reachable = (field: Field): unknown[] => {
  if (field.type === 'checkbox') return [true, false]
  const values: unknown[] = optionsOf(field).map(({ value }) => value)
  return values.length && defaultOf(field) === undefined ? [undefined, ...values] : values
}

const combinations = (lists: unknown[][]): unknown[][] =>
  lists.reduce<unknown[][]>(
    (rows, list) => rows.flatMap((row) => list.map((value) => [...row, value])),
    [[]],
  )

const COMBINATIONS_MOST = 4096

/**
 * A condition is a function, which cannot cross to another window. It reads few
 * siblings, so watch which ones it reads and try every combination of those. A
 * condition that needs something else (the user, the whole document) gets no
 * rule: its field always shows.
 */
const ruleOf = (condition: Condition, beside: Placed[], prefix: string): Rule | undefined => {
  const byName = new Map(beside.map(({ field }) => [field.name, field]))
  const read = new Set<string>()
  const test = (row: Record<string, unknown>) => {
    const data = new Proxy(row, {
      get: (target, key) => {
        const sibling = byName.get(String(key))
        // A virtual checkbox says "there is copy here", which the composer's own field shows.
        if (sibling && isVirtual(sibling)) return true
        if (sibling && reachable(sibling).length > 0) read.add(sibling.name)
        return target[String(key)]
      },
    })
    const context = { blockData: data, operation: 'update', path: [], user: null }
    return Boolean(condition(data, data, context as unknown as Parameters<Condition>[2]))
  }
  try {
    for (;;) {
      const fields = [...read]
      const tried = combinations(fields.map((name) => reachable(byName.get(name) as Field)))
      if (tried.length > COMBINATIONS_MOST) return undefined
      const pass = tried.filter((row) =>
        test(Object.fromEntries(fields.map((name, i) => [name, row[i]]))),
      )
      if (read.size > fields.length) continue
      if (pass.length === tried.length || pass.length === 0) return undefined
      return {
        fields: fields.map((name) => prefix + name),
        // `undefined` does not survive a message; an unset choice travels as null.
        pass: pass.map((row) => row.map((value) => value ?? null)),
      }
    }
  } catch {
    return undefined
  }
}

/** A field whose condition reads its own path to hide inside another block, as a surface option does. */
const hiddenInside = (condition: Condition, name: string) => {
  const at = (path: (number | string)[]) =>
    condition({}, {}, { path } as unknown as Parameters<Condition>[2])
  try {
    return Boolean(at([name])) && !at(['layout', 0, 'blocks', 0, name])
  } catch {
    return false
  }
}

const number = (value: unknown) => (typeof value === 'number' ? value : undefined)

const listed = (placed: Placed, all: Placed[], config: SanitizedConfig): ListedField => {
  const { field, group, path, prefix } = placed
  const condition = field.admin?.condition as Condition | undefined
  const beside = all.filter((other) => other.prefix === prefix)
  const out: ListedField = {
    name: path,
    label: words(field.label) ?? toWords(field.name),
    kind: kindOf(field),
    group,
    def: defaultOf(field),
    hint: words(field.admin && 'description' in field.admin ? field.admin.description : undefined),
    req: 'required' in field && Boolean(field.required),
    when: condition && ruleOf(condition, beside, prefix),
    topOnly: (condition && hiddenInside(condition, field.name)) || undefined,
    virtual: isVirtual(field) || undefined,
    many: isMany(field) || undefined,
  }
  if ('relationTo' in field && typeof field.relationTo === 'string') out.to = field.relationTo
  if (field.type === 'select' || field.type === 'radio') out.options = optionsOf(field)
  if (field.type === 'number') {
    out.min = number(field.min)
    out.max = number(field.max)
  }
  if (field.type === 'array') {
    out.min = number(field.minRows)
    out.max = number(field.maxRows)
    out.one = (words(field.labels?.singular) ?? 'item').toLowerCase()
    out.fields = listFields(field.fields, config)
  }
  if (field.type === 'blocks') out.types = blocksIn(field, config).map((block) => block.slug)
  return out
}

/** What Payload keeps for itself, and a block's name, which the composer has a field for. */
const OWN = /^(_.*|id|blockName|createdAt|updatedAt|deletedAt)$/

/** What an editor sees, and the virtual fields, which only have to be known to be left out. */
const listFields = (fields: Field[], config: SanitizedConfig): ListedField[] => {
  const all = place(fields)
  return all
    .filter(({ field }) => !OWN.test(field.name))
    .filter(({ field }) => isVirtual(field) || !(field.admin?.hidden || field.admin?.disabled))
    .map((placed) => listed(placed, all, config))
}

type BlocksField = Extract<Field, { type: 'blocks' }>
/** A blocks field holds its blocks, or names ones the config keeps once. */
const blocksIn = (field: BlocksField, config: SanitizedConfig): Block[] => {
  const named = (field as { blockReferences?: (Block | string)[] }).blockReferences
  if (!named) return field.blocks
  const shared = (config.blocks ?? []) as Block[]
  return named.flatMap((block) =>
    typeof block === 'string' ? shared.filter(({ slug }) => slug === block) : [block],
  )
}

/** Each block a page can hold, and each one those can hold. */
const collect = (fields: Field[], config: SanitizedConfig, found: Map<string, Block>) => {
  for (const { field } of place(fields)) {
    if (field.type !== 'blocks') continue
    for (const block of blocksIn(field, config)) {
      if (found.has(block.slug)) continue
      found.set(block.slug, block)
      collect(block.fields, config, found)
    }
  }
}

const listCollection = (
  collection: CollectionConfig,
  config: SanitizedConfig,
): ListedCollection | null => {
  const fields = listFields(collection.fields, config)
  const layout = fields.find(({ kind }) => kind === 'blocks')?.name
  if (!layout) return null
  return {
    slug: collection.slug,
    label: words(collection.labels?.plural) ?? toWords(collection.slug),
    title: collection.admin?.useAsTitle ?? 'title',
    layout,
    fields,
  }
}

export const siteList = (config: SanitizedConfig, slugs: readonly string[]): SiteList => {
  const collections = config.collections.filter(({ slug }) => slugs.includes(slug))
  const blocks = new Map<string, Block>()
  for (const { fields } of collections) collect(fields, config, blocks)
  const list: SiteList = {
    collections: collections.flatMap(
      (collection) => listCollection(collection as unknown as CollectionConfig, config) ?? [],
    ),
    blocks: [...blocks.values()].map(
      (block): ListedBlock => ({
        slug: block.slug,
        label: words(block.labels?.singular) ?? toWords(block.slug),
        group: words(block.admin?.group) ?? 'Blocks',
        fields: listFields(block.fields, config),
      }),
    ),
  }
  // Labels may hold React elements and defaults anything: only what is plain data goes on.
  return JSON.parse(JSON.stringify(list))
}
