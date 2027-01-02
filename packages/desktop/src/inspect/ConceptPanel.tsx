// The active artboard's concept: its title, and what becomes of it.

import { useState } from 'react';
import type { Concepts } from '../canvas/useConcepts.ts';
import type { Concept } from '../contract.ts';

function Title({ concept, onRename }: { concept: Concept; onRename: (title: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    if (text !== null) onRename(text);
    setText(null);
  };
  return (
    <div className="field" data-wide>
      <span className="field__name">Name</span>
      <div className="field__value">
        <input
          className="value"
          type="text"
          aria-label="Name"
          value={text ?? concept.title}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={done}
          onKeyDown={(event) => {
            if (event.key === 'Enter') done();
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setText(null);
          }}
        />
      </div>
    </div>
  );
}

type Props = { concept: Concept; concepts: Concepts; running: boolean };

export function ConceptPanel({ concept, concepts, running }: Props) {
  // Claude may be writing the same files.
  const wait = running || concepts.busy;
  return (
    <section className="rail__section">
      <div className="fields">
        <Title key={concept.name} concept={concept} onRename={(title) => concepts.rename(concept, title)} />
      </div>
      <p className="rail__note">
        {concept.behind
          ? 'The prototype changed since this was copied, so Claude brings the two together.'
          : 'A working copy. The prototype changes only when you use it.'}
      </p>
      <div className="rail__buttons">
        <button
          type="button"
          className="button button--primary"
          disabled={wait}
          onClick={() => void concepts.adopt(concept)}
        >
          Use this concept
        </button>
        <button
          type="button"
          className="button"
          disabled={wait}
          onClick={() => void concepts.explore(concept)}
        >
          Keep as an exploration
        </button>
      </div>
    </section>
  );
}
