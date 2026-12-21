// A path to an element that survives a reload: tag:nth-of-type steps, stopping
// at a stable id. A review pin and the desktop app's selection keep one.
import { HARNESS } from '../../core/desktop';

// React's useId values (:r1:, «r1») change between renders of different trees; never anchor on them.
const STABLE_ID = /^[A-Za-z][\w-]*$/;

/** The hub's own parts and the popups they portal to <body>: never what a comment is about. */
export const isHarness = (el: Element | null) => !!el?.closest(HARNESS);

/** The element's own id when it is stable and unique on the page, so a path can stop there. */
function stableId(node: Element): string | null {
  if (!node.id || !STABLE_ID.test(node.id)) return null;
  const id = `#${CSS.escape(node.id)}`;
  return document.querySelectorAll(id).length === 1 ? id : null;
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
