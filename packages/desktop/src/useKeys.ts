// The canvas's keys, while the canvas shows and the person is not typing.

import { useEffect, useRef } from 'react';
import { type Size, zoomedAt } from './canvas/layout.ts';
import type { Boards } from './canvas/useBoards.ts';
import type { Stage } from './useStage.ts';

const ZOOM_STEP = 1.25;

export function useKeys(on: boolean, boards: Boards, stage: Stage, size: Size, running: boolean) {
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
      }[event.key];
    }
    // A key that a control under the focus takes is that control's.
    if (typing || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && target?.closest('button, [role="combobox"]')) return;
    if (event.key === 'Enter')
      return event.shiftKey ? () => void stage.pickParent() : () => document.getElementById('ask')?.focus();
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
