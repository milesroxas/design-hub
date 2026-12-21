// Typing over an element's words where they stand. The text node React drew is
// kept and put back, so the next render finds the page as it left it.
import { textNodeOf } from './elements';

const KEYS = ['keydown', 'keypress', 'keyup', 'click', 'pointerdown', 'mousedown'] as const;

/** Lets the person type over `el`. `done` gets the new words, or null when they gave up or changed nothing. */
export function typeOver(el: HTMLElement, done: (from: string, to: string | null) => void): void {
  const node = textNodeOf(el);
  if (!node) return;
  const from = node.data;
  let ended = false;

  // The prototype's own handlers never hear the typing: a space must not press the button it is in.
  const guard = (event: Event) => {
    event.stopImmediatePropagation();
    if (event.type === 'click') event.preventDefault();
    if (!(event instanceof KeyboardEvent) || event.type !== 'keydown' || event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      end(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      end(false);
    }
  };
  const end = (keep: boolean) => {
    if (ended) return;
    ended = true;
    for (const name of KEYS) removeEventListener(name, guard, true);
    el.removeEventListener('blur', leave);
    const said = (el.textContent ?? '').replace(/ /g, ' ').trim();
    el.removeAttribute('contenteditable');
    el.style.removeProperty('outline');
    if (el.firstChild !== node || el.childNodes.length !== 1) el.replaceChildren(node);
    node.data = from;
    el.blur();
    done(from, keep && said && said !== from ? said : null);
  };
  const leave = () => end(true);

  for (const name of KEYS) addEventListener(name, guard, true);
  el.addEventListener('blur', leave);
  el.setAttribute('contenteditable', 'plaintext-only');
  // The app draws the outline.
  el.style.setProperty('outline', 'none');
  window.focus();
  el.focus({ preventScroll: true });
  getSelection()?.selectAllChildren(el);
}
