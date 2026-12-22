// A chat's rows: one per item, updated in place while a turn streams.

import { type MouseEvent, memo, useMemo, useState } from 'react';
import { call, fileSrc, type Item, type View } from './api.ts';
import { FileCards, PictureCard } from './Cards.tsx';
import { diffOf, type FileDiff, tally } from './diff.ts';
import { Alert, Chevron, Undo } from './icons.tsx';
import { render } from './markdown.ts';

type Tool = Extract<Item, { kind: 'tool' }>;

/** The app's own tool, whose picture is a card (`SCREENSHOT` in `agent/rules.rs`). */
const SCREENSHOT = 'mcp__design-hub__screenshot';
/** Whether a step is a picture that is here, or on its way. */
const pictured = (item: Tool, cut: boolean) =>
  item.name === SCREENSHOT && (item.result ? Boolean(item.result.picture) : !item.ask && !cut);

/** A link in an answer opens in a window of its own, never in the app's. */
const openLink = (event: MouseEvent) => {
  const link = (event.target as Element).closest('a[href]');
  if (!link) return;
  event.preventDefault();
  call('open_web', { url: (link as HTMLAnchorElement).href });
};

const Prose = memo(function Prose({ text }: { text: string }) {
  const html = useMemo(() => render(text), [text]);
  // biome-ignore lint/security/noDangerouslySetInnerHtml: render() escapes raw HTML and keeps only web links
  // biome-ignore lint/a11y/noStaticElementInteractions: the handler only reroutes clicks on the links inside
  // biome-ignore lint/a11y/useKeyWithClickEvents: links take Enter as a click
  return <div className="prose" onClick={openLink} dangerouslySetInnerHTML={{ __html: html }} />;
});

function Diff({ diff }: { diff: FileDiff }) {
  return (
    <div className="diff">
      <pre>
        {diff.lines.map((line, n) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines never reorder
            key={n}
            className={line.sign === '+' ? 'diff__in' : line.sign === '-' ? 'diff__out' : undefined}
          >
            <span className="diff__sign">{line.sign}</span>
            {line.text}
            {'\n'}
          </span>
        ))}
      </pre>
      {diff.cut && <p className="diff__cut">The rest of this change is not shown.</p>}
    </div>
  );
}

const pretty = (input: unknown) => {
  if (
    typeof input === 'object' &&
    input !== null &&
    'command' in input &&
    typeof input.command === 'string'
  ) {
    return input.command;
  }
  return JSON.stringify(input, null, 2);
};

