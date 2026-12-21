// What the person changed and has not kept: each change with the place it goes, then Keep.

import { Close } from '../icons.tsx';
import type { Stage } from '../useStage.ts';
import { keepPlan, saidOf } from './drafts.ts';

export function Changes({ stage, running }: { stage: Stage; running: boolean }) {
  const { drafts, failed, keeping } = stage;
  if (drafts.length === 0 && !failed) return null;
  const { edits } = keepPlan(drafts);
  return (
    <section className="changes" aria-label="Changes not kept yet">
      {drafts.length > 0 && (
        <ul className="changes__list">
          {drafts.map((draft) => {
            const { name, from, to, where } = saidOf(draft);
            return (
              <li key={draft.key}>
                <div>
                  <p className="changes__what">
                    {name} <s>{from}</s> {to}
                  </p>
                  <p className="changes__where">{where ?? 'Claude finds the place and writes it'}</p>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => stage.undraft(draft.key)}
                  aria-label={`Undo ${name}`}
                >
                  <Close />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {failed && (
        <p className="changes__failed" role="alert">
          {failed}
        </p>
      )}
      {drafts.length > 0 && (
        <>
          {running && <p className="rail__note">Claude is working. Keep these when it is done.</p>}
          <div className="changes__buttons">
            <button type="button" className="button button--small" onClick={stage.discard} disabled={keeping}>
              Discard
            </button>
            <button
              type="button"
              className="button button--small button--primary"
              onClick={stage.keep}
              disabled={running || keeping}
            >
              {edits.length > 0 ? 'Keep' : 'Ask Claude'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
