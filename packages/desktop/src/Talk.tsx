// What was said in a chat: a turn is what was asked, one line for the work, and the answer. What
// waits on the person stands over the message box, never up in the scroll.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { View } from './api.ts';
import { diffOf } from './diff.ts';
import { refocus } from './focus.ts';
import { cutOf, Diff, pretty, Rows, type RowsDo } from './Items.tsx';
import { Chevron } from './icons.tsx';
import {
  allowedWords,
  askOf,
  askWords,
  commandOf,
  deletesOf,
  stepsWords,
  type ToolItem,
  type Turn,
  took,
  turnsOf,
} from './library.ts';

type Drawn = RowsDo & { cut: ReadonlySet<string>; reverts: readonly number[] };

/** Claude's steps in one line: the one it is on, or how much it took. */
function Steps({
  turn,
  live,
  showCost,
  drawn,
}: {
  turn: Turn;
  live: boolean;
  showCost: boolean;
  drawn: Drawn;
}) {
  const [open, setOpen] = useState(false);
  const { steps, ms, cost } = turn;
  if (steps.length === 0 && !live) return null;
  const now = steps.findLast((i) => i.kind === 'tool' && !i.result);
  return (
    <div className="steps">
      <button
        type="button"
        className="steps__line"
        aria-expanded={open}
        disabled={steps.length === 0}
        onClick={() => setOpen((o) => !o)}
      >
        {live && <span className="live" />}
        <span className="steps__what" role={live ? 'status' : undefined}>
          {live ? (now?.kind === 'tool' ? now.summary : 'Working') : stepsWords(steps)}
        </span>
        {!live && ms !== null && (
          <span className="steps__took">
            {took(ms)}
            {showCost && cost !== null && ` · $${(cost / 1_000_000).toFixed(2)}`}
          </span>
        )}
        {steps.length > 0 && <Chevron />}
      </button>
      {open && (
        <div className="steps__all">
          <Rows items={steps} {...drawn} />
        </div>
      )}
    </div>
  );
}

/** Within this of the end, the chat stays at its end as it grows. */
const NEAR = 48;
const NONE: readonly number[] = [];

export const Talk = memo(function Talk({
  id,
  view,
  unread,
  showCost,
  about,
  loose,
  onRevert,
  onOpen,
}: RowsDo & {
  id: string;
  view: View;
  /** It is still being read, so it is not said to be new. */
  unread: boolean;
  /** A turn's cost is shown to a person who pays by use; on a plan it is not their bill. */
  showCost: boolean;
  /** What a chat with nothing in it says. */
  about: string | null;
  /** A chat of no project. */
  loose: boolean;
}) {
  const { items, running, checkpoints } = view;
  const turns = useMemo(() => turnsOf(items), [items]);
  const cut = useMemo(() => cutOf(items), [items]);
  const drawn = { cut, reverts: running ? NONE : checkpoints, onRevert, onOpen };
  const waits = askOf(items) !== null;
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const said = items.findLast((i) => i.kind === 'user')?.id;

  // Another chat opens at its newest row, and so does what the person just said.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another chat shows
  useLayoutEffect(() => {
    pinned.current = true;
  }, [id, said]);
  // Stay at the newest row while it streams, unless the person scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the rows change
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [items, id]);
  // The same when the room for the rows changes: the message box grows, or a notice shows.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  return (
    <div
      className="talk"
      ref={scroller}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a long chat scrolls by key too
      tabIndex={0}
      role="log"
      aria-label={view.title}
      onScroll={(event) => {
        const el = event.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
      }}
    >
      <div className="talk__in">
        {turns.length === 0 && !unread && (
          <div className="start">
            <h2>{about ? `A new chat about ${about}` : 'What do you want to make?'}</h2>
            {loose ? (
              <p>
                Ask about any project on this Mac, or have Claude start a new one or clone a repo. To change a
                project, Claude opens it and carries on in a new chat there.
              </p>
            ) : (
              <p>Your own Claude Code asks before it pushes, shares or deletes.</p>
            )}
          </div>
        )}
        {turns.map((turn, n) => (
          <section key={turn.n} className="turn">
            {turn.said.length > 0 && <Rows items={turn.said} {...drawn} />}
            <Steps
              turn={turn}
              live={running && !waits && n === turns.length - 1}
              showCost={showCost}
              drawn={drawn}
            />
            {turn.end.length > 0 && <Rows items={turn.end} {...drawn} />}
          </section>
        ))}
      </div>
    </div>
  );
});

/** What Claude asks before it does it, on Claude's own surface over the message box. */
export function Asks({
  ask,
  where,
  onAnswer,
}: {
  ask: ToolItem;
  /** Where Always allow holds. */
  where: string;
  onAnswer: (id: string, allow: boolean, always?: boolean) => void;
}) {
  // Answered here, and the chat has not changed yet: a second click must not answer again.
  const [answered, setAnswered] = useState(false);
  const says = askWords(ask);
  const diff = useMemo(() => diffOf(ask.name, ask.input), [ask.name, ask.input]);
  const always = ask.always ?? [];
  const command = commandOf(ask);
  const deletes = deletesOf(ask).join('\n');
  const answer = (allow: boolean, forGood = false) => {
    setAnswered(true);
    onAnswer(ask.id, allow, forGood);
    setTimeout(refocus);
  };
  return (
    <section className="asks" role="status" aria-label="Claude needs you">
      <h2>{says.asks}</h2>
      {deletes && deletes !== command.trim() && <code className="asks__deletes">{deletes}</code>}
      {diff ? <Diff diff={diff} /> : <code>{command || pretty(ask.input)}</code>}
      <div className="asks__answers">
        <button
          type="button"
          className="button button--primary"
          disabled={answered}
          onClick={() => answer(true)}
        >
          {says.yes}
        </button>
        {always.length > 0 && (
          <button type="button" className="button" disabled={answered} onClick={() => answer(true, true)}>
            Always allow
          </button>
        )}
        <button type="button" className="button" disabled={answered} onClick={() => answer(false)}>
          {says.no}
        </button>
      </div>
      {always.length > 0 && (
        <p className="asks__always">
          “Always allow” lets Claude do this without asking, {where}: {always.map(allowedWords).join('. ')}.
          You can change this in Settings.
        </p>
      )}
    </section>
  );
}
