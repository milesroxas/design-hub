'use server'

import configPromise from '@payload-config'
import { notFound } from 'next/navigation'
import { type CollectionSlug, getPayload, type Where } from 'payload'
import { COLLECTIONS, MEDIA, mediaItem, renderPage } from './site'
import type { Data, DocId, MediaItem, Option, PageItem } from './types'

/** Reads the CMS past its access rules, drafts included, so none of it answers outside `next dev`. */
const cms = async () => {
  if (process.env.NODE_ENV !== 'development') notFound()
  return getPayload({ config: configPromise })
}

const composed = (collection: string) => {
  if (!(COLLECTIONS as readonly string[]).includes(collection)) notFound()
  return collection as CollectionSlug
}

type Doc = { id: DocId } & Data

/** Every document, drafts too: each has a row of its own, whatever versions it has. */
const titlesOf = async (collection: CollectionSlug) => {
  const payload = await cms()
  const title = payload.collections[collection].config.admin.useAsTitle ?? 'id'
  const { docs } = await payload.find({
    collection,
    depth: 0,
    pagination: false,
    sort: title === 'id' ? '-createdAt' : title,
  })
  return (docs as unknown as Doc[]).map((doc) => ({
    id: doc.id,
    title: String(doc[title] || 'Untitled'),
    draft: doc._status === 'draft',
  }))
}

export async function listPages(): Promise<PageItem[]> {
  const lists = COLLECTIONS.map(async (collection) =>
    (await titlesOf(composed(collection))).map((page) => ({ ...page, collection })),
  )
  return (await Promise.all(lists)).flat()
}

/** One document as the CMS holds it: the latest draft, and ids for everything it points at. */
export async function readPage({ collection, id }: { collection: string; id: DocId }) {
  const payload = await cms()
  const doc = await payload.findByID({
    collection: composed(collection),
    id,
    depth: 0,
    draft: true,
  })
  return doc as unknown as Data
}

/** What a relationship field can point at. */
export async function listOptions({ collection }: { collection: string }): Promise<Option[]> {
  const payload = await cms()
  if (!(collection in payload.collections)) notFound()
  const docs = await titlesOf(collection as CollectionSlug)
  return docs.map(({ id, title }) => ({ id, title }))
}

const MEDIA_PAGE = 36

export async function searchMedia({ page, query }: { page: number; query: string }) {
  const payload = await cms()
  const words = query.split(/\s+/).filter(Boolean)
  const fields = payload.collections[MEDIA].config.flattenedFields.map(({ name }) => name)
  const searched = ['filename', 'alt'].filter((name) => fields.includes(name))
  const where: Where = {
    and: words.map((word) => ({ or: searched.map((name) => ({ [name]: { like: word } })) })),
  }
  const { docs, totalDocs } = await payload.find({
    collection: MEDIA,
    depth: 0,
    limit: MEDIA_PAGE,
    page,
    sort: '-createdAt',
    where,
  })
  return { items: docs.map(mediaItem), total: totalDocs }
}

export async function readMedia({ ids }: { ids: DocId[] }): Promise<MediaItem[]> {
  const payload = await cms()
  const { docs } = await payload.find({
    collection: MEDIA,
    depth: 0,
    pagination: false,
    where: { id: { in: ids } },
  })
  return docs.map(mediaItem)
}

/** A file the CMS does not hold yet stands where its media would be, as `{ file }`. */
type Lent = { path: (number | string)[]; file: unknown }

const isLent = (value: object): value is { file: object } =>
  'file' in value && typeof value.file === 'object' && value.file !== null && 'url' in value.file

/** Takes the new files out, so Payload looks up only what it has. */
const withoutLent = (value: unknown, path: Lent['path'], lent: Lent[]): unknown => {
  if (Array.isArray(value)) return value.map((item, i) => withoutLent(item, [...path, i], lent))
  if (!value || typeof value !== 'object') return value
  if (isLent(value)) {
    lent.push({ path, file: value.file })
    return null
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withoutLent(item, [...path, key], lent)]),
  )
}

const putBack = (page: Data, { file, path }: Lent) => {
  const last = path[path.length - 1]
  const holder = path
    .slice(0, -1)
    .reduce<Data | undefined>((at, key) => at?.[key] as Data | undefined, page)
  if (holder) holder[last] = file
}

/**
 * A page that is not saved, drawn by the website's own components. `data`
 * skips the document in the database: Payload only fills in what the page
 * points at, and writes nothing. Never `draft: true` here: Payload would draw
 * the draft it holds in place of `data`.
 */
export async function drawPage(collection: string, id: DocId | null, data: Data) {
  const payload = await cms()
  const lent: Lent[] = []
  // A copy, too: React hands back an argument as the caller's own object, its media still ids.
  const own = withoutLent(data, [], lent) as Data
  const page = (await payload.findByID({
    collection: composed(collection),
    data: { ...own, id: id ?? undefined },
    depth: 2,
    id: id ?? -1,
  })) as unknown as Data
  for (const file of lent) putBack(page, file)
  return renderPage(collection, page)
}
