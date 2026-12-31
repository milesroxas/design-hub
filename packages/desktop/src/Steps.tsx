// A studio page's request, done by the app: what it will do and what it needs to know, then how
// far it is, then the project, or why it stopped. Claude can take it at any point but the middle.

import { type FormEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { call, pickFolder } from './api.ts';
import { INTERNAL_SPACE } from './contract.ts';
import { Wait } from './PageFrame.tsx';
import { askWords, type Doable, doSteps, type End, type Given, type Track } from './steps.ts';

const TRACKS: [Track, string, string][] = [
  ['product', 'Product', 'App screens'],
  ['website', 'Website', 'Pages on a CMS'],
  ['brand', 'Brand', 'Posts, slides and print'],
];
const NOTHING: Given = { name: '', tracks: [], into: null };

const whose = (client: string) => (client === INTERNAL_SPACE ? 'the studio’s own work' : client);

const titleOf = (ask: Doable) =>
  ask.do === 'work' ? `Work on ${ask.project}?` : `New project for ${whose(ask.client)}`;

const MAKES =
  'This makes a private GitHub repo and the project’s folder on this Mac, and makes the GitHub access changes the studio is waiting for. If only the studio’s owner can make projects, it asks them instead.';

/** What it will do, before anything is done. */
const wordsOf = (ask: Doable) =>
  ask.do === 'work'
    ? `The app gets the latest of ${ask.project}, for ${whose(ask.client)}, and opens it. If it is not on this Mac yet, it is copied to Developer in your home folder.`
    : MAKES;

function Fields({ ask, given, onGiven }: { ask: Doable; given: Given; onGiven: (to: Given) => void }) {
  const id = useId();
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
      {ask.do === 'new-project' && (
        <div className="steps__field">
          <label htmlFor={id}>Name</label>
          <input
            id={id}
            value={given.name}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => onGiven({ ...given, name: event.target.value })}
          />
        </div>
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

const ready = (ask: Doable, given: Given) =>
  ask.do === 'work' || (given.tracks.length > 0 && (ask.do !== 'new-project' || given.name.trim() !== ''));

/** The words under the title, once it has ended. */
const Ended = ({ end }: { end: Exclude<End, { end: 'open' }> }) => (
  <p className="steps__says" role={end.end === 'stopped' ? 'alert' : 'status'}>
    {end.says}
  </p>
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
  useLayoutEffect(() => dialog.current?.showModal(), []);

  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (says !== null || !ready(ask, given)) return;
    setEnd(null);
    setSays('Starting');
    onBusy(true);
    const ended = await doSteps(
      ask,
      given,
      (step) => call('studio_step', { host: ask.studio, step }),
      setSays,
    );
    onBusy(false);
    setSays(null);
    if (ended.end === 'open') onOpen(ended.folder);
    else setEnd(ended);
  };
  const folder = end?.end === 'stopped' ? end.folder : null;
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
  ended: 'asked' | 'stopped' | null;
  off: boolean;
  work: boolean;
  onOpen: (() => void) | null;
  onClaude: () => void;
  onClose: () => void;
}) {
  if (ended === 'asked')
    return (
      <div className="ask__foot">
        <button type="button" className="button" onClick={onClose}>
          Done
        </button>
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
