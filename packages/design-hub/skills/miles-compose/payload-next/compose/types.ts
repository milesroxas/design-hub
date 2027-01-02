/**
 * What the composer window and this page tell each other, as plain data. The
 * composer has the same types in its own copy; change neither alone.
 */
export type Rule = { fields: string[]; pass: unknown[][] }

export type FieldKind =
  | 'text'
  | 'area'
  | 'rich'
  | 'number'
  | 'media'
  | 'select'
  | 'check'
  | 'items'
  | 'relation'
  | 'blocks'

export type ListedField = {
  /** A path: a field in a group is `hero.media`. */
  name: string
  label: string
  /** Null for a field the composer keeps as it is. */
  kind: FieldKind | null
  group?: string
  options?: { label: string; value: string }[]
  def?: unknown
  hint?: string
  req?: boolean
  min?: number
  max?: number
  one?: string
  fields?: ListedField[]
  when?: Rule
  topOnly?: boolean
  virtual?: boolean
  to?: string
  many?: boolean
  types?: string[]
}

export type ListedBlock = { slug: string; label: string; group: string; fields: ListedField[] }
export type ListedCollection = {
  slug: string
  label: string
  title: string
  layout: string
  fields: ListedField[]
}
export type SiteList = { collections: ListedCollection[]; blocks: ListedBlock[] }

export type DocId = number | string
export type PageItem = { collection: string; id: DocId; title: string; draft: boolean }
export type Option = { id: DocId; title: string }
export type MediaItem = {
  id: DocId
  name: string
  src: string
  kind: 'image' | 'video'
  alt?: string
  w?: number
  h?: number
  poster?: string
}

export type Data = Record<string, unknown>
export type Spot = {
  id: string | null
  edge: 'top' | 'bottom' | 'in'
  picture?: { index: number; of: number }
}

export type PageMessage = {
  type: 'page'
  version: number
  collection: string
  id: DocId | null
  data: Data
}
export type FileMessage = {
  type: 'file'
  name: string
  blob: Blob
  w?: number
  h?: number
  alt?: string
}
export type OverMessage = {
  type: 'over'
  x: number
  y: number
  what: 'block' | 'media'
  into: string[]
}
export type AskMessage =
  | { type: 'ask'; ticket: number; what: 'pages'; with: object }
  | { type: 'ask'; ticket: number; what: 'page'; with: { collection: string; id: DocId } }
  | { type: 'ask'; ticket: number; what: 'media'; with: { query: string; page: number } }
  | { type: 'ask'; ticket: number; what: 'mediaById'; with: { ids: DocId[] } }
  | { type: 'ask'; ticket: number; what: 'options'; with: { collection: string } }

export type FromComposer =
  | { type: 'hello' }
  | PageMessage
  | FileMessage
  | { type: 'select'; id: string | null }
  | OverMessage
  | { type: 'out' }
  | AskMessage

/** The id the page's own fields are selected by: everything that is no block. */
export const PAGE = 'page'
