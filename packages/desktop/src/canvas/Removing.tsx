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
        title={`Delete the concept “${concept.title}”?`}
        words="This deletes its files. The prototype stays as it is, and Revert in the chat brings the concept back."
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
      title={`Remove the ${board.width} × ${board.height} view?`}
      words="This takes one size off your canvas. Its page and code stay, and you can add the size again."
      yes="Remove"
      onYes={() => {
        onClose();
        boards.remove(board.id);
      }}
      onClose={onClose}
    />
  );
}
