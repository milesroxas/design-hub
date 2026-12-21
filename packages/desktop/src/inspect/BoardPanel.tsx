// The active artboard: its variant and size, its page's own controls, and the dials moved on it.

import { type Board, LARGEST, SIZES, SMALLEST, sizeName } from '../canvas/layout.ts';
import type { Boards } from '../canvas/useBoards.ts';
import type { PageState } from '../contract.ts';
import { Pick } from '../Pick.tsx';
import { dialsAsk } from '../screen.ts';
import type { Stage } from '../useStage.ts';
import { ValueField } from './ValueField.tsx';

type Props = {
  slug: string;
  board: Board;
  page: PageState | undefined;
  boards: Boards;
  stage: Stage;
  running: boolean;
};

const short = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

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

export function BoardPanel({ slug, board, page, boards, stage, running }: Props) {
  const variants = page?.variants ?? [];
  const moved = page?.moved ?? [];
  const size = sizeName(board.width);
  const sizes = SIZES.map((s) => ({ value: s.name, label: s.name, note: `${s.width} × ${s.height}` }));
  return (
    <>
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
      <section className="rail__section">
        <h3>Dials</h3>
        <p className="rail__note">
          {moved.length > 0
            ? 'Moved from what the prototype opens with:'
            : 'Show the prototype’s own panel, choose Use, and move a dial. You can then keep its value.'}
        </p>
        {moved.length > 0 && (
          <ul className="rail__moved">
            {moved.map(({ panel, name, value, initial }) => (
              <li key={`${panel}/${name}`}>
                <span>{name}</span>
                <span>
                  {short(initial)} to {short(value)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="rail__buttons">
          <button
            type="button"
            className="button button--small"
            aria-pressed={stage.controls.includes(board.id)}
            onClick={() => stage.toggleControls(board.id)}
          >
            {stage.controls.includes(board.id) ? 'Hide panel' : 'Show panel'}
          </button>
          {moved.length > 0 && (
            <>
              <button
                type="button"
                className="button button--small"
                disabled={running || stage.keeping}
                onClick={() => stage.ask(dialsAsk(slug, moved))}
              >
                Keep these values
              </button>
              <button type="button" className="link-button" onClick={() => stage.resetDials(board.id)}>
                Reset
              </button>
            </>
          )}
        </div>
      </section>
    </>
  );
}
