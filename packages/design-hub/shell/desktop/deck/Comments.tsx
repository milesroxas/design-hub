// The comments people left on this deck, beside the slides they are about. In
// a project linked to a studio they are the studio's, so a client's are here
// too; otherwise this Mac's own. New ones are pinned in the preview or on the
// shared presentation.
import { Button } from '@kit/ui';
import { useCallback, useEffect, useState } from 'react';
import { findPart } from '../../../core/deck-edit';
import { askApp } from './app';
import type { Editor } from './useEditor';

type Said = { id: string; author: string; team: string; body: string; at: string };
type Thread = Said & {
  label: string | null;
  audience: 'internal' | 'client';
  status: 'open' | 'resolved';
  url: string | null;
  target: string | null;
  replies: Said[];
};

/** The part and the slide a comment was pinned to: its own id is the last in its path. */
function whereOf(editor: Editor, { url, target }: Thread) {
  const part = target?.match(/#s-([a-z0-9-]+)(?!.*#s-)/)?.[1] ?? null;
  const found = part ? findPart(editor.deck, part) : null;
  const slide = found?.slide ?? editor.deck.slides.find((s) => url?.includes(`#/${s.id}`)) ?? null;
  return { part: found?.part.id ?? null, slide };
}

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function One({ said }: { said: Said }) {
  return (
    <div className="ed-said">
      <p className="ed-who">
        <strong>{said.author}</strong> {said.team} <time dateTime={said.at}>{day(said.at)}</time>
      </p>
      <p>{said.body}</p>
    </div>
  );
}

/** A reply, under what was said. Its words stay when it was not sent. */
function Reply({ editor, thread, onDone }: { editor: Editor; thread: Thread; onDone: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setFailed(null);
    const said = { do: 'reply', prototype: editor.prototype, thread: thread.id, body: body.trim() } as const;
    const done = await askApp(said);
    setBusy(false);
    if (!done.ok) return setFailed(done.error);
    setBody('');
    onDone();
  };
  return (
    <form
      className="ed-reply"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        className="input textarea"
        rows={2}
        aria-label={`Reply to ${thread.author}`}
        placeholder={thread.audience === 'client' ? 'Reply. The client sees it.' : 'Reply'}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {body.trim() ? (
        <Button type="submit" size="sm" label={busy ? 'Sending…' : 'Send reply'} disabled={busy} />
      ) : null}
      {failed ? (
        <p className="ed-failed" role="alert">
          {failed}
        </p>
      ) : null}
    </form>
  );
}

function ThreadCard({ editor, thread, onDone }: { editor: Editor; thread: Thread; onDone: () => void }) {
  const { part, slide } = whereOf(editor, thread);
  const { prototype } = editor;
  const show = () => {
    if (slide) editor.open(slide.id);
    if (part) editor.select([part]);
  };
  const ask = () =>
    askApp({
      do: 'say',
      text: `Work on this comment on the presentation \`${prototype}\`${slide ? `, slide \`${slide.id}\`` : ''}${part ? `, element \`${part}\`` : ''}, from ${thread.author}: “${thread.body}” (comment id \`${thread.id}\`). Tell me when it is done, and leave resolving it to me.`,
    });
  const resolve = async () => {
    await askApp({ do: 'resolve', prototype, id: thread.id, resolved: thread.status === 'open' });
    onDone();
  };
  return (
    <li className="ed-thread" data-status={thread.status}>
      <p className="ed-where">
        {thread.label ? `#${thread.label} ` : ''}
        {thread.audience === 'client' ? 'Client' : 'Internal'}
        {slide ? (
          <button type="button" onClick={show}>
            {slide.name}
          </button>
        ) : (
          <span>on a slide that is gone</span>
        )}
      </p>
      <One said={thread} />
      {thread.replies.map((reply) => (
        <One key={reply.id} said={reply} />
      ))}
      {thread.status === 'open' ? <Reply editor={editor} thread={thread} onDone={onDone} /> : null}
      <div className="ed-pairs">
        <Button size="sm" label="Ask Claude" onClick={() => void ask()} />
        <Button
          size="sm"
          label={thread.status === 'open' ? 'Resolve' : 'Reopen'}
          onClick={() => void resolve()}
        />
      </div>
    </li>
  );
}

type Read = { threads: Thread[]; store: string } | { failed: string };

type ThreadsProps = { editor: Editor; read: Extract<Read, { threads: Thread[] }>; onDone: () => void };

function Threads({ editor, read, onDone }: ThreadsProps) {
  const [all, setAll] = useState(false);
  const shown = read.threads.filter((t) => all || t.status === 'open');
  return (
    <>
      {!shown.length ? (
        <p className="ed-none">
          No open comments.{' '}
          {read.store === 'studio'
            ? 'People leave them on the shared presentation.'
            : 'Leave one from the preview.'}
        </p>
      ) : null}
      <ul className="ed-threads">
        {shown.map((thread) => (
          <ThreadCard key={thread.id} editor={editor} thread={thread} onDone={onDone} />
        ))}
      </ul>
      {read.threads.some((t) => t.status === 'resolved') ? (
        <Button
          size="sm"
          kind="tertiary"
          label={all ? 'Hide resolved' : 'Show resolved'}
          onClick={() => setAll(!all)}
        />
      ) : null}
    </>
  );
}

export function Comments({ editor }: { editor: Editor }) {
  const { prototype } = editor;
  const [read, setRead] = useState<Read | null>(null);
  const load = useCallback(async () => {
    const done = await askApp({ do: 'comments', prototype });
    setRead(
      done.ok
        ? (done as unknown as Extract<Read, { threads: Thread[] }>)
        : { failed: [done.error, done.fix].filter(Boolean).join(' ') },
    );
  }, [prototype]);
  useEffect(() => void load(), [load]);

  return (
    <aside className="ed-panel sys" aria-label="Comments">
      <div className="ed-comments-head">
        <h2>Comments</h2>
        <Button
          kind="tertiary"
          size="sm"
          icon="refresh-cw-01"
          iconSize={16}
          aria-label="Read them again"
          onClick={() => void load()}
        />
      </div>
      <div className="ed-fields">
        {read === null ? <p className="ed-none">Reading the comments…</p> : null}
        {read && 'failed' in read ? <p className="ed-failed">{read.failed}</p> : null}
        {read && 'threads' in read ? (
          <Threads editor={editor} read={read} onDone={() => void load()} />
        ) : null}
      </div>
    </aside>
  );
}
