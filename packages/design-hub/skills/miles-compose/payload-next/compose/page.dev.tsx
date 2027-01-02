import configPromise from '@payload-config'
import { notFound } from 'next/navigation'
import { siteList } from './block-list'
import { Canvas } from './Canvas'
import { CHROME, COLLECTIONS, MEDIA } from './site'

export const metadata = { title: 'compose', robots: { index: false, follow: false } }

type Args = { searchParams: Promise<{ preview?: string }> }

/** The page the composer window shows in its frame. It exists only under `next dev`. */
export default async function ComposePage({ searchParams }: Args) {
  if (process.env.NODE_ENV !== 'development') notFound()
  const { preview } = await searchParams
  const composing = preview === undefined
  return (
    <>
      {composing && CHROME && <style>{`${CHROME} { display: none !important; }`}</style>}
      <Canvas
        list={siteList(await configPromise, COLLECTIONS)}
        media={MEDIA}
        preview={!composing}
      />
    </>
  )
}
