// The editor's keys. They work wherever the focus is but in a field, which
// keeps its own, and in an open menu or dialog.
import { useEffect, useRef } from 'react';
import { slideAt } from '../../../core/deck';
import { placeAll } from '../../../core/deck-edit';
import type { Editor } from './useEditor';

const OWNS_KEYS = 'input:not([type="checkbox"]), textarea, select, dialog, [role="menu"], [role="listbox"]';
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** How far Shift with an arrow moves something. */
const FAR = 10;

type Actions = { off: boolean; escape: () => void; remove: () => void; copy: () => void; grid: () => void };

/** An arrow moves what is selected, or with nothing selected goes to the next slide. */
function arrow(editor: Editor, [x, y]: [number, number], far: boolean) {
  const { elements, deck } = editor;
  if (elements.length) {
    const by = far ? FAR : 1;
    const places = new Map(
      elements.map((e) => [e.id, { x: e.x + x * by, y: e.y + y * by, width: e.width, height: e.height }]),
    );
    return editor.change((doc) => placeAll(doc, places), `nudge ${elements.map((e) => e.id).join()}`);
  }
  const to = deck.slides[slideAt(deck, location.hash) + x + y];
  if (to) editor.open(to.id);
}

/** ⌘Z, ⇧⌘Z and ⌘D; Ctrl does the same, for a keyboard without ⌘. */
function command(editor: Editor, e: KeyboardEvent, { copy }: Actions): boolean {
  const key = e.key.toLowerCase();
  if (key === 'z') (e.shiftKey ? editor.redo : editor.undo)?.();
  else if (key === 'd') copy();
  // Every change is saved as it is made. The browser's own Save would keep the page.
  else if (key !== 's') return false;
  return true;
}

function handled(editor: Editor, e: KeyboardEvent, actions: Actions): boolean {
  if (e.metaKey || e.ctrlKey) return command(editor, e, actions);
  if (e.key in ARROWS) arrow(editor, ARROWS[e.key], e.shiftKey);
  else if (e.key.toLowerCase() === 'g') actions.grid();
  else if (e.key === 'Escape') actions.escape();
  else if (e.key === 'Backspace' || e.key === 'Delete') actions.remove();
  else return false;
  return true;
}

export function useEditorKeys(editor: Editor, actions: Actions) {
  const now = useRef({ editor, actions });
  now.current = { editor, actions };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { editor, actions } = now.current;
      if (actions.off || e.defaultPrevented || (e.target as Element).closest?.(OWNS_KEYS)) return;
      if (handled(editor, e, actions)) e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}
