// A chat's rows: one per item, updated in place while a turn streams.

import { type MouseEvent, memo, useMemo, useState } from 'react';
import { call, fileSrc, type Item } from './api.ts';
import { FileCards, PictureCard } from './Cards.tsx';
import { diffOf, type FileDiff, tally } from './diff.ts';
import { Alert, Chevron, Undo } from './icons.tsx';
import { attachedName, howWords, questionsOf, SCREENSHOT, type ToolItem, took } from './library.ts';
import { render } from './markdown.ts';
import { Answered } from './Questions.tsx';

/** Whether a step is a picture that is here, or on its way. */
const pictured = (item: ToolItem, cut: boolean) =>
  item.name === SCREENSHOT && (item.result ? Boolean(item.result.picture) : !item.ask && !cut);

/** A link in an answer opens in a window of its own, never in the app's. */
export const openLink = (event: MouseEvent) => {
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

export function Diff({ diff }: { diff: FileDiff }) {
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

export const pretty = (input: unknown) => {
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
}: {
  item: ToolItem;
  /** The person stopped the turn while this ran: it did not fail. */
  cut: boolean;
}) {
  const [open, setOpen] = useState(false);
  const diff = useMemo(() => diffOf(item.name, item.input), [item.name, item.input]);
  const count = diff && tally(diff.lines);
  const asked = questionsOf(item).length > 0;
  // A question no one answered did not fail.
  const failed = !asked && !cut && item.result && !item.result.ok;
  const state = failed ? 'failed' : item.result ? 'done' : 'running';
  return (
    <div className="tool" data-state={state}>
      <button type="button" className="tool__head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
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
        {asked && !cut && item.result?.ok === false && (
          <span className="tool__flag tool__flag--quiet">Not answered</span>
        )}
        {!asked && item.ask === 'declined' && <span className="tool__flag">Declined</span>}
      </button>
      {open && asked && (
        <div className="tool__body">
          <Answered item={item} />
        </div>
      )}
      {open && !asked && (
        <div className="tool__body">
          {diff ? <Diff diff={diff} /> : <pre className="tool__input">{pretty(item.input)}</pre>}
          {item.result && item.result.output !== '' && (
            <pre className={failed ? 'tool__output tool__output--failed' : 'tool__output'}>
              {item.result.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** Puts the files back, once the person says yes. */
function Revert({ asks, onRevert }: { asks: string; onRevert: () => void }) {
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
      {asks}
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
  const how = howWords(item.model, item.effort);
  return (
    <div className="said">
      <div className="said__bubble">
        {item.images && item.images.length > 0 && (
          <div className="said__images">
            {item.images.map((path) =>
              path.endsWith('.pdf') ? (
                <span key={path} className="said__file">
                  {attachedName(path)}
                </span>
              ) : (
                <img key={path} src={fileSrc(path)} alt="Attached" width={72} height={72} />
              ),
            )}
          </div>
        )}
        {item.selected && item.selected.length > 0 && (
          <p className="said__selected">{item.selected.join(', ')}</p>
        )}
        {item.text && <p>{item.text}</p>}
      </div>
      <div className="said__meta">
        {canRevert && <Revert asks="Undo every file change made since this message?" onRevert={onRevert} />}
        {item.local && <span>From Terminal</span>}
        {how && <span>{how}</span>}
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
      <div className="said__meta">
        {canRevert && <Revert asks="Undo this change and every file change after it?" onRevert={onRevert} />}
      </div>
    </div>
  );
}

const Row = memo(function Row({
  item,
  canRevert,
  cut,
  onRevert,
  onOpen,
}: {
  item: Item;
  canRevert: boolean;
  cut: boolean;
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
        <ToolRow item={item} cut={cut} />
      );
    case 'files':
      return <FileCards files={item.files} onOpen={(n, reveal) => onOpen(item.id, n, reveal)} />;
    case 'result':
      return (
        <p className={item.ok ? 'note' : 'note note--failed'}>
          {item.ok ? 'Done' : 'Ended with an error'} in {took(item.duration_ms)}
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

/** The steps a stop cut short: what a stopped step had written comes between it and the stop. */
export const cutOf = (items: readonly Item[]): ReadonlySet<string> =>
  new Set(
    items
      .filter(
        (item, n) =>
          item.kind === 'tool' && items.slice(n + 1).find((i) => i.kind !== 'files')?.kind === 'stopped',
      )
      .map((i) => i.id),
  );

export type RowsDo = {
  onRevert: (turn: number) => void;
  /** Open the file on a row's card, or show it in the Finder. */
  onOpen: (id: string, n: number, reveal: boolean) => void;
};

export function Rows({
  items,
  cut,
  reverts,
  onRevert,
  onOpen,
}: RowsDo & {
  items: readonly Item[];
  cut: ReadonlySet<string>;
  /** The turns whose files can be put back now. */
  reverts: readonly number[];
}) {
  return (
    <div className="rows">
      {items.map((item) => (
        <Row
          key={item.id}
          item={item}
          cut={cut.has(item.id)}
          canRevert={(item.kind === 'user' || item.kind === 'edited') && reverts.includes(item.turn)}
          onRevert={onRevert}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
