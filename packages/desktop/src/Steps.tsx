// A studio page's request, done by the app: what it will do and what it needs to know, then how
// far it is, then the project, or why it stopped. Claude can take it at any point but the middle.

import { type ComponentProps, type FormEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { call, pickFolder } from './api.ts';
import { INTERNAL_SPACE } from './contract.ts';
import { Wait } from './PageFrame.tsx';
import {
  askWords,
  clientOf,
  type Doable,
  doSteps,
  type End,
  type Given,
  ready,
  remembering,
  type Track,
} from './steps.ts';

const TRACKS: [Track, string, string][] = [
  ['product', 'Product', 'App screens'],
  ['website', 'Website', 'Pages on a CMS'],
  ['brand', 'Brand', 'Posts, slides and print'],
];
const NOTHING: Given = { name: '', tracks: [], into: null, client: '', person: '', address: '' };

const whose = (client: string) => (client === INTERNAL_SPACE ? 'the studio’s own work' : client);

function titleOf(ask: Doable) {
  if (ask.do === 'new-client') return 'New client';
  return ask.do === 'work' ? `Work on ${ask.project}?` : `New project for ${whose(ask.client)}`;
}

const MAKES =
  'This makes a private GitHub repo and the project’s folder on this Mac, and makes the GitHub access changes the studio is waiting for. If only the studio’s owner can make projects, it asks them instead.';

const ADDS =
  'This adds the client to the studio with an address of its own, a DNS record included, and puts its first person’s sign-in link on your clipboard. Then it makes their first project: a private GitHub repo and a folder on this Mac, with the GitHub access changes the studio is waiting for.';

/** What it will do, before anything is done. */
function wordsOf(ask: Doable) {
  if (ask.do === 'new-client') return ADDS;
  return ask.do === 'work'
    ? `The app gets the latest of ${ask.project}, for ${whose(ask.client)}, and opens it. If it is not on this Mac yet, it is copied to Developer in your home folder.`
    : MAKES;
}

function Field({
  label,
  note,
  ...input
}: { label: string; note?: string } & Omit<ComponentProps<'input'>, 'id'>) {
  const id = useId();
  return (
    <div className="steps__field">
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" aria-describedby={note ? `${id}-note` : undefined} {...input} />
      {note && <p id={`${id}-note`}>{note}</p>}
    </div>
  );
}

/** A new client's own: its name, its first person and its address. */
function ClientFields({
  apex,
  given,
  onGiven,
}: {
  apex: string;
  given: Given;
  onGiven: (to: Given) => void;
}) {
  const { host } = clientOf(given);
  return (
    <>
      <Field
        label="Client’s name"
        value={given.client}
        maxLength={80}
        onChange={(event) => onGiven({ ...given, client: event.target.value })}
      />
      <Field
        label="Their first person"
        value={given.person}
        maxLength={80}
        onChange={(event) => onGiven({ ...given, person: event.target.value })}
      />
      <Field
        label="Address"
        value={given.address}
        placeholder={host}
        spellCheck={false}
        maxLength={63}
        note={`${host || 'name'}.${apex}. It can be seen in public certificate lists, so use a code name if the client is secret.`}
        onChange={(event) => onGiven({ ...given, address: event.target.value })}
      />
    </>
  );
}

function Fields({ ask, given, onGiven }: { ask: Doable; given: Given; onGiven: (to: Given) => void }) {
  const pick = async () => {
    const into = await pickFolder();
    if (into) onGiven({ ...given, into });
  };
  const toggle = (track: Track) =>
    onGiven({
      ...given,
      tracks: given.tracks.includes(track)
        ? given.tracks.filter((t) => t !== track)
        : [...given.tracks, track],
    });
  return (
    <>
      {ask.do === 'new-client' && (
        <ClientFields apex={ask.studio.replace(/^studio\./, '')} given={given} onGiven={onGiven} />
      )}
      {ask.do !== 'create-project' && (
        <Field
          label={ask.do === 'new-client' ? 'First project’s name' : 'Name'}
          value={given.name}
          maxLength={80}
          onChange={(event) => onGiven({ ...given, name: event.target.value })}
        />
      )}
      <fieldset className="steps__field">
        <legend>What is it? Pick all that apply.</legend>
        {TRACKS.map(([track, label, note]) => (
          <label key={track} className="steps__track">
            <input type="checkbox" checked={given.tracks.includes(track)} onChange={() => toggle(track)} />
            {label} <span>{note}</span>
          </label>
        ))}
      </fieldset>
      <div className="steps__into">
        <p>
          Its folder goes in <strong>{given.into ?? 'Developer, in your home folder'}</strong>
        </p>
        <button type="button" className="button" onClick={pick}>
          Change
        </button>
      </div>
    </>
  );
}

/** The words under the title, once it has ended. */
const Ended = ({ end }: { end: Exclude<End, { end: 'open' }> }) => (
  <div className="steps__says" role={end.end === 'stopped' ? 'alert' : 'status'}>
    <p>{end.says}</p>
    {end.end === 'stopped' && end.records.length > 0 && (
      <>
        <p>Add this at your DNS provider, then try again:</p>
        {end.records.map((record) => (
          <code key={record}>{record}</code>
        ))}
      </>
    )}
  </div>
);

export function Steps({
  ask,
  onClaude,
  onOpen,
  onBusy,
  onClose,
}: {
  ask: Doable;
  /** Claude takes it from here, with these words. */
  onClaude: (words: string) => void;
  onOpen: (folder: string) => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [given, setGiven] = useState(NOTHING);
  /** What it does now, or null while it does nothing. */
  const [says, setSays] = useState<string | null>(null);
  const [end, setEnd] = useState<Exclude<End, { end: 'open' }> | null>(null);
  /** Kept while the dialog is open: another try goes on from what this one made. */
  const [run] = useState(() => remembering((step) => call('studio_step', { host: ask.studio, step })));
  useLayoutEffect(() => dialog.current?.showModal(), []);

  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (says !== null || !ready(ask, given)) return;
    setEnd(null);
    setSays('Starting');
    onBusy(true);
    const ended = await doSteps(ask, given, run, setSays);
    onBusy(false);
    setSays(null);
    if (ended.end === 'open') onOpen(ended.folder);
    else setEnd(ended);
  };
  const folder = end?.folder ?? null;
  return createPortal(
    <dialog
      ref={dialog}
      className="ask steps"
      aria-labelledby={id}
      onCancel={(event) => says !== null && event.preventDefault()}
      // A second Escape closes a dialog whatever its cancel says: at work, it opens again.
      onClose={() => (says === null ? onClose() : dialog.current?.showModal())}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form onSubmit={start}>
        <h2 id={id}>{titleOf(ask)}</h2>
        {says !== null && (
          <div className="steps__says">
            <Wait>{says}</Wait>
          </div>
        )}
        {says === null && end && <Ended end={end} />}
        {says === null && !end && (
          <>
            <p>{wordsOf(ask)}</p>
            {ask.do !== 'work' && <Fields ask={ask} given={given} onGiven={setGiven} />}
          </>
        )}
        {says === null && (
          <Foot
            ended={end?.end ?? null}
            off={!ready(ask, given)}
            work={ask.do === 'work'}
            onOpen={folder ? () => onOpen(folder) : null}
            onClaude={() => onClaude(askWords(ask, given, end))}
            onClose={onClose}
          />
        )}
      </form>
    </dialog>,
    document.body,
  );
}

/** Cancel is first, so a Return meant for the window before this one starts nothing. */
function Foot({
  ended,
  off,
  work,
  onOpen,
  onClaude,
  onClose,
}: {
  ended: 'told' | 'stopped' | null;
  off: boolean;
  work: boolean;
  onOpen: (() => void) | null;
  onClaude: () => void;
  onClose: () => void;
}) {
  if (ended === 'told')
    return (
      <div className="ask__foot">
        <button type="button" className="button" onClick={onClose}>
          Done
        </button>
        {onOpen && (
          <button type="button" className="button button--primary" onClick={onOpen}>
            Open the project
          </button>
        )}
      </div>
    );
  return (
    <div className="ask__foot">
      <button type="button" className="button" onClick={onClose}>
        {ended ? 'Close' : 'Cancel'}
      </button>
      <button type="button" className={ended ? 'button button--primary' : 'button'} onClick={onClaude}>
        Ask Claude
      </button>
      {onOpen && (
        <button type="button" className="button" onClick={onOpen}>
          Open it
        </button>
      )}
      {!onOpen && (
        <button type="submit" className={ended ? 'button' : 'button button--primary'} disabled={off}>
          {ended ? 'Try again' : work ? 'Get it' : 'Make it'}
        </button>
      )}
    </div>
  );
}
