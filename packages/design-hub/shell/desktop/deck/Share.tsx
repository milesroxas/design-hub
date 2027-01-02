// The presentation for other people: who can see it, and publishing it. What
// they see is the last published version, so a change here is published with
// the deck. A PDF is the other way out, for someone who gets no link.
import { Button } from '@kit/ui';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { DeckAudience, DeckDone } from '../../../core/desktop';
import { type DeckFor, PASSWORD } from '../../../core/review/decks';
import { askApp } from './app';
import type { Editor } from './useEditor';

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

type Choice = { value: DeckFor; label: string; words: string };
const choicesFor = ({ client }: DeckAudience): Choice[] => [
  { value: 'internal', label: 'Internal', words: 'Only people in the studio' },
  ...(client ? [{ value: 'client' as const, label: 'Client', words: `People at ${client}, signed in` }] : []),
  { value: 'public', label: 'Public', words: 'Anyone with the link' },
  { value: 'password', label: 'Password', words: 'Anyone with the link and the password' },
];

const listed = (names: string[]) => new Intl.ListFormat('en').format(names);

/** What the prototypes on its slides are to the people chosen: seen with it, or an empty space. */
function Shows({ editor, audience, to }: { editor: Editor; audience: DeckAudience; to: DeckFor }) {
  const { shows, client } = audience;
  const titled = (some: typeof shows) =>
    listed(some.map((s) => editor.prototypes.find((p) => p.slug === s.prototype)?.title ?? s.prototype));
  const hidden = shows.filter((s) => s.for === 'internal');
  if (to === 'client' && hidden.length)
    return (
      <p>
        People at {client} will see an empty space instead of {titled(hidden)}, because only the studio can
        see {hidden.length === 1 ? 'it' : 'them'}. To show {hidden.length === 1 ? 'it' : 'them'}, change who
        can see {hidden.length === 1 ? 'that prototype' : 'those prototypes'} first.
      </p>
    );
  if ((to === 'public' || to === 'password') && shows.length)
    return <p>Anyone with the link can also use the prototypes on its slides: {titled(shows)}.</p>;
  return null;
}

