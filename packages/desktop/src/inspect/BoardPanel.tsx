// The active artboard: its variant and size.

import { type Board, LARGEST, SIZES, SMALLEST, sizeName, TALLEST } from '../canvas/layout.ts';
import type { Boards } from '../canvas/useBoards.ts';
import type { PageState } from '../contract.ts';
import { Pick } from '../Pick.tsx';
import { ValueField } from './ValueField.tsx';

type Props = {
  board: Board;
  page: PageState | undefined;
  boards: Boards;
  /** Makes an editable copy of it. None when the project cannot have one. */
  onDuplicate?: () => void;
  onRemove: () => void;
};

function Side({ board, side, boards }: Pick<Props, 'board' | 'boards'> & { side: 'width' | 'height' }) {
  const label = side === 'width' ? 'Width' : 'Height';
  const most = side === 'width' ? LARGEST : TALLEST;
  return (
    <div className="field">
      <span className="field__name">{label}</span>
      <div className="field__value">
        <ValueField
          key={board.id}
          label={label}
          prop={side}
          value={`${board[side]}px`}
          computed={`${board[side]}px`}
          changed={false}
          onChange={(to) => {
            const size = Math.round(Number.parseFloat(to?.match(/^\d+(\.\d+)?px$/)?.[0] ?? ''));
            if (size >= SMALLEST && size <= most)
              boards.change(board.id, { [side]: size }, `${side} ${board.id}`);
          }}
        />
      </div>
    </div>
  );
}

/** The whole page, or one screen of it. A project from before pages can be followed is made taller once. */
function Shows({ board, page, boards }: Pick<Props, 'board' | 'page' | 'boards'>) {
  if (page?.content === undefined) return null;
  const whole = board.window !== undefined;
  return (
    <div className="field" data-wide>
      <span className="field__name">Shows</span>
      <div className="segments" role="toolbar" aria-label="Shows">
        {[true, false].map((to) => (
          <button
            key={String(to)}
            type="button"
            className="segments__one"
            aria-pressed={whole === to}
            onClick={() => boards.setWhole(board.id, to)}
          >
            {to ? 'Whole page' : 'One screen'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function BoardPanel({ board, page, boards, onDuplicate, onRemove }: Props) {
  const variants = page?.variants ?? [];
  const size = sizeName(board.width);
  const sizes = SIZES.map((s) => ({ value: s.name, label: s.name, note: `${s.width} × ${s.height}` }));
  return (
    <section className="rail__section">
      <div className="fields">
        {variants.length > 1 && (
          <div className="field" data-wide>
            <span className="field__name">Variant</span>
            <Pick
              compact
              label="Variant"
              value={String(page?.variant ?? board.variant)}
              options={variants.map((name, n) => ({
                value: String(n + 1),
                label: name || `Variant ${n + 1}`,
              }))}
              onPick={(to) => boards.shows(board.id, Number(to))}
            />
          </div>
        )}
        <div className="field" data-wide>
          <span className="field__name">Size</span>
          <Pick
            compact
            label="Size"
            value={size}
            options={size === 'Custom' ? [{ value: size, label: size }, ...sizes] : sizes}
            onPick={(to) => {
              const found = SIZES.find((s) => s.name === to);
              if (found) boards.resize(board.id, { width: found.width, height: found.height });
            }}
          />
        </div>
        <Side board={board} side="width" boards={boards} />
        <Side board={board} side="height" boards={boards} />
        <Shows board={board} page={page} boards={boards} />
      </div>
      <div className="rail__buttons">
        {page && page.content === undefined && (
          <button
            type="button"
            className="button"
            disabled={Math.min(page.height, TALLEST) <= board.height}
            onClick={() => boards.showWhole(board.id, page.height)}
          >
            Show whole page
          </button>
        )}
        {onDuplicate && (
          <button type="button" className="button" onClick={onDuplicate}>
            {board.concept ? 'Duplicate' : 'Duplicate as a concept'}
          </button>
        )}
        <button type="button" className="button" onClick={onRemove}>
          Remove
        </button>
      </div>
    </section>
  );
}
