// An artboard that shows a whole page follows that page's height. A page can be sized by its own
// frame, and then never settles: each height it is given makes it ask for another. This says when to stop.

import type { PageState } from '../contract.ts';
import { type Board, TALLEST } from './layout.ts';

/** What the last change of an artboard's height came of. */
export type Followed = {
  /** How far the page was over its frame, how tall it was, and when. Over by 0: the frame got shorter. */
  over: number;
  tall: number;
  at: number;
  /** The content height a frame was made, and proved too short for: it is not tried again. */
  short: number | null;
};

/** A page over its frame by the same again this soon grew with the frame. An edit takes longer. */
const SETTLE_MS = 1500;

/** The height to give `board` now, or null to leave it, and what to remember. */
export function followed(
  board: Board,
  page: Pick<PageState, 'height' | 'content'>,
  had: Followed | undefined,
  now: number,
): { height: number | null; had: Followed | undefined } {
  const { content } = page;
  // A project from before pages say this does not hold one to its window: it would grow without end.
  if (board.window === undefined || content === undefined) return { height: null, had };
  const over = Math.ceil(page.height) - board.height;
  if (over > 0) {
    if (board.height >= TALLEST) return { height: null, had };
    const soon = had !== undefined && now - had.at < SETTLE_MS;
    if (soon && had.over === over && page.height > had.tall)
      return { height: null, had: { ...had, at: now } };
    const short = soon && had.over === 0 ? had.short : null;
    return { height: page.height, had: { over, tall: page.height, at: now, short } };
  }
  const to = Math.max(board.window, Math.ceil(content));
  if (to >= board.height || (had && had.over > 0 && had.short === content)) return { height: null, had };
  return { height: to, had: { over: 0, tall: page.height, at: now, short: content } };
}
