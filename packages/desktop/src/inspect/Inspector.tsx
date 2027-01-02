// The right rail: the selected element's values or the active artboard's in one tab, the
// prototype's own controls in the other, and what changed.

import { useState } from 'react';
import { type Board, sizeName } from '../canvas/layout.ts';
import type { Boards } from '../canvas/useBoards.ts';
import type { Concepts } from '../canvas/useConcepts.ts';
import { Outer } from '../icons.tsx';
import { lineOf } from '../screen.ts';
import { Tabs } from '../Tabs.tsx';
import type { Stage } from '../useStage.ts';
import { BoardPanel } from './BoardPanel.tsx';
import { Changes } from './Changes.tsx';
import { ConceptPanel } from './ConceptPanel.tsx';
import { Controls, MovedDials } from './Controls.tsx';
import { Fields } from './Fields.tsx';

type Props = {
  stage: Stage;
  boards: Boards;
  concepts: Concepts;
  running: boolean;
  /** Asks before an artboard goes. */
  onRemove: (id: string) => void;
};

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

/** What the Styles tab is about, and the way out to the element around it. */
function Head({ stage, title }: { stage: Stage; title: string }) {
  return (
    <div className="rail__title">
      <h2>{title}</h2>
      {stage.selected.length === 1 && (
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
    </div>
  );
}

function Styles({
  stage,
  boards,
  concepts,
  running,
  onRemove,
  active,
}: Props & { active: Board | undefined }) {
  const many = stage.selected.length;
  const concept = concepts.of(active);
  if (many === 1)
    return (
      <>
        <Head stage={stage} title={stage.selected[0].picked.label} />
        <Element stage={stage} />
      </>
    );
  if (many > 1)
    return (
      <>
        <Head stage={stage} title={`${many} elements`} />
        <p className="rail__empty">Ask Claude to change them together, or select one to set its values.</p>
      </>
    );
  if (active)
    return (
      <>
        <Head stage={stage} title={concept ? 'Concept' : 'Page'} />
        {concept && <ConceptPanel concept={concept} concepts={concepts} running={running} />}
        <BoardPanel
          board={active}
          page={stage.pages[active.id]}
          boards={boards}
          onDuplicate={concepts.list && (() => concepts.duplicate(active.id))}
          onRemove={() => onRemove(active.id)}
        />
      </>
    );
  return (
    <p className="rail__empty">
      Click anything on a page to change it, or to ask Claude about it. Hold Shift to pick more than one.
      Click a page’s name to change its size.
    </p>
  );
}

const TABS = [
  { id: 'styles', label: 'Styles' },
  { id: 'controls', label: 'Controls' },
] as const;

export function Inspector(props: Props) {
  const { stage, boards, running } = props;
  const { canvas } = boards;
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('styles');
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const onFold = (key: string) =>
    setFolded((had) => (had.has(key) ? new Set([...had].filter((k) => k !== key)) : new Set([...had, key])));
  const active = canvas?.boards.find((b) => b.id === canvas.active);
  // Controls need no click first: the first artboard's show until another is active.
  const on = active ?? canvas?.boards[0];
  const of = canvas && on && { slug: canvas.slug, id: on.id, page: stage.pages[on.id], stage };
  return (
    <aside className="rail" aria-label="Properties">
      <header className="rail__head" data-tauri-drag-region>
        <Tabs label="Properties" tabs={TABS} tab={tab} onTab={setTab} />
      </header>
      <div className="rail__scroll" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'styles' ? (
          <Styles {...props} active={active} />
        ) : of ? (
          <>
            {canvas.boards.length > 1 && (
              <p className="rail__on">
                {[of.page?.variants[on.variant - 1], sizeName(on.width), `${on.width} × ${on.height}`]
                  .filter(Boolean)
                  .join(', ')}
              </p>
            )}
            <Controls {...of} folds={{ folded, onFold }} />
          </>
        ) : (
          <p className="rail__empty">Add a page from the More menu to see its controls.</p>
        )}
      </div>
      {tab === 'controls' && of && <MovedDials {...of} running={running} />}
      {(tab === 'styles' || stage.drafts.length > 0) && <Changes stage={stage} running={running} />}
    </aside>
  );
}
