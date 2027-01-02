// A path to an element that survives a reload: tag:nth-of-type steps, stopping
// at a stable id. A review pin and the desktop app's selection keep one.
import { HARNESS } from '../../core/desktop';
import { isEditor } from '../desktop/frame';

// React's useId values (:r1:, «r1») change between renders of different trees; never anchor on them.
const STABLE_ID = /^[A-Za-z][\w-]*$/;

/** The hub's own parts and the popups they portal to <body>: never what a comment is about. */
export const isHarness = (el: Element | null) => !!el?.closest(HARNESS);

/**
 * What comments are left on: the page, or in a deck's editor the slide being
 * edited alone, since the strip beside it draws the same parts again.
 */
export const commentRoot = (): Document | Element | null =>
  isEditor() ? document.querySelector('.ed-slide') : document;

/** What a comment left here is about: the element, or on a slide the part it is in, null for the slide as a whole. */
export function commentTarget(el: Element): Element | null {
  if (!isEditor() || el.closest('.deck-element [id]')) return el;
  return el.closest('.deck-element')?.querySelector('[id]') ?? null;
}

/** The element's own id when it is stable and unique on the page, so a path can stop there. */
function stableId(node: Element): string | null {
  if (!node.id || !STABLE_ID.test(node.id)) return null;
  const id = `#${CSS.escape(node.id)}`;
  return commentRoot()?.querySelectorAll(id).length === 1 ? id : null;
}

/** tag, or tag:nth-of-type(n) when siblings share the tag. */
function step(node: Element): string {
  const same = node.parentElement
    ? [...node.parentElement.children].filter((c) => c.localName === node.localName)
    : [];
  return same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName;
}

export function selectorFor(el: Element): string | null {
  if (isHarness(el) || el === document.body || el === document.documentElement) return null;
  const steps: string[] = [];
  for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
    const id = stableId(node);
    if (id) return [id, ...steps].join(' > ');
    steps.unshift(step(node));
  }
  return `body > ${steps.join(' > ')}`;
}
