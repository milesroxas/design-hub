import type { ReactNode } from 'react'
import { RenderBlocks } from '@/blocks/RenderBlocks'
import { RenderHero } from '@/heros/RenderHero'
import type { Media, Page } from '@/payload-types'
import type { Data, MediaItem } from './types'

/**
 * What the composer needs to know about this website. Everything else in this
 * folder is the same on every Payload site; edit only this file and marks.ts.
 */

/** The collections whose documents are composed from blocks. */
export const COLLECTIONS = ['pages'] as const

/** The collection that holds pictures and videos. */
export const MEDIA = 'media' as const

/**
 * A selector for what floats over the page, such as a header or a cookie
 * notice: hidden while composing, so it covers no block. Preview shows it.
 */
export const CHROME = ''

/** One media document for the composer's Media tab. `src` is a small version when there is one. */
export const mediaItem = (media: Media): MediaItem => ({
  id: media.id,
  name: media.filename ?? String(media.id),
  src: media.thumbnailURL || media.url || '',
  kind: media.mimeType?.startsWith('video') ? 'video' : 'image',
  alt: media.alt ?? undefined,
  w: media.width ?? undefined,
  h: media.height ?? undefined,
})

/**
 * The document as its own route draws it: the same components, in the same
 * order, inside the same wrappers. `data-compose-layout` goes on the element
 * whose children are the blocks.
 */
export const renderPage = (_collection: string, doc: Data): ReactNode => {
  const page = doc as unknown as Page
  return (
    <article className="pt-16 pb-24">
      <RenderHero {...page.hero} />
      <div data-compose-layout>
        <RenderBlocks blocks={page.layout} />
      </div>
    </article>
  )
}
