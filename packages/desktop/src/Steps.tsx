// A studio page's request, done by the app: what it will do and what it needs to know, then how
// far it is, then the project, or why it stopped. Claude can take it on from there.

import { type ComponentProps, type FormEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { call, pickFile, pickFolder } from './api.ts';
import { INTERNAL_SPACE } from './contract.ts';
import { Wait } from './PageFrame.tsx';
import { Pick } from './Pick.tsx';
import {
  askWords,
  clientOf,
  type Doable,
  doSteps,
  type End,
  type Given,
  ready,
  remembering,
  senderOf,
  type Track,
} from './steps.ts';

const TRACKS: [Track, string, string][] = [
  ['product', 'Product', 'App screens'],
  ['website', 'Website', 'Web pages'],
  ['brand', 'Brand', 'Posts, slides and print'],
];
const NOTHING: Given = {
  name: '',
  tracks: [],
  into: null,
  client: '',
  person: '',
  address: '',
  sender: '',
  from: '',
  keyFile: null,
  test: '',
};

const isInternal = (client: string) => client === INTERNAL_SPACE;

const MAKES =
  'This creates a private GitHub repository and a folder on this Mac. It also applies any GitHub access changes waiting on the studio page. If only the studio’s owner can create projects, they get a request instead.';
const INTERNAL =
  'This is for the studio’s own projects, the ones with no client. It gets its own web address, and only people in the studio can open it.';

/** What the dialog is called, what it will do before anything is done, and its button. */
function copyOf(ask: Doable): { title: string; words: string; go: string } {
  switch (ask.do) {
    case 'work':
      return {
        title: `Get the latest version of ${ask.project}?`,
        words: `This updates ${isInternal(ask.client) ? 'the studio’s' : `${ask.client}’s`} project from GitHub and opens it. If it isn’t on this Mac yet, it’s downloaded to the Developer folder in your home folder.`,
        go: 'Get latest version',
      };
    case 'new-project':
    case 'create-project':
      return {
        title: isInternal(ask.client) ? 'New internal project' : `New project for ${ask.client}`,
        words: MAKES,
        go: 'Create project',
      };
    case 'new-client':
      return {
        title: 'New client',
        words:
          'This gives the client their own web address and copies a sign-in link for you to send them. Then it creates their first project: a private GitHub repository and a folder on this Mac. It also applies any GitHub access changes waiting on the studio page.',
        go: 'Add client',
      };
    case 'finish-client':
      return {
        title: `Finish adding ${ask.client}?`,
        words:
          'Their web address wasn’t working yet. This checks it again, sets up anything missing and copies a sign-in link for you to send them.',
        go: 'Finish adding',
      };
    case 'internal':
      return { title: 'Set up a space for internal projects?', words: INTERNAL, go: 'Set up' };
    case 'finish-internal':
      return {
        title: 'Finish setting up the space for internal projects?',
        words: INTERNAL,
        go: 'Finish setup',
      };
    case 'github':
      return {
        title: 'Change who has access on GitHub?',
        words:
          'This adds and removes people on the studio’s GitHub repositories, as listed on the studio page. It uses the GitHub account signed in on this Mac.',
        go: 'Change access',
      };
    case 'update':
      return {
        title: 'Update the studio?',
        words:
          'This puts the newest Design Hub on the studio’s site, for the studio’s people and every client. It is built on this Mac first, and the site stays up meanwhile.',
        go: 'Update it',
      };
    case 'email':
      return {
        title: 'Turn on email sign-in?',
        words:
          'People can then sign in with a code sent to their email. This sets up Resend, the service that sends the emails, then sends a test and updates the studio’s site.',
        go: 'Turn on',
      };
  }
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
        label="Client name"
        value={given.client}
        maxLength={80}
        onChange={(event) => onGiven({ ...given, client: event.target.value })}
      />
      <Field
        label="First person to invite"
        value={given.person}
        maxLength={80}
        onChange={(event) => onGiven({ ...given, person: event.target.value })}
      />
      <Field
        label="Web address"
        value={given.address}
        placeholder={host}
        spellCheck={false}
        maxLength={63}
        note={`${host || 'name'}.${apex}. Anyone can find this address in public records, so use a code name if the client is confidential.`}
        onChange={(event) => onGiven({ ...given, address: event.target.value })}
      />
    </>
  );
}

type Form = { ask: Doable; given: Given; onGiven: (to: Given) => void };

/** Email sign-in's own. The key stays in its file: only its path is ever here. */
function EmailFields({ ask, given, onGiven }: Form) {
  const pick = async () => {
    const keyFile = await pickFile('Choose the file with your Resend API key');
    if (keyFile) onGiven({ ...given, keyFile });
  };
  return (
    <>
      <Field
        label="Sender name"
        value={given.sender}
        maxLength={80}
        note="People see this in their inbox. Your studio’s name works well."
        onChange={(event) => onGiven({ ...given, sender: event.target.value })}
      />
      <Field
        label="Sender email"
        value={given.from}
        placeholder={senderOf(ask.studio, { ...given, from: '' })}
        spellCheck={false}
        onChange={(event) => onGiven({ ...given, from: event.target.value })}
      />
      <Field
        label="Send a test email to"
        type="email"
        value={given.test}
        onChange={(event) => onGiven({ ...given, test: event.target.value })}
      />
      <div className="steps__into">
        <p>
          Resend API key file: <strong>{given.keyFile ?? 'the studio’s current one'}</strong>
        </p>
        <button type="button" className="button" onClick={pick}>
          Choose
        </button>
      </div>
      <p>
        First time? Create an API key with full access at resend.com, paste it into a plain text file and
        choose that file. The key is never shown or given to Claude.
      </p>
    </>
  );
}

