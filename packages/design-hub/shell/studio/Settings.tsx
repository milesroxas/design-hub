// A hub's Settings page (#/settings): on the studio hub, the studio's name and
// logo (the owner changes them; a member sees them) and the person's own
// settings; on a client's hub, the person's own alone. A logo is shrunk here
// before it is sent (logo.ts), so any picture a person has works. Saving
// reads the hub's data again, so the sidebar shows the change at once.
import { setAppearance, useAppearance } from '@kit/prefs';
import { Button, Segmented, Toaster, toast } from '@kit/ui';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import type { Brand } from '../../core/review/brand';
import { LIMITS, type Role } from '../../core/review/model';
import { AgentPrompt } from '../AgentPrompt';
import { canPickAsk, setAskWith, useAskWith } from '../ask';
import { call, type Me } from '../review/client';
import { logoUpload } from './logo';

type Props = {
  me: Me | null;
  role: Role | null;
  brand: Brand | null;
  /** The studio hub's page holds the studio's part; a client's hub, only the person's own. */
  studio: boolean;
  /** Read the hub's data again, after a save. */
  onSaved: () => void;
};

export function Settings({ me, role, brand, studio, onSaved }: Props) {
  return (
    <div className="set">
      {studio ? <StudioPart brand={brand} owns={role === 'owner'} onSaved={onSaved} /> : null}
      {me ? <YouPart me={me} onSaved={onSaved} studio={studio} owns={role === 'owner'} /> : null}
      {me?.kind === 'studio' && canPickAsk() ? <ClaudePart /> : null}
      <ThemePart />
      <Toaster />
    </div>
  );
}

/** A refusal in the person's words: the server's sentence, else a plain one. */
const said = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'That did not save. Try again in a minute.';

/** One group of settings: a heading, a line under it, and its rows. */
function Part({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="set-part" aria-labelledby={id}>
      <header className="set-head">
        <h2 id={id}>{title}</h2>
        {lead ? <p>{lead}</p> : null}
      </header>
      <div className="set-rows">{children}</div>
    </section>
  );
}

/** One setting: its label and hint on the left, its control on the right; one column on a phone. */
function Row({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="set-row">
      <div className="set-label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <p>{label}</p>}
        {typeof hint === 'string' ? (
          <p className="set-hint">{hint}</p>
        ) : hint ? (
          <div className="set-hint">{hint}</div>
        ) : null}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/** The studio's name and logo: the owner's to change, shown to a member as they are. */
function StudioPart({ brand, owns, onSaved }: { brand: Brand | null; owns: boolean; onSaved: () => void }) {
  return (
    <Part
      title="Studio"
      lead={
        owns
          ? 'Your clients see this name and logo on their hub and when they sign in.'
          : 'Clients see this name and logo. Only the studio’s owner can change them.'
      }
    >
      <Row
        label="Logo"
        hint={
          owns ? (
            <>
              <p>PNG, JPEG or SVG. A wide logo shows without the name.</p>
              <AgentPrompt
                ask={{ do: 'brand', studio: location.host }}
                kind="tertiary"
                size={null}
                label="Or set it with Claude"
                buttonClassName="set-inline"
              />
            </>
          ) : undefined
        }
      >
        <LogoField brand={brand} owns={owns} onSaved={onSaved} />
      </Row>
      <NameRow
        label="Name"
        value={brand?.name ?? ''}
        max={LIMITS.team}
        readOnly={!owns}
        save={(name) => call('studio.brand', { name })}
        onSaved={onSaved}
      />
    </Part>
  );
}

/** The logo's two actions and how they stand: Upload saves the file chosen; Remove keeps the old file a moment for the toast's Undo. */
function useLogo(onSaved: () => void) {
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = (
    what: 'upload' | 'remove',
    body: () => Promise<Record<string, unknown>>,
    after?: () => void,
  ) => {
    setBusy(what);
    setError(null);
    body()
      .then((b) => call('studio.brand', b))
      .then(
        () => {
          onSaved();
          after?.();
        },
        (e: unknown) => setError(said(e)),
      )
      .finally(() => setBusy(null));
  };
  const upload = (file: File) => send('upload', async () => ({ logo: await logoUpload(file) }));
  const remove = (src: string) => {
    let kept: Blob | null = null;
    const undo = () => kept && upload(new File([kept], 'logo', { type: kept.type }));
    send(
      'remove',
      async () => {
        kept = await fetch(src).then(
          (r) => (r.ok ? r.blob() : null),
          () => null,
        );
        return { logo: null };
      },
      () => toast('Logo removed.', kept ? { action: { label: 'Undo', onClick: undo } } : undefined),
    );
  };
  return { busy, error, upload, remove };
}

/**
 * The logo: a preview, then Upload (Replace once there is one) and Remove.
 * Choosing a file saves it; there is no second step. A refusal sits under
 * the buttons.
 */
function LogoField({ brand, owns, onSaved }: { brand: Brand | null; owns: boolean; onSaved: () => void }) {
  const logo = brand?.logo ?? null;
  return (
    <div className="set-logo">
      <span className="set-logo-tile" data-wide={logo?.wide || undefined}>
        {logo ? <img src={logo.src} alt="" /> : <span className="set-logo-none">No logo</span>}
      </span>
      {owns ? <LogoActions src={logo?.src ?? null} onSaved={onSaved} /> : null}
    </div>
  );
}

function LogoActions({ src, onSaved }: { src: string | null; onSaved: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const { busy, error, upload, remove } = useLogo(onSaved);
  const chosen = (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (file) upload(file);
  };
  return (
    <div className="set-logo-side">
      <div className="set-actions">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => chosen(e.currentTarget.files?.[0])}
        />
        <Button
          kind="secondary"
          size="sm"
          label={src ? 'Replace' : 'Upload'}
          busy={busy === 'upload'}
          disabled={busy === 'remove'}
          aria-describedby={error ? errorId : undefined}
          onClick={() => input.current?.click()}
        />
        {src ? (
          <Button
            kind="tertiary"
            size="sm"
            label="Remove"
            busy={busy === 'remove'}
            disabled={busy === 'upload'}
            onClick={() => remove(src)}
          />
        ) : null}
      </div>
      <Refusal id={errorId} error={error} />
    </div>
  );
}

/** A refusal under a control, read out as it lands. */
const Refusal = ({ id, error }: { id: string; error: string | null }) =>
  error ? (
    <p id={id} className="set-error" role="alert">
      {error}
    </p>
  ) : null;

/**
 * A name being edited: what is typed, whether Save wakes, and the save. A
 * saved name lands as a new value: the field takes it, and Save rests only
 * then. Focus stays in the field, so Enter or Save never drops it on the page.
 */
function useNameEdit(value: string, save: (name: string) => Promise<unknown>, onSaved: () => void) {
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState(value);
  if (last !== value) {
    setLast(value);
    setName(value);
    setBusy(false);
  }
  const typed = name.trim();
  const changed = typed !== value && typed !== '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setError(null);
    field.current?.focus();
    save(typed).then(onSaved, (err: unknown) => {
      setError(said(err));
      setBusy(false);
    });
  };
  const type = (next: string) => {
    setName(next);
    setError(null);
  };
  return { field, name, busy, error, changed, submit, type };
}

type NameProps = {
  label: string;
  value: string;
  max: number;
  readOnly?: boolean;
  hint?: string;
  save: (name: string) => Promise<unknown>;
  onSaved: () => void;
};

/** A name and its Save, which wakes once the name changes; read-only, the name as plain text. */
function NameRow(props: NameProps) {
  if (props.readOnly)
    return (
      <Row label={props.label}>
        <p className="set-value">{props.value || '—'}</p>
      </Row>
    );
  return <NameField {...props} />;
}

/** The field and its Save. A refusal sits under the field. */
function NameField({ label, value, max, hint, save, onSaved }: NameProps) {
  const id = useId();
  const errorId = useId();
  const edit = useNameEdit(value, save, onSaved);
  const invalid = edit.error !== null;
  return (
    <Row label={label} hint={hint} htmlFor={id}>
      <form className="set-name" onSubmit={edit.submit}>
        <div className="set-name-line">
          <input
            ref={edit.field}
            id={id}
            className="input"
            value={edit.name}
            maxLength={max}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => edit.type(e.target.value)}
          />
          <Button
            type="submit"
            kind="secondary"
            size="sm"
            label="Save"
            busy={edit.busy}
            disabled={!edit.changed}
          />
        </div>
        <Refusal id={errorId} error={edit.error} />
      </form>
    </Row>
  );
}

