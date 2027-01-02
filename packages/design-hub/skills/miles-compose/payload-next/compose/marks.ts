/**
 * Where this website draws its blocks. Edit this file when the composer says
 * the page drew another number of elements than it has blocks.
 */

/** The elements right inside `parent` that are something on the page. */
const drawnIn = (parent: Element) =>
  [...parent.children].filter((el) => !/^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(el.tagName))

/** The element each of the page's `count` blocks drew, in order. `site.tsx` puts `data-compose-layout` around them. */
export const pageBlocks = (root: Element, count: number): Element[] => {
  const layout = root.querySelector('[data-compose-layout]')
  // The last ones: a page may draw something of its own before its first block.
  return layout ? drawnIn(layout).slice(-count) : []
}

/** The same for the `count` blocks inside another: the closest element in it that holds that many. */
export const blocksWithin = (block: Element, _blockType: string, count: number): Element[] => {
  let level = [block]
  while (level.length) {
    const holder = level.find((el) => drawnIn(el).length >= count)
    if (holder && (count > 1 || drawnIn(holder).length > 0)) return drawnIn(holder).slice(-count)
    level = level.flatMap(drawnIn)
  }
  return []
}
