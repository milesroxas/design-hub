import { blocksWithin, pageBlocks } from './marks'
import type { Data, ListedField, SiteList } from './types'

type LayoutBlock = { id?: string | null; blockType: string } & Data

const valueAt = (data: Data, path: string) =>
  path.split('.').reduce<unknown>((at, key) => (at as Data | undefined)?.[key], data)

/** A wrapper that draws no box of its own cannot be outlined: the element inside it can. */
const boxOf = (el: Element): Element =>
  getComputedStyle(el).display === 'contents' && el.firstElementChild
    ? boxOf(el.firstElementChild)
    : el

/**
 * Says on the drawn page which element is which block. A website's markup
 * carries no block ids, but every block draws one element in page order, so the
 * order is the link. A count that differs marks nothing there and returns
 * false, rather than marking the wrong block.
 */
export const markBlocks = (
  root: Element,
  collection: string,
  data: Data,
  { blocks, collections }: SiteList,
): boolean => {
  const listed = new Map(blocks.map((block) => [block.slug, block]))
  const holds = (type: string): ListedField | undefined =>
    listed.get(type)?.fields.find(({ kind }) => kind === 'blocks')
  let complete = true

  for (const el of root.querySelectorAll('[data-compose-id]')) {
    el.removeAttribute('data-compose-id')
    el.removeAttribute('data-compose-empty')
  }
  const markAll = (list: LayoutBlock[], drawn: Element[]) => {
    if (list.length !== drawn.length) {
      complete = false
      return
    }
    list.forEach((block, i) => {
      const el = boxOf(drawn[i])
      const field = holds(block.blockType)
      const inside = (field && valueAt(block, field.name)) as LayoutBlock[] | undefined
      if (inside?.length) markAll(inside, blocksWithin(el, block.blockType, inside.length))
      el.setAttribute('data-compose-id', String(block.id))
      el.setAttribute('data-compose-label', listed.get(block.blockType)?.label ?? block.blockType)
      // A block without its picture may draw nothing; here it keeps a place to click.
      el.toggleAttribute('data-compose-empty', el.getBoundingClientRect().height === 0)
    })
  }

  const layout = collections.find(({ slug }) => slug === collection)?.layout
  const top = ((layout && valueAt(data, layout)) ?? []) as LayoutBlock[]
  markAll(top, top.length ? pageBlocks(root, top.length) : [])
  return complete
}