/** What the address is for, and who changes it: the owner on Team (the person themself, when they own the studio), or for a Client, the studio. */
function emailHint(has: boolean, studio: boolean, owns: boolean): string {
  const who = !studio
    ? 'The studio sets it.'
    : owns
      ? 'You set it on Team.'
      : 'The studio’s owner sets it on Team.';
  return has
    ? `You sign in with a code sent here. ${who}`
    : `With one, you could sign in with a code. ${who}`;
}

/** The person's own settings: their name, which they change, and the address they sign in with, which Studio sets. */
function YouPart({
  me,
  studio,
  owns,
  onSaved,
}: {
  me: Me;
  studio: boolean;
  owns: boolean;
  onSaved: () => void;
}) {
  return (
    <Part title="You">
      <NameRow
        label="Name"
        hint="Shown on your comments and in the people list."
        value={me.name}
        max={LIMITS.name}
        save={(name) => call('me.rename', { name })}
        onSaved={onSaved}
      />
      <Row label="Email" hint={emailHint(Boolean(me.email), studio, owns)}>
        <p className="set-value">{me.email ?? 'None'}</p>
      </Row>
    </Part>
  );
}

const ASK_WITH = [
  { value: 'app', label: 'Mac app' },
  { value: 'copy', label: 'Copy a prompt' },
] as const;

/** Where the buttons that ask Claude send it (../ask.ts); before a first press neither is picked. */
function ClaudePart() {
  return (
    <Part title="Claude">
      <Row
        label="Requests"
        hint="Open them in the Design Hub app, or copy a prompt to paste into Claude. Kept on this browser."
      >
        <Segmented label="Requests" options={ASK_WITH} value={useAskWith()} onChange={setAskWith} />
      </Row>
    </Part>
  );
}

const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

/** The theme, kept per browser (kit/prefs.ts), as the sidebar's menu kept it before. */
function ThemePart() {
  const appearance = useAppearance();
  return (
    <Part title="Appearance">
      <Row label="Theme" hint="Kept on this browser.">
        <Segmented label="Theme" options={THEMES} value={appearance} onChange={setAppearance} />
      </Row>
    </Part>
  );
}