function ToolRow({
  item,
  cut,
  onAnswer,
}: {
  item: Tool;
  /** The person stopped the turn while this ran: it did not fail. */
  cut: boolean;
  onAnswer: (id: string, allow: boolean) => void;
}) {
  const waiting = item.ask === 'waiting';
  const [open, setOpen] = useState(false);
  // Answered here, and the row has not changed yet: a second click must not answer again.
  const [answered, setAnswered] = useState(false);
  const answer = (allow: boolean) => {
    setAnswered(true);
    onAnswer(item.id, allow);
  };
  const diff = useMemo(() => diffOf(item.name, item.input), [item.name, item.input]);
  const count = diff && tally(diff.lines);
  const failed = !cut && item.result && !item.result.ok;
  const shown = open || waiting;
  const state = waiting ? 'waiting' : failed ? 'failed' : item.result ? 'done' : 'running';
  return (
    <div className="tool" data-state={state}>
      <button type="button" className="tool__head" onClick={() => setOpen((o) => !o)} aria-expanded={shown}>
        <span className="tool__chevron">
          <Chevron />
        </span>
        <span className="tool__summary">{item.summary}</span>
        {count && (
          <span className="tool__tally">
            {count.added > 0 && <span className="tool__added">+{count.added}</span>}
            {count.removed > 0 && <span className="tool__removed">−{count.removed}</span>}
          </span>
        )}
        {state === 'running' && <span className="tool__busy" role="status" aria-label="Running" />}
        {failed && <span className="tool__flag">Failed</span>}
        {cut && <span className="tool__flag tool__flag--quiet">Stopped</span>}
        {item.ask === 'declined' && <span className="tool__flag">Declined</span>}
      </button>
      {shown && (
        <div className="tool__body">
          {diff ? <Diff diff={diff} /> : <pre className="tool__input">{pretty(item.input)}</pre>}
          {item.result && item.result.output !== '' && (
            <pre className={failed ? 'tool__output tool__output--failed' : 'tool__output'}>
              {item.result.output}
            </pre>
          )}
        </div>
      )}
      {waiting && (
        <div className="tool__ask" role="status">
          <p>Claude asks before it does this.</p>
          <div className="tool__answers">
            <button
              type="button"
              className="button button--small"
              onClick={() => answer(false)}
              disabled={answered}
            >
              Decline
            </button>
            <button
              type="button"
              className="button button--small button--primary"
              onClick={() => answer(true)}
              disabled={answered}
            >
              Approve
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Puts the files back, once the person says yes. */
function Revert({ before, onRevert }: { before: string; onRevert: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="link-button said__revert" onClick={() => setAsking(true)}>
        <Undo />
        Revert
      </button>
    );
  return (
    <span className="said__confirm">
      Put the files back as they were before {before}?
      <button type="button" className="link-button" onClick={() => setAsking(false)}>
        Cancel
      </button>
      <button
        type="button"
        className="link-button link-button--strong"
        onClick={() => {
          setAsking(false);
          onRevert();
        }}
      >
        Revert
      </button>
    </span>
  );
}

type Said = { canRevert: boolean; onRevert: () => void };

function UserRow({ item, canRevert, onRevert }: Said & { item: Extract<Item, { kind: 'user' }> }) {
  return (
    <div className="said">
      <div className="said__bubble">
        {item.images && item.images.length > 0 && (
          <div className="said__images">
            {item.images.map((path) => (
              <img key={path} src={fileSrc(path)} alt="Attached" width={72} height={72} />
            ))}
          </div>
        )}
        {item.selected && item.selected.length > 0 && (
          <p className="said__selected">{item.selected.join(', ')}</p>
        )}
        {item.text && <p>{item.text}</p>}
      </div>
      <div className="said__meta">
        {item.local && <span>From Terminal</span>}
        {canRevert && <Revert before="this message" onRevert={onRevert} />}
      </div>
    </div>
  );
}

function EditedRow({ item, canRevert, onRevert }: Said & { item: Extract<Item, { kind: 'edited' }> }) {
  return (
    <div className="edited said">
      <div className="edited__what">
        <p className="edited__head">You changed by hand</p>
        <ul>
          {item.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </div>
      <div className="said__meta">{canRevert && <Revert before="this change" onRevert={onRevert} />}</div>
    </div>
  );
}

const took = (ms: number) =>
  ms < 60_000
    ? `${Math.max(1, Math.round(ms / 1000))}s`
    : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;

const Row = memo(function Row({
  item,
  canRevert,
  showCost,
  cut,
  onAnswer,
  onRevert,
  onOpen,
}: {
  item: Item;
  canRevert: boolean;
  showCost: boolean;
  cut: boolean;
  onAnswer: (id: string, allow: boolean) => void;
  onRevert: (turn: number) => void;
  onOpen: (id: string, n: number, reveal: boolean) => void;
}) {
  switch (item.kind) {
    case 'user':
      return <UserRow item={item} canRevert={canRevert} onRevert={() => onRevert(item.turn)} />;
    case 'edited':
      return <EditedRow item={item} canRevert={canRevert} onRevert={() => onRevert(item.turn)} />;
    case 'text':
      return <Prose text={item.text} />;
    case 'thinking':
      return (
        <details className="thinking">
          <summary>
            <Chevron />
            {item.streaming ? 'Thinking…' : 'Thought'}
          </summary>
          <p>{item.text}</p>
        </details>
      );
    case 'tool':
      return pictured(item, cut) ? (
        <PictureCard shown={item.result?.picture} onOpen={(reveal) => onOpen(item.id, 0, reveal)} />
      ) : (
        <ToolRow item={item} cut={cut} onAnswer={onAnswer} />
      );
    case 'files':
      return <FileCards files={item.files} onOpen={(n, reveal) => onOpen(item.id, n, reveal)} />;
    case 'result':
      return (
        <p className={item.ok ? 'note' : 'note note--failed'}>
          {item.ok ? 'Done' : 'Ended with an error'} in {took(item.duration_ms)}
          {showCost && item.cost_usd_micros != null && ` · $${(item.cost_usd_micros / 1_000_000).toFixed(2)}`}
        </p>
      );
    case 'stopped':
      return <p className="note">Stopped</p>;
    case 'error':
      return (
        <div className="failure" role="alert">
          <Alert />
          <p>{item.message}</p>
        </div>
      );
    case 'reverted':
      return (
        <p className="note">Files put back as they were before that step. The chat goes on from there.</p>
      );
  }
});

export function Rows({
  view,
  showCost,
  onAnswer,
  onRevert,
  onOpen,
}: {
  view: View;
  /** A turn's cost is shown to a person who pays by use; on a plan it is not their bill. */
  showCost: boolean;
  onAnswer: (id: string, allow: boolean) => void;
  onRevert: (turn: number) => void;
  /** Open the file on a row's card, or show it in the Finder. */
  onOpen: (id: string, n: number, reveal: boolean) => void;
}) {
  const last = view.items.at(-1);
  // The turn is running and nothing streams: Claude is working on its next step.
  const waiting =
    view.running &&
    last &&
    !last.streaming &&
    !(last.kind === 'tool' && (!last.result || last.ask === 'waiting'));
  // What a stopped step had written comes between it and the stop.
  const cut = (n: number) =>
    view.items[n].kind === 'tool' &&
    view.items.slice(n + 1).find((i) => i.kind !== 'files')?.kind === 'stopped';
  return (
    <div className="rows">
      {view.items.map((item, n) => (
        <Row
          key={item.id}
          item={item}
          showCost={showCost}
          cut={cut(n)}
          canRevert={
            !view.running &&
            (item.kind === 'user' || item.kind === 'edited') &&
            view.checkpoints.includes(item.turn)
          }
          onAnswer={onAnswer}
          onRevert={onRevert}
          onOpen={onOpen}
        />
      ))}
      {waiting && (
        <p className="note note--working" role="status">
          Working…
        </p>
      )}
    </div>
  );
}
