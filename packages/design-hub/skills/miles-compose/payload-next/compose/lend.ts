/**
 * Files added in the composer, which the CMS does not hold yet. Each is given
 * to the website as the media document it will become, with an address like any
 * other upload's, so the website's own components take it. Nothing answers at
 * that address: the element that asks for it is handed the file instead.
 */

export type LentFile = { name: string; blob: Blob; w?: number; h?: number; alt?: string }

const MARK = 'composer-lent-'
const ADDRESS = new RegExp(`${MARK}([a-z0-9.-]+)`)
const urls = new Map<string, string>()

/** The file as its media document. */
export const lend = ({ alt, blob, h, name, w }: LentFile, media: string) => {
  const before = urls.get(name)
  if (before) URL.revokeObjectURL(before)
  urls.set(name, URL.createObjectURL(blob))
  return {
    id: name,
    alt,
    filename: name,
    filesize: blob.size,
    height: h,
    mimeType: blob.type,
    url: `/api/${media}/file/${MARK}${name}`,
    width: w,
  }
}

const ASKING = 'img, source, video'

const hand = (el: Element) => {
  for (const name of ['src', 'srcset']) {
    const lent = el.getAttribute(name)?.match(ADDRESS)?.[1]
    const url = lent && urls.get(lent)
    if (!url) continue
    el.removeAttribute('srcset')
    el.setAttribute('src', url)
    // A video does not read a changed <source> on its own.
    if (el.parentElement instanceof HTMLVideoElement) el.parentElement.load()
    return
  }
}

/** Hands each lent file to whatever under `root` asks for it, until the returned function is called. */
export const handOut = (root: Element) => {
  const watch = new MutationObserver((changes) => {
    for (const { addedNodes, target, type } of changes) {
      if (type === 'attributes') hand(target as Element)
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches(ASKING)) hand(node)
        for (const el of node.querySelectorAll(ASKING)) hand(el)
      }
    }
  })
  watch.observe(root, {
    attributeFilter: ['src', 'srcset'],
    attributes: true,
    childList: true,
    subtree: true,
  })
  return () => watch.disconnect()
}
