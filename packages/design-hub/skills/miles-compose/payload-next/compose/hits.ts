import { PAGE, type Spot } from './types'

/** What is under the pointer on the drawn page, by the marks `markBlocks` left on it. */

const MARK = '[data-compose-id]'
const idOf = (el: Element) => (el as HTMLElement).dataset.composeId ?? ''
const parentOf = (el: Element) => el.parentElement?.closest(MARK) ?? null
const marksIn = (root: Element, parent: Element | null) =>
  [...(parent ?? root).querySelectorAll(MARK)].filter((el) => parentOf(el) === parent)

const under = (root: Element, x: number, y: number) =>
  document
    .elementsFromPoint(x, y)
    .map((el) => el.closest(MARK))
    .find((el) => el && root.contains(el)) ?? null

const middle = (el: Element) => {
  const { bottom, top } = el.getBoundingClientRect()
  return (top + bottom) / 2
}

/** Between which two blocks of one list the pointer is. */
const between = (list: Element[], y: number): Spot | null => {
  const above = list.filter((el) => middle(el) <= y).pop()
  if (above) return { id: idOf(above), edge: 'bottom' }
  return list[0] ? { id: idOf(list[0]), edge: 'top' } : null
}

/**
 * Where a dragged block would land. `into` names what takes it: blocks by id,
 * and the page itself as PAGE. The closest list around the pointer that takes
 * it wins.
 */
export const spotAt = (root: Element, x: number, y: number, into: string[]): Spot | null => {
  for (let el = under(root, x, y); el; el = parentOf(el)) {
    if (!into.includes(idOf(el))) continue
    return between(marksIn(root, el), y) ?? { id: idOf(el), edge: 'in' }
  }
  if (!into.includes(PAGE)) return null
  return between(marksIn(root, null), y) ?? { id: null, edge: 'in' }
}

const PICTURES = 'img, video'

/** The picture the pointer is on, as the nth of the ones its block shows. */
export const pictureAt = (root: Element, x: number, y: number): Spot => {
  const block = under(root, x, y)
  const own = [...(block ?? root).querySelectorAll(PICTURES)].filter((el) => {
    const { height, width } = el.getBoundingClientRect()
    return el.closest(MARK) === block && width > 1 && height > 1
  })
  const index = own.findIndex((el) => {
    const { bottom, left, right, top } = el.getBoundingClientRect()
    return x >= left && x <= right && y >= top && y <= bottom
  })
  const picture = index < 0 ? undefined : { index, of: own.length }
  return { id: block && idOf(block), edge: 'in', picture }
}

/** Where to draw the mark for a spot: a line between two blocks, or a box around what takes it. */
export const lineAt = (root: Element, { edge, id, picture }: Spot) => {
  const block = id ? root.querySelector(`[data-compose-id="${id}"]`) : null
  if (!block && !picture) return null
  const own = [...(block ?? root).querySelectorAll(PICTURES)].filter(
    (el) => el.closest(MARK) === block && el.getBoundingClientRect().width > 1,
  )
  const el = (picture && own[picture.index]) || block
  if (!el) return null
  const { bottom, height, left, top, width } = el.getBoundingClientRect()
  const px = (value: number) => `${value}px`
  const across = { left: px(left), width: px(width) }
  if (edge === 'in') return { ...across, top: px(top), height: px(height) }
  return { ...across, top: px((edge === 'top' ? top : bottom) - 2), height: '4px' }
}

const WORDS_MOST = 4000
/** What the elements around a click read, the closest first, as far as the block's own edge. */
export const wordsAt = (target: Element): string[] => {
  const out: string[] = []
  for (let el: Element | null = target; el && out.length < 6; el = el.parentElement) {
    const text = el.textContent?.trim()
    if (text && text.length < WORDS_MOST && text !== out[out.length - 1]) out.push(text)
    if (el.matches(MARK)) break
  }
  return out
}
