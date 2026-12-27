// The bar over the stage: the hub or the canvas, and what each takes.

import { SIZES, type Size, zoomedAt } from './canvas/layout.ts';
import type { Boards } from './canvas/useBoards.ts';
import { Back, Fit, Forward, Plus, Pointer, Press, Reload } from './icons.tsx';
import { Pick } from './Pick.tsx';
import type { Hub } from './useHub.ts';
import type { Stage } from './useStage.ts';

/** `deck` is a presentation in its editor, where another prototype has its canvas. */
export type Mode = 'hub' | 'canvas' | 'deck';

type Props = {
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** What the second segment opens: a prototype's canvas, or a presentation's editor. Null with no prototype. */
  beside: 'canvas' | 'deck' | null;
  /** What the stage shows, as words. */
  here: string;
  hub: Hub;
  boards: Boards;
  stage: Stage;
  size: Size;
  /** Something stands over the canvas: its tools go. */
  covered: boolean;
};

const TOOLS = [
  { id: 'select', label: 'Select', tip: 'Select elements (V)', icon: <Pointer /> },
  { id: 'use', label: 'Use', tip: 'Use the prototype (U)', icon: <Press /> },
] as const;
const ADDS = SIZES.map((s) => ({ value: s.name, label: s.name, note: `${s.width} × ${s.height}` }));

function HubMoves({ hub }: { hub: Hub }) {
  return (
    <div className="stage__moves">
      <button
        type="button"
        className="icon-button"
        onClick={() => hub.go(-1)}
        disabled={!hub.canBack}
        aria-label="Back"
        data-tip="Back"
      >
        <Back />
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => hub.go(1)}
        disabled={!hub.canForward}
        aria-label="Forward"
        data-tip="Forward"
      >
        <Forward />
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={hub.reload}
        aria-label="Reload the hub"
        data-tip="Reload"
      >
        <Reload />
      </button>
    </div>
  );
}

function CanvasTools({ boards, stage, size }: Pick<Props, 'boards' | 'stage' | 'size'>) {
  const { canvas, setView, fit, add } = boards;
  if (!canvas) return null;
  return (
    <div className="stage__canvas">
      <div className="tools" role="toolbar" aria-label="Pointer">
        {TOOLS.map(({ id, label, tip, icon }) => (
          <button
            key={id}
            type="button"
            className="icon-button"
            aria-pressed={stage.tool === id}
            aria-label={label}
            data-tip={tip}
            onClick={() => stage.setTool(id)}
          >
            {icon}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="zoom"
        onClick={() => setView((v) => zoomedAt(v, 1 / v.zoom, size.width / 2, size.height / 2))}
        aria-label="Zoom to actual size"
        data-tip="Actual size (⌘0)"
      >
        {Math.round(canvas.view.zoom * 100)}%
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => fit()}
        aria-label="Show every artboard"
        data-tip="Show all (⌘1)"
      >
        <Fit />
      </button>
      <Pick
        compact
        label="Add an artboard"
        icon={<Plus />}
        options={ADDS}
        value=""
        onPick={(name) => {
          const found = SIZES.find((s) => s.name === name);
          if (found) add({ width: found.width, height: found.height });
        }}
      />
    </div>
  );
}

export function StageBar({ mode, onMode, beside, here, hub, boards, stage, size, covered }: Props) {
  return (
    <header className="stage__bar" data-tauri-drag-region>
      <div className="segments" role="toolbar" aria-label="Stage">
        <button
          type="button"
          className="segments__one"
          aria-pressed={mode === 'hub'}
          onClick={() => onMode('hub')}
        >
          Hub
        </button>
        <button
          type="button"
          className="segments__one"
          aria-pressed={mode !== 'hub'}
          disabled={!beside}
          onClick={() => beside && onMode(beside)}
        >
          {beside === 'deck' ? 'Edit' : 'Canvas'}
        </button>
      </div>
      {mode === 'hub' && <HubMoves hub={hub} />}
      <span className="stage__here">{here}</span>
      {mode === 'canvas' && !covered && <CanvasTools boards={boards} stage={stage} size={size} />}
    </header>
  );
}
