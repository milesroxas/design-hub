// Where each element is seen on the slide. Text is as large as its words, as
// in a design app, and not as the space its place leaves for them.

import { domId } from '@kit/Slide';
import { type Place, type SlideElement, sizeOf } from '../../../core/deck';
import type { Editor } from './useEditor';

/** The words of a text as they are drawn: as wide as the longest line, as tall as all of them. */
function wordsRect(text: Element): DOMRect {
  const block = text.getBoundingClientRect();
  const list = text.matches('.deck-list');
  const range = document.createRange();
  // An item is as wide as the list, so what is measured is inside it.
  const lines = (list ? [...text.children] : [text])
    .flatMap((words) => {
      range.selectNodeContents(words);
      return [...range.getClientRects()];
    })
    .filter(({ width }) => width > 0);
  if (!lines.length) return block;
  // A list's marks stand before its words.
  const left = list ? block.left : Math.min(...lines.map((line) => line.left));
  return new DOMRect(left, block.top, Math.max(...lines.map((line) => line.right)) - left, block.height);
}

/** Where a part is drawn, in the slide's own pixels. Null when it is not on screen. */
export function drawnPlace({ frame, deck, slide }: Editor, id: string): Place | null {
  const outer = frame.current?.getBoundingClientRect();
  const drawn = frame.current?.querySelector(`#${domId(id)}`);
  const zoomed = frame.current?.firstElementChild?.getBoundingClientRect();
  if (!outer?.width || !drawn || !zoomed) return null;
  const box = drawn.matches('.deck-text') ? wordsRect(drawn) : drawn.getBoundingClientRect();
  // Some WebKit engines answer in the zoomed element's own pixels.
  const by = outer.width / zoomed.width;
  const fit = outer.width / sizeOf(deck.format, slide).width;
  return {
    x: (box.left * by - outer.left) / fit,
    y: (box.top * by - outer.top) / fit,
    width: (box.width * by) / fit,
    height: (box.height * by) / fit,
  };
}

/** Where an element is seen. Text whose width was set by hand keeps all of that width. */
export function shownPlace(editor: Editor, element: SlideElement): Place {
  const { x, y, width, height } = element;
  const drawn = element.type === 'text' ? drawnPlace(editor, element.id) : null;
  if (!drawn) return { x, y, width, height };
  return element.type === 'text' && element.fixed ? { x, y, width, height: drawn.height } : drawn;
}
