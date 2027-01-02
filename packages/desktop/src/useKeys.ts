// The canvas's keys, while the canvas shows and the person is not typing.

import { useEffect, useRef } from 'react';
import { type Board, type Size, zoomedAt } from './canvas/layout.ts';
import type { Boards } from './canvas/useBoards.ts';
import type { Stage } from './useStage.ts';

const ZOOM_STEP = 1.25;
/** What takes the arrows and Delete itself. */
const CONTROLS = '[role="combobox"], [role="listbox"], [role="menu"], [role="tablist"], [role="separator"]';
/** Which way an arrow moves an artboard. */
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

type Acts = {
  /** Makes an editable copy of an artboard. */
  duplicate: (id: string) => void;
  /** Asks before an artboard goes. */
  remove: (id: string) => void;
};

/** What a key does to the artboard the person is on. */
function onBoard(event: KeyboardEvent, board: Board, boards: Boards, acts: Acts) {
  const to = ARROWS[event.key];
  if (to) {
    const by = event.shiftKey ? 10 : 1;
    return () => boards.change(board.id, { x: board.x + to[0] * by, y: board.y + to[1] * by }, board.id);
  }
  if (event.key === 'Backspace' || event.key === 'Delete') return () => acts.remove(board.id);
  // By its place on the keyboard: with Shift, 2 is another character on each layout.
  if (event.shiftKey && event.code === 'Digit2') return () => boards.fit(board.id);
}

export function useKeys(on: boolean, boards: Boards, stage: Stage, size: Size, running: boolean, acts: Acts) {
  const copied = useRef<string | null>(null);
  const { canvas } = boards;
  // While an element is selected, the keys are about it.
  const board = stage.selected.length > 0 ? undefined : canvas?.boards.find((b) => b.id === canvas.active);
  /** ⌘D, ⌘C and ⌘V over an artboard. Words selected in the chat are what ⌘C copies. */
  const copies = (): Record<string, (() => void) | undefined> => {
    const from = copied.current;
    return {
      d: board && (() => acts.duplicate(board.id)),
      c:
        board && !getSelection()?.toString()
          ? () => {
              copied.current = board.id;
            }
          : undefined,
      v: from && canvas?.boards.some((b) => b.id === from) ? () => acts.duplicate(from) : undefined,
    };
  };
  const act = (event: KeyboardEvent): (() => void) | undefined => {
    const target = event.target instanceof Element ? event.target : null;
    const typing = target?.closest('input, textarea, [contenteditable]');
    const zoom = (by: (zoom: number) => number) => () =>
      boards.setView((v) => zoomedAt(v, by(v.zoom), size.width / 2, size.height / 2));
    if (event.metaKey) {
      const keep = () => {
        if (stage.drafts.length > 0 && !running && !stage.keeping) void stage.keep();
      };
      // While words are typed, ⌘Z is theirs. A value that is in takes no more of it.
      if (event.key.toLowerCase() === 'z')
        return typing && !typing.hasAttribute('data-settled')
          ? undefined
          : event.shiftKey
            ? stage.redo
            : stage.undo;
      return {
        '0': zoom((z) => 1 / z),
        '1': () => boards.fit(),
        '=': zoom(() => ZOOM_STEP),
        '-': zoom(() => 1 / ZOOM_STEP),
        s: keep,
        ...(typing ? {} : copies()),
      }[event.key];
    }
    // A key that a control under the focus takes is that control's.
    if (typing || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && target?.closest('button, [role="combobox"]')) return;
    if (event.key === 'Enter')
      return event.shiftKey ? () => void stage.pickParent() : () => document.getElementById('ask')?.focus();
    if (event.shiftKey && event.code === 'Digit1') return () => boards.fit();
    const does = board && !target?.closest(CONTROLS) && onBoard(event, board, boards, acts);
    if (does) return does;
    if (event.key === 'v') return () => stage.setTool('select');
    if (event.key === 'u') return () => stage.setTool('use');
    if (event.key === 'Escape')
      return () => {
        if (stage.tool === 'use') stage.setTool('select');
        else if (stage.selected.length > 0) stage.clear();
        else boards.activate(null);
      };
  };
  const latest = useRef(act);
  latest.current = act;

  useEffect(() => {
    if (!on) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const does = latest.current(event);
      if (!does) return;
      event.preventDefault();
      does();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [on]);
}