/** What it asks first, when it asks anything. */
function Fields(form: Form) {
  const { ask, given, onGiven } = form;
  switch (ask.do) {
    case 'new-client':
    case 'new-project':
    case 'create-project':
      return <ProjectFields {...form} />;
    case 'finish-client':
      return (
        <Field
          label="First person to invite"
          value={given.person}
          maxLength={80}
          onChange={(event) => onGiven({ ...given, person: event.target.value })}
        />
      );
    case 'email':
      return <EmailFields {...form} />;
    default:
      return null;
  }
}

function ProjectFields({ ask, given, onGiven }: Form) {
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
          label={ask.do === 'new-client' ? 'First project name' : 'Project name'}
          value={given.name}
          maxLength={80}
          onChange={(event) => onGiven({ ...given, name: event.target.value })}
        />
      )}
      <fieldset className="steps__field">
        <legend>What are you making? Choose all that apply.</legend>
        {TRACKS.map(([track, label, note]) => (
          <label key={track} className="steps__track">
            <input type="checkbox" checked={given.tracks.includes(track)} onChange={() => toggle(track)} />
            {label} <span>{note}</span>
          </label>
        ))}
      </fieldset>
      <div className="steps__into">
        <p>
          Save it in <strong>{given.into ?? 'Developer, in your home folder'}</strong>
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
        <p>Add this record where you manage your domain, then try again:</p>
        {end.records.map((record) => (
          <code key={record}>{record}</code>
        ))}
      </>
    )}
  </div>
);

export function Steps({
  ask: asked,
  clients,
  onClaude,
  onOpen,
  onBusy,
  onClose,
}: {
  ask: Doable;
  /** Who a new project can be for, when the person picks that here. */
  clients: { client: string; name: string }[];
  /** Claude takes it from here, with these words. */
  onClaude: (words: string) => void;
  onOpen: (folder: string) => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [ask, setAsk] = useState(asked);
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
  const { title, words, go } = copyOf(ask);
  const picks = ask.do === 'new-project' && clients.length > 0;
  return createPortal(
    <dialog
      ref={dialog}
      className="ask ask--steps"
      aria-labelledby={id}
      onCancel={(event) => says !== null && event.preventDefault()}
      // A second Escape closes a dialog whatever its cancel says: at work, it opens again.
      onClose={() => (says === null ? onClose() : dialog.current?.showModal())}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form onSubmit={start}>
        <h2 id={id}>{picks ? 'New project' : title}</h2>
        {says !== null && (
          <div className="steps__says">
            <Wait>{says}</Wait>
          </div>
        )}
        {says === null && end && <Ended end={end} />}
        {says === null && !end && (
          <>
            <p>{words}</p>
            {picks && ask.do === 'new-project' && (
              <div className="steps__field">
                <span id={`${id}-client`}>Client</span>
                <Pick
                  label="Client"
                  describedBy={`${id}-more`}
                  options={clients.map(({ client, name }) => ({ value: client, label: name }))}
                  value={ask.client}
                  onPick={(client) => setAsk({ ...ask, client })}
                />
                <p id={`${id}-more`}>
                  This lists clients with a project on this Mac. For another client, start from the studio
                  page.
                </p>
              </div>
            )}
            <Fields ask={ask} given={given} onGiven={setGiven} />
          </>
        )}
        {says === null && (
          <Foot
            ended={end?.end ?? null}
            off={!ready(ask, given)}
            go={go}
            onOpen={folder ? () => onOpen(folder) : null}
            // The app does it all itself, so Claude is the way on only from where it stopped.
            onClaude={!end ? null : () => onClaude(askWords(ask, given, end))}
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
  go,
  onOpen,
  onClaude,
  onClose,
}: {
  ended: 'told' | 'stopped' | null;
  off: boolean;
  /** The button that starts it. */
  go: string;
  onOpen: (() => void) | null;
  onClaude: (() => void) | null;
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
            Open project
          </button>
        )}
      </div>
    );
  return (
    <div className="ask__foot">
      <button type="button" className="button" onClick={onClose}>
        {ended ? 'Close' : 'Cancel'}
      </button>
      {onClaude && (
        <button type="button" className={ended ? 'button button--primary' : 'button'} onClick={onClaude}>
          Ask Claude
        </button>
      )}
      {onOpen && (
        <button type="button" className="button" onClick={onOpen}>
          Open project
        </button>
      )}
      {!onOpen && (
        <button type="submit" className={ended ? 'button' : 'button button--primary'} disabled={off}>
          {ended ? 'Try again' : go}
        </button>
      )}
    </div>
  );
}
