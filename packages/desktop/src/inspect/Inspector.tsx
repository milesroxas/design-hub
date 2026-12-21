// The right rail: the selected element's values, or the active artboard's, and what changed.

import type { Boards } from '../canvas/useBoards.ts';
import { Outer } from '../icons.tsx';
import { lineOf } from '../screen.ts';
import type { Stage } from '../useStage.ts';
import { BoardPanel } from './BoardPanel.tsx';
import { Changes } from './Changes.tsx';
import { Fields } from './Fields.tsx';

function Element({ stage }: { stage: Stage }) {
  const [one] = stage.selected;
  const { src, chain, words, text, ref } = one.picked;
  return (
    <div key={`${one.board}/${ref}`}>
      <section className="rail__section">
        <p className="rail__source">
          {src
            ? lineOf(src)
            : chain[0]
              ? `Drawn by a component in ${lineOf(chain[0])}`
              : 'Not in the project'}
        </p>
        {words && <p className="rail__words">“{words}”</p>}
        {text && <p className="rail__note">Double-click it to type over the words.</p>}
      </section>
      <Fields
        on={one}
        tokens={stage.tokens}
        drafts={stage.drafts}
        onDraft={stage.draft}
        onUndraft={stage.undraft}
      />
    </div>
  );
}

export function Inspector({ stage, boards, running }: { stage: Stage; boards: Boards; running: boolean }) {
  const { canvas } = boards;
  const active = canvas?.boards.find((b) => b.id === canvas.active);
  const many = stage.selected.length;
  return (
    <aside className="rail" aria-label="Properties">
      <header className="rail__head" data-tauri-drag-region>
        <h2>
          {many === 1
            ? stage.selected[0].picked.label
            : many > 1
              ? `${many} elements`
              : active
                ? 'Artboard'
                : 'Properties'}
        </h2>
        {many === 1 && (
          <button
            type="button"
            className="icon-button"
            onClick={stage.pickParent}
            aria-label="Select the element around it"
            data-tip="Select parent (⇧↩)"
            data-tip-align="end"
          >
            <Outer />
          </button>
        )}
      </header>
      <div className="rail__scroll">
        {many === 1 ? (
          <Element stage={stage} />
        ) : many > 1 ? (
          <p className="rail__empty">Ask Claude to change them together, or select one to set its values.</p>
        ) : canvas && active ? (
          <BoardPanel
            slug={canvas.slug}
            board={active}
            page={stage.pages[active.id]}
            boards={boards}
            stage={stage}
            running={running}
          />
        ) : (
          <p className="rail__empty">
            Click an element to change its values or ask Claude about it. Shift-click adds another. Click an
            artboard’s name for its size and variant.
          </p>
        )}
      </div>
      <Changes stage={stage} running={running} />
    </aside>
  );
}
