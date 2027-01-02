// The question before an artboard goes. The last one of a concept takes the concept with it.

import { Ask } from '../Ask.tsx';
import type { Board } from './layout.ts';
import type { Boards } from './useBoards.ts';
import type { Concepts } from './useConcepts.ts';

type Props = { board: Board; boards: Boards; concepts: Concepts; onClose: () => void };

export function Removing({ board, boards, concepts, onClose }: Props) {
  const concept = concepts.of(board);
  const more = boards.canvas?.boards.some((b) => b.id !== board.id && b.concept === board.concept);
  if (concept && !more)
    return (
      <Ask
        title={`Delete “${concept.title}”?`}
        words="Your original won’t change. To get the concept back, press Revert in the chat."
        yes="Delete"
        onYes={() => {
          onClose();
          void concepts.remove(concept);
        }}
        onClose={onClose}
      />
    );
  return (
    <Ask
      title="Remove this page from the canvas?"
      words="Your files stay as they are. You can add this page size again from the More menu."
      yes="Remove"
      onYes={() => {
        onClose();
        boards.remove(board.id);
      }}
      onClose={onClose}
    />
  );
}