function Password({
  who,
  value,
  onChange,
}: {
  who: DeckAudience['who'];
  value: string;
  onChange: (v: string) => void;
}) {
  const set = who.for === 'password';
  if (set && !who.mine) return <p>{who.by} set the password, and only they can change it.</p>;
  return (
    <label className="ed-field">
      {set ? 'New password (leave empty to keep the current one)' : 'Password'}
      <input
        className="input"
        type="text"
        autoComplete="off"
        spellCheck={false}
        minLength={PASSWORD.min}
        maxLength={PASSWORD.max}
        required={!set}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Link({ url }: { url: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = () => {
    field.current?.select();
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(url))
      .then(
        () => setCopied('Copied'),
        () => setCopied('Press ⌘C'),
      );
  };
  return (
    <div className="ed-link">
      <input
        ref={field}
        className="input"
        aria-label="Link"
        readOnly
        value={url}
        onFocus={(e) => e.target.select()}
      />
      <Button label={copied ?? 'Copy link'} onClick={copy} />
    </div>
  );
}

/** A refusal: `error` is for the person, `fix` for Claude. */
type Stopped = Extract<DeckDone, { ok: false }>;
type Busy = 'publish' | 'set' | 'pdf' | null;

/** Everything the dialog can have done, one at a time, and what the last one said. */
function useSharing(editor: Editor) {
  const { prototype, save } = editor;
  const [audience, setAudience] = useState<DeckAudience | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failed, setFailed] = useState<Stopped | null>(null);
  const [published, setPublished] = useState(false);
  const run = useCallback(
    async (what: Busy, ask: () => Promise<DeckDone>) => {
      setBusy(what);
      setFailed(null);
      await save();
      const done = await ask();
      setBusy(null);
      setFailed(done.ok ? null : done);
      return done;
    },
    [save],
  );
  const read = useCallback(async () => {
    const done = await askApp({ do: 'audience', prototype });
    if (done.ok) setAudience(done as unknown as DeckAudience);
    else setFailed(done);
  }, [prototype]);
  useEffect(() => void read(), [read]);

  const set = async (what: 'publish' | 'set', to: DeckFor, password: string) => {
    const who = { prototype, for: to, ...(password ? { password } : {}) };
    const done = await run(what, () => askApp({ do: what === 'publish' ? 'share' : 'audience', ...who }));
    if (done.ok) setAudience(done as unknown as DeckAudience);
    // Who sees it may be set already, though publishing stopped.
    else void read();
    setPublished(done.ok && what === 'publish');
    return done.ok;
  };
  const pdf = async () => {
    const done = await run('pdf', () => askApp({ do: 'export', prototype }));
    const file = done.ok ? (done.files as string[])[0] : null;
    if (!file) return;
    const shown = await askApp({ do: 'show', file });
    if (!shown.ok) setFailed(shown);
  };
  return { audience, busy, failed, published, set, pdf };
}

const said = ({ shared }: DeckAudience) =>
  shared
    ? `${shared.mine ? 'You' : shared.by} last published this project on ${day(shared.at)}.`
    : 'This project has not been published yet.';

function Who({ audience, to, onTo }: { audience: DeckAudience; to: DeckFor; onTo: (to: DeckFor) => void }) {
  return (
    <fieldset className="ed-choices">
      <legend>Who can see it</legend>
      {choicesFor(audience).map(({ value, label, words }) => (
        <label key={value}>
          <input type="radio" name="who" checked={to === value} onChange={() => onTo(value)} />
          <span>
            {label}
            <small>{words}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Foot({ busy, closes, onStop }: { busy: Busy; closes: boolean; onStop: () => void }) {
  return (
    <div className="ed-ask-foot">
      {closes ? <Button label="Stop sharing" disabled={busy !== null} onClick={onStop} /> : null}
      <Button
        type="submit"
        kind="primary"
        label={busy === 'publish' ? 'Publishing…' : 'Publish'}
        disabled={busy !== null}
      />
    </div>
  );
}

type FormProps = { editor: Editor; sharing: ReturnType<typeof useSharing>; audience: DeckAudience };

function Form({ editor, sharing, audience }: FormProps) {
  const { busy, published, set } = sharing;
  const [picked, setPicked] = useState<DeckFor | null>(null);
  const [password, setPassword] = useState('');
  const to = picked ?? audience.who.for;
  const go = async (what: 'publish' | 'set') => {
    if (await set(what, to, to === 'password' ? password : '')) setPassword('');
  };
  // Closing a presentation to people needs nothing published.
  const closes = audience.shared !== null && to === 'internal' && audience.who.for !== 'internal';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void go('publish');
      }}
    >
      <Who audience={audience} to={to} onTo={setPicked} />
      {to === 'password' ? <Password who={audience.who} value={password} onChange={setPassword} /> : null}
      <Shows editor={editor} audience={audience} to={to} />
      {audience.shared && to === audience.who.for ? <Link url={audience.who.url} /> : null}
      <p>
        This publishes all of {audience.project}, not only this presentation. People see this version until
        you publish again. They never see your speaker notes. {said(audience)}
      </p>
      <p role="status">
        {published && to === audience.who.for ? 'Published. The link shows this version now.' : null}
      </p>
      <Foot busy={busy} closes={closes} onStop={() => void go('set')} />
    </form>
  );
}

/** What stopped it, and Claude to sort it out: most stops are the project's git, which this editor does not touch. */
function Failed({ editor, failed, onClose }: { editor: Editor; failed: Stopped; onClose: () => void }) {
  const ask = () => {
    void askApp({
      do: 'say',
      text: `Publishing the presentation \`${editor.prototype}\` from the editor stopped: “${failed.error}”${failed.fix ? ` (${failed.fix})` : ''} Sort that out and share the project (miles-deploy). Save my work first if it needs that. Ask me before replacing anyone else’s work.`,
    });
    onClose();
  };
  return (
    <div className="ed-stopped" role="alert">
      <p className="ed-failed">{failed.error}</p>
      <Button size="sm" label="Ask Claude" onClick={ask} />
    </div>
  );
}

export function Share({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const sharing = useSharing(editor);
  const { audience, busy, failed, pdf } = sharing;
  useLayoutEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="ed-ask ed-share sys" aria-labelledby={id} onClose={onClose}>
      <header>
        <h2 id={id}>Share “{editor.title}”</h2>
        <Button
          kind="tertiary"
          size="sm"
          icon="x-close"
          iconSize={16}
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        />
      </header>
      {audience ? <Form editor={editor} sharing={sharing} audience={audience} /> : null}
      {audience || failed ? null : <p>Checking who can see it…</p>}
      {failed ? <Failed editor={editor} failed={failed} onClose={onClose} /> : null}
      {editor.deck.format === 'rich' ? null : (
        <div className="ed-pdf">
          <p>To send it as a file. Videos become still images.</p>
          <Button
            size="sm"
            label={busy === 'pdf' ? 'Making the PDF…' : 'Export as PDF'}
            disabled={busy !== null}
            onClick={() => void pdf()}
          />
        </div>
      )}
    </dialog>
  );
}
