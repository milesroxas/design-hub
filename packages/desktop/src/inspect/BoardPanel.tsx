// The active artboard: its variant and size.

import { type Board, LARGEST, SIZES, SMALLEST, sizeName } from '../canvas/layout.ts';
import type { Boards } from '../canvas/useBoards.ts';
import type { PageState } from '../contract.ts';
import { Pick } from '../Pick.tsx';
import { ValueField } from './ValueField.tsx';

type Props = {
  board: Board;
  page: PageState | undefined;
  boards: Boards;
};

function Side({ board, side, boards }: Pick<Props, 'board' | 'boards'> & { side: 'width' | 'height' }) {
  const label = side === 'width' ? 'Width' : 'Height';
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
            if (size >= SMALLEST && size <= LARGEST) boards.change(board.id, { [side]: size });
          }}
        />
      </div>
    </div>
  );
}

export function BoardPanel({ board, page, boards }: Props) {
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
              if (found) boards.change(board.id, { width: found.width, height: found.height });
            }}
          />
        </div>
        <Side board={board} side="width" boards={boards} />
        <Side board={board} side="height" boards={boards} />
      </div>
      <div className="rail__buttons">
        <button
          type="button"
          className="button button--small"
          disabled={!page || page.height <= board.height || board.height >= LARGEST}
          onClick={() => page && boards.change(board.id, { height: Math.min(LARGEST, page.height) })}
        >
          Show whole page
        </button>
        <button type="button" className="button button--small" onClick={() => boards.remove(board.id)}>
          Remove
        </button>
      </div>
    </section>
  );
}
