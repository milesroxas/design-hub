// The People card, for Studio: who can comment, and until when. The list
// leads; adding someone waits behind one Add person button, and a row's
// actions behind its one trailing menu (a new link, their address, access,
// sign out everywhere, Revoke). Whatever a row opens (an editor, a question,
// a new link) opens inside the row, and the row's menu steps aside meanwhile,
// so a row never shows two groups of controls at once. When the studio sends
// mail, an add with an address mails the person their link, once Studio has
// seen the address again (a typo would hand a working link to a stranger).
import { fmtDate } from '@kit/format';
import { Badge, Button, Checkbox, Chevron, type MenuEntry, Select, useMenu } from '@kit/ui';
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { type Access, LIMITS, LINK_DAYS, type PersonKind } from '../../core/review/model';
import { isPhone, useVisibleArea } from '../viewport';
import { Action } from './Card';
import { act, type Mailed, type MailState, type Me, type ReviewStore } from './client';
import {
  checkSettled,
  type Failure,
  formFailure,
  groupPeople,
  menuActions,
  openAfterAdd,
  type RowAction,
  revokedOf,
  shownOf,
  stateBadge,
} from './view';

/** A link to hand over, and, for a new person, what became of their invite and which group they joined. */
type Link = { name: string; href: string; mailed?: Mailed; kind?: PersonKind };

const KIND_NAMES: Record<PersonKind, string> = { studio: 'Studio', client: 'Client' };

const KIND_OPTIONS: { value: PersonKind; label: string; desc: string }[] = [
  { value: 'client', label: KIND_NAMES.client, desc: 'Comments, replies and resolves any thread' },
  {
    value: 'studio',
    label: KIND_NAMES.studio,
    desc: 'Also sorts, deletes any comment and manages people',
  },
];

const ACCESS_NAMES: Record<Access, string> = { '3m': '3 months', '6m': '6 months', open: 'Open-ended' };

const LENGTH_OPTIONS: { value: Access; label: string }[] = [
  { value: '3m', label: ACCESS_NAMES['3m'] },
  { value: '6m', label: ACCESS_NAMES['6m'] },
  { value: 'open', label: ACCESS_NAMES.open },
];

/** The class every select's popup carries: the review panel's harness material, unless the page says otherwise. */
const MenuClass = createContext('rv-menu');

/** The add form's choices: the default for this kind first, then each length. */
function accessOptions(kind: PersonKind, clientDefault: Access | null) {
  const fallback =
    kind === 'studio' ? 'Open-ended for Studio' : `Client default: ${ACCESS_NAMES[clientDefault ?? '3m']}`;
  return [{ value: 'default', label: 'Default', desc: fallback }, ...LENGTH_OPTIONS];
}

/** The People ops the card calls: the review store's, wherever it runs. */
type PeopleStore = Pick<
  ReviewStore,
  'addPerson' | 'newLink' | 'signOut' | 'setAccess' | 'setEmail' | 'revoke' | 'clearError'
>;

/** What an email field leaves empty: links only. */
const emailValue = (f: FormData) => String(f.get('email') ?? '').trim() || null;

type Shown = { text: string; field: string | null };

/**
 * A form's failure, kept beside the form that met it (formFailure) and taken
 * out of the panel's own error slot, so it is said once, where it was typed.
 * Editing the form again clears it.
 */
function useFailure(store: PeopleStore) {
  const [failure, setFailure] = useState<Shown | null>(null);
  /** Shows a form's failure beside the form; false when it is not the form's to show. */
  const caught = (error: unknown) => {
    const shown = formFailure(error as Failure);
    if (!shown) return false;
    setFailure(shown);
    store.clearError();
    return true;
  };
  return { failure, caught, clear: () => setFailure(null) };
}

/** A form's failure, read out as it appears. */
function FormError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="rv-form-error" role="alert">
      {text}
    </p>
  );
}

/**
 * An email field: its label, the input, and what goes under it (a hint, or
 * the refusal that names this field), so a refusal sits under its own field
 * at every width. Studio types someone else's address, so the browser's own
 * autofill and a password manager's are kept out of it.
 */
function EmailField({
  label,
  defaultValue,
  inputRef,
  below,
  belowId,
  invalid,
}: {
  label: ReactNode;
  defaultValue?: string;
  inputRef?: Ref<HTMLInputElement>;
  below?: ReactNode;
  belowId?: string;
  invalid?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        className="input"
        aria-describedby={below ? belowId : undefined}
        aria-invalid={invalid || undefined}
        type="email"
        name="email"
        maxLength={254}
        defaultValue={defaultValue}
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
      />
      {below}
    </div>
  );
}

/** Who the form adds: a choice of kind, or the one kind a section holds (`only`), with no choice shown. */
function KindField({ kind, onKind }: { kind: PersonKind; onKind: (k: PersonKind) => void }) {
  const kindLabel = useId();
  const menu = useContext(MenuClass);
  return (
    <div className="field">
      <span id={kindLabel} className="field-label">
        Kind
      </span>
      <Select
        sheet
        labelId={kindLabel}
        menuClassName={menu}
        value={kind}
        options={KIND_OPTIONS}
        onChange={(next) => onKind(next as PersonKind)}
      />
    </div>
  );
}

/** Escape steps back out of a form or what a row opened, unless a menu inside it owns the key. */
function escapeTo(back: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu.is-open')) return;
    e.preventDefault();
    e.stopPropagation();
    back();
  };
}

/**
 * Whether an add here can mail an invite: the studio sends mail, and this
 * place mails this kind. The review panel is on a client's host, which mails
 * its Client people only: a Studio person signs in by email on the studio's
 * own host, so the studio hub (`only` set) mails them.
 */
const mailsHere = (mail: MailState | null, kind: PersonKind, only?: PersonKind) =>
  (mail === 'on' || mail === 'failing') && (only !== undefined || kind === 'client');

/** What the form holds while its address is checked: kept, so Back returns to it as it was. */
type Draft = { name: string; email: string };

/**
 * Before an invite goes, the address shown back: Send link adds the person
 * and mails them; Back returns to the form to change it, Escape closes the
 * check onto Create link. Focus moves to the question, so a held Enter cannot
 * send it; Send link is the next Tab. A pointer press in the first moments
 * is ignored (checkSettled): it is the second half of a double press on
 * Create link, which this opened under. While it sends, nothing goes back.
 */
function AddressCheck({
  email,
  busy,
  onSend,
  onBack,
  onEscape,
}: {
  email: string;
  busy: boolean;
  onSend: () => void;
  onBack: () => void;
  onEscape: () => void;
}) {
  const box = useRef<HTMLFieldSetElement>(null);
  const [opened] = useState(() => performance.now());
  const question = useId();
  const address = useId();
  useEffect(() => box.current?.focus(), []);
  // A keyboard press has detail 0: it reached Send link by Tab, after the check opened.
  const send = (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail > 0 && !checkSettled(opened, e.timeStamp)) return;
    onSend();
  };
  return (
    <fieldset
      ref={box}
      className="rv-invite rv-check"
      aria-labelledby={question}
      aria-describedby={address}
      tabIndex={-1}
      onKeyDown={escapeTo(() => {
        if (!busy) onEscape();
      })}
    >
      <div className="rv-check-text">
        <p id={question} className="rv-check-question">
          Send to this address?
        </p>
        <p id={address} className="rv-check-address">
          {email}
        </p>
      </div>
      <div className="rv-row rv-form-actions">
        <Button kind="primary" size={null} label="Send link" busy={busy} onClick={send} />
        <Button
          kind="tertiary"
          size={null}
          className="rv-act"
          label="Back"
          disabled={busy}
          onClick={onBack}
        />
      </div>
    </fieldset>
  );
}

/** What the form holds as typed: its name and address, the address empty for links only. */
const draftOf = (f: FormData): Draft => ({ name: String(f.get('name') ?? ''), email: emailValue(f) ?? '' });

/** Who a new person is, besides their name and address: their kind, and their access (null takes the default). */
type Choice = { kind: PersonKind; access: Access | null };

/** Where focus goes when the form shows again: the address, to change it, or Create link, which opened the check. */
type FocusTo = { to: 'address' | 'create' };

/**
 * The add's sending half: the values kept while the address is checked, the
 * add itself (busy, so a second press is ignored), and its failure, which
 * shows the form with focus on the address and the whole field, its refusal
 * under it, scrolled into view.
 */
function useAdd(store: PeopleStore, onLink: (link: Link) => void) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<FocusTo | null>(null);
  const failed = useFailure(store);
  const email = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus?.to === 'create') return create.current?.focus();
    if (!focus) return;
    email.current?.focus({ preventScroll: true });
    email.current?.closest('.field')?.scrollIntoView({ block: 'nearest' });
  }, [focus]);
  // A new object each time, so the same target twice still moves focus.
  const toForm = (to: FocusTo['to']) => {
    setChecking(false);
    setFocus({ to });
  };
  const send = (d: Draft, choice: Choice, mailIt: boolean) => {
    // A second press while the add is out would send it twice: a busy button is not a disabled one.
    if (busy) return;
    setBusy(true);
    failed.clear();
    act(
      store
        .addPerson(d.name, choice.kind, choice.access, d.email || null, mailIt)
        .then(({ href, mailed }) => onLink({ name: d.name, href, mailed, kind: choice.kind }))
        .catch((error: unknown) => toForm(failed.caught(error) ? 'address' : 'create'))
        .finally(() => setBusy(false)),
    );
  };
  /** Keeps what was typed; with `check`, shows the address back before anything is sent. */
  const keep = (d: Draft, check: boolean) => {
    setDraft(d);
    setChecking(check);
  };
  return { draft, checking, busy, failed, email, create, toForm, send, keep };
}

/**
 * The form's fields and buttons: the name (focused when the form first
 * opens), the address with its refusal under it, Options, and Create link.
 */
function AddFields({
  draft,
  emailRef,
  createRef,
  failure,
  onClear,
  busy,
  options,
  onSubmit,
  onCancel,
}: {
  draft: Draft | null;
  emailRef: Ref<HTMLInputElement>;
  createRef: Ref<HTMLButtonElement>;
  failure: Shown | null;
  onClear: () => void;
  busy: boolean;
  options: ReactNode;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const name = useRef<HTMLInputElement>(null);
  const errorId = useId();
  // Only when the form first opens: back from the address check, focus goes to the address. On touch the form takes
  // focus instead of the name, so a screen reader lands on it without the keyboard being thrown up over it.
  const form = useRef<HTMLFormElement>(null);
  const first = draft === null;
  useEffect(() => {
    if (!first) return;
    if (matchMedia('(pointer: fine)').matches) name.current?.focus();
    else form.current?.focus({ preventScroll: true });
  }, [first]);
  const onEmail = failure?.field === 'email';
  return (
    <form
      ref={form}
      className="rv-invite"
      aria-label="Add a person"
      tabIndex={-1}
      onSubmit={onSubmit}
      onKeyDown={escapeTo(onCancel)}
      onInput={failure ? onClear : undefined}
    >
      <label className="field">
        <span className="field-label">Name</span>
        <input
          ref={name}
          className="input"
          name="name"
          required
          maxLength={LIMITS.name}
          autoComplete="off"
          defaultValue={draft?.name}
        />
      </label>
      <EmailField
        label={
          <>
            Email <span className="rv-optional">(optional)</span>
          </>
        }
        defaultValue={draft?.email}
        inputRef={emailRef}
        invalid={onEmail}
        belowId={errorId}
        below={onEmail && failure ? <FormError id={errorId} text={failure.text} /> : null}
      />
      {options}
      {failure && !onEmail ? <FormError id={errorId} text={failure.text} /> : null}
      <div className="rv-row rv-form-actions">
        <Button ref={createRef} type="submit" kind="primary" size={null} label="Create link" busy={busy} />
        <Action label="Cancel" onClick={onCancel} />
      </div>
      <p className="rv-muted rv-disclosure">
        A link signs one person in on one device, then stops. Unused, it lasts {LINK_DAYS} days.
      </p>
    </form>
  );
}

/**
 * Adding someone, once Add person is pressed: their name and address first;
 * kind, access and the invite keep their defaults behind Options. Create
 * link hands the new link back (`onLink`), after the address check when an
 * invite will go; Cancel or Escape closes the form.
 */
function AddForm({
  store,
  clientDefault,
  mail,
  only,
  onLink,
  onCancel,
}: {
  store: PeopleStore;
  clientDefault: Access | null;
  mail: MailState | null;
  only?: PersonKind;
  onLink: (link: Link) => void;
  onCancel: () => void;
}) {
  const [chosen, setKind] = useState<PersonKind>('client');
  const kind = only ?? chosen;
  const [access, setAccess] = useState('default');
  const [invite, setInvite] = useState(true);
  const add = useAdd(store, onLink);
  const choice: Choice = { kind, access: access === 'default' ? null : (access as Access) };
  const mailable = mailsHere(mail, kind, only);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (add.busy) return;
    const d = draftOf(new FormData(e.currentTarget));
    const check = mailable && invite && d.email !== '';
    add.keep(d, check);
    if (!check) add.send(d, choice, false);
  };
  const { draft } = add;
  if (add.checking && draft)
    return (
      <AddressCheck
        email={draft.email}
        busy={add.busy}
        onSend={() => add.send(draft, choice, true)}
        onBack={() => add.toForm('address')}
        onEscape={() => add.toForm('create')}
      />
    );
  return (
    <AddFields
      draft={draft}
      emailRef={add.email}
      createRef={add.create}
      failure={add.failed.failure}
      onClear={add.failed.clear}
      busy={add.busy}
      onSubmit={submit}
      onCancel={onCancel}
      options={
        <AddOptions
          kind={kind}
          onKind={only ? null : setKind}
          access={access}
          onAccess={setAccess}
          clientDefault={clientDefault}
          invite={mailable ? invite : null}
          onInvite={setInvite}
        />
      }
    />
  );
}

/**
 * Options: the kind (unless the list holds one), the access, and whether to
 * email the link (only where an invite can go, `invite` null elsewhere), at
 * their defaults until asked for.
 */
function AddOptions({
  kind,
  onKind,
  access,
  onAccess,
  clientDefault,
  invite,
  onInvite,
}: {
  kind: PersonKind;
  onKind: ((k: PersonKind) => void) | null;
  access: string;
  onAccess: (a: string) => void;
  clientDefault: Access | null;
  invite: boolean | null;
  onInvite: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = useContext(MenuClass);
  const accessLabel = useId();
  const id = useId();
  return (
    <div className="rv-options">
      <Button
        kind="tertiary"
        size={null}
        className="rv-act rv-disclose"
        label="Options"
        aria-expanded={open}
        aria-controls={id}
        trailing={<Chevron />}
        onClick={() => setOpen(!open)}
      />
      {open ? (
        <div id={id} className="rv-options-fields">
          {onKind ? <KindField kind={kind} onKind={onKind} /> : null}
          <div className="field">
            <span id={accessLabel} className="field-label">
              Access
            </span>
            <Select
              sheet
              labelId={accessLabel}
              menuClassName={menu}
              value={access}
              options={accessOptions(kind, clientDefault)}
              onChange={onAccess}
            />
          </div>
          {invite === null ? null : (
            <label className="rv-check-row">
              <Checkbox checked={invite} onChange={(e) => onInvite(e.currentTarget.checked)} />
              <span>Email them the link</span>
            </label>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Add person, a quiet row at the end of the list it adds to: it opens the
 * form in its place, the form hands over the new link, and Done closes it.
 * Focus goes back to Add person.
 */
function AddPerson({
  store,
  clientDefault,
  mail,
  only,
  onAdded,
}: {
  store: PeopleStore;
  clientDefault: Access | null;
  mail: MailState | null;
  only?: PersonKind;
  /** The new person's kind, so the list opens their group (openAfterAdd). */
  onAdded: (kind: PersonKind) => void;
}) {
  const [stage, setStage] = useState<'closed' | 'form' | 'link'>('closed');
  const [link, setLink] = useState<Link | null>(null);
  // Decided once, on open, so turning the phone never redraws the form and loses what was typed: a page of its own
  // on a phone, in the studio's pages, whose stylesheet dresses it; the review panel keeps the box in place.
  const [asPage, setAsPage] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (stage !== 'closed' || !back.current) return;
    back.current = false;
    button.current?.focus();
  }, [stage]);
  const close = () => {
    back.current = true;
    setStage('closed');
  };
  // One box holds every step, from the form to the new link, so a page can draw it once and it stays put between steps.
  const box =
    stage === 'form' ? (
      <div className="rv-add">
        <AddForm
          store={store}
          clientDefault={clientDefault}
          mail={mail}
          only={only}
          onCancel={close}
          onLink={(made) => {
            if (made.kind) onAdded(made.kind);
            setLink(made);
            setStage('link');
          }}
        />
      </div>
    ) : stage === 'link' && link ? (
      <div className="rv-add">
        <ShareLink key={link.href} link={link} onDone={close} />
      </div>
    ) : null;
  if (box && !asPage) return box;
  return (
    <>
      <Button
        ref={button}
        kind="tertiary"
        size={null}
        icon="plus"
        iconSize={16}
        className="rv-act rv-add-person"
        label="Add person"
        onClick={() => {
          setAsPage(isPhone() && Boolean(button.current?.closest('.studio-people')));
          setStage('form');
        }}
      />
      {box ? <AddPage onClose={close}>{box}</AddPage> : null}
    </>
  );
}

/**
 * On a phone, adding someone is a page of its own over everything: a bar that
 * names it and closes it, then the same box the list draws in place on a wider
 * screen. The page behind is inert while it is open, and the page is as tall
 * as what the keyboard leaves, so the field being typed in stays in view.
 */
function AddPage({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useVisibleArea(page, true);
  useEffect(() => {
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    document.body.classList.add('has-page');
    return () => {
      root?.removeAttribute('inert');
      document.body.classList.remove('has-page');
    };
  }, []);
  return createPortal(
    <div
      ref={page}
      className="studio-people rv-add-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={escapeTo(onClose)}
    >
      <div className="rv-add-page-bar">
        <h2 id={titleId} className="rv-add-page-title">
          Add person
        </h2>
        <Button kind="tertiary" size="sm" icon="x-close" iconSize={16} aria-label="Close" onClick={onClose} />
      </div>
      {children}
    </div>,
    document.body,
  );
}

/** What the share box says first: how to hand the link over, or what became of the invite. */
const SHARE_LINE: Record<Mailed, (link: Link) => string> = {
  off: ({ name }) => `Send this link to ${name} only. It signs in one device, then stops working.`,
  sent: ({ name }) => `Emailed to ${name}. If it does not arrive, have them check spam.`,
  refused: ({ name }) => `The email was not sent. Send this link to ${name} yourself.`,
  down: ({ name }) => `The email service did not answer. Send this link to ${name} yourself.`,
};

/**
 * A new link to hand over, with Copy, and, for a new person, whether their
 * invite went; Done closes it. Copy takes focus, so the link is one key away.
 */
function ShareLink({ link, onDone }: { link: Link; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  useEffect(() => copyButton.current?.focus(), []);
  const copy = () =>
    navigator.clipboard.writeText(link.href).then(
      () => setCopied(true),
      // No clipboard access (an insecure origin, a denied permission): select the link to copy by hand.
      () => field.current?.select(),
    );
  return (
    <div className="rv-share" role="status" onKeyDown={escapeTo(onDone)}>
      <p>{SHARE_LINE[link.mailed ?? 'off'](link)}</p>
      <div className="rv-share-row">
        <input
          ref={field}
          className="input"
          readOnly
          value={link.href}
          aria-label={`Sign-in link for ${link.name}`}
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          ref={copyButton}
          size={null}
          className="rv-copy"
          label={copied ? 'Copied' : 'Copy'}
          onClick={copy}
        />
      </div>
      <div className="rv-row">
        <Action label="Done" onClick={onDone} />
      </div>
    </div>
  );
}

const ended = (p: Me) => p.accessEndsAt !== null && p.accessEndsAt <= new Date().toISOString();

/** A question with its answer and a way out, in the row. Keep takes focus, never the destructive answer. */
function Confirm({
  text,
  label,
  onYes,
  onNo,
}: {
  text: string;
  label: string;
  onYes: () => void;
  onNo: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <>
      <p className="rv-confirm">{text}</p>
      <div className="rv-row">
        <Button kind="tertiary" size={null} className="rv-act rv-act-danger" label={label} onClick={onYes} />
        <Button ref={keep} kind="tertiary" size={null} className="rv-act" label="Keep" onClick={onNo} />
      </div>
    </>
  );
}

function AccessPicker({ person, store, onDone }: { person: Me; store: PeopleStore; onDone: () => void }) {
  const label = useId();
  const menu = useContext(MenuClass);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => row.current?.querySelector<HTMLElement>('.select')?.focus(), []);
  return (
    <>
      <p id={label} className="rv-confirm">
        Access from today
      </p>
      <div ref={row} className="rv-row">
        <Select
          sheet
          labelId={label}
          menuClassName={menu}
          value={null}
          placeholder="Choose"
          options={LENGTH_OPTIONS}
          onChange={(next) => act(store.setAccess(person.id, next as Access).then(onDone))}
        />
        <Action label="Cancel" onClick={onDone} />
      </div>
    </>
  );
}

/**
 * Sets, changes or clears the address someone signs in with by email. Left
 * empty, they sign in by link only. Focus moves to the field where a mouse
 * opened it, never on touch, where it would raise the keyboard. A refusal
 * takes the hint's place under the field, so the editor keeps its height.
 */
function EmailEditor({ person, store, onDone }: { person: Me; store: PeopleStore; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const { failure, caught, clear } = useFailure(store);
  const field = useRef<HTMLInputElement>(null);
  const below = useId();
  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) field.current?.focus();
  }, []);
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    clear();
    act(
      store
        .setEmail(person.id, emailValue(new FormData(e.currentTarget)))
        .then(onDone, caught)
        .finally(() => setBusy(false)),
    );
  };
  return (
    <form className="rv-email-edit" onSubmit={save} onInput={failure ? clear : undefined}>
      <EmailField
        label="Email"
        defaultValue={person.email ?? ''}
        inputRef={field}
        belowId={below}
        invalid={failure?.field === 'email'}
        below={
          failure ? (
            <FormError id={below} text={failure.text} />
          ) : (
            <p id={below} className="rv-muted rv-disclosure">
              Leave it empty for links only.
            </p>
          )
        }
      />
      <div className="rv-row">
        <Button type="submit" size={null} label="Save email" busy={busy} />
        <Action label="Cancel" onClick={onDone} />
      </div>
    </form>
  );
}

/** What each action is called in a row's menu. */
const ACTION_LABEL: Record<Exclude<RowAction, 'email'>, string> = {
  link: 'New link',
  access: 'Change access',
  signOut: 'Sign out everywhere',
  revoke: 'Revoke',
};
const labelOf = (a: RowAction, person: Me) =>
  a === 'email' ? (person.email ? 'Change email' : 'Add email') : ACTION_LABEL[a];

/**
 * A row's one trailing control: an icon button that opens its menu, Revoke
 * last and set apart, or the action itself by name when there is only one.
 * Busy while a new link is on its way.
 */
function RowMenu({
  person,
  own,
  busy,
  run,
  buttonRef,
}: {
  person: Me;
  own: boolean;
  busy: boolean;
  run: (a: RowAction) => void;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const menuClass = useContext(MenuClass);
  const actions = menuActions({ own, ended: ended(person) });
  const items: MenuEntry[] = actions.flatMap((a): MenuEntry[] => [
    ...(a === 'revoke' ? (['-'] as const) : []),
    { label: labelOf(a, person), value: a, danger: a === 'revoke' },
  ]);
  const { triggerProps, menu } = useMenu({
    sheet: true,
    items,
    align: 'end',
    within: '.rv-card, .studio-people',
    className: menuClass,
    label: `Actions for ${person.name}`,
    onSelect: (value) => run(value as RowAction),
  });
  // One action needs no menu: the row shows it by name.
  if (actions.length === 1)
    return (
      <Button
        ref={buttonRef}
        kind="tertiary"
        size={null}
        className="rv-act rv-row-act"
        label={labelOf(actions[0], person)}
        busy={busy}
        onClick={() => run(actions[0])}
      />
    );
  return (
    <>
      <Button
        {...triggerProps}
        ref={(el: HTMLButtonElement | null) => {
          triggerProps.ref(el);
          if (typeof buttonRef === 'function') buttonRef(el);
          else if (buttonRef) buttonRef.current = el;
        }}
        kind="tertiary"
        size={null}
        className="rv-row-menu"
        icon="dots-horizontal"
        iconSize={20}
        busy={busy}
        aria-label={`Actions for ${person.name}`}
      />
      {menu}
    </>
  );
}

type Mode = 'idle' | Exclude<RowAction, 'link'> | 'link';

/** Where access stands: Ended or Revoked as a badge, a running end date as plain words. */
function AccessState({ state }: { state: NonNullable<ReturnType<typeof stateBadge>> }) {
  if (!state.chip) return <span className="rv-until">{state.text}</span>;
  return <Badge tone={state.tone ?? undefined}>{state.text}</Badge>;
}

/** Where a row's access stands, when it says anything: its group already says who they are. */
function Badges({ person }: { person: Me }) {
  const state = stateBadge(
    { endsAt: person.accessEndsAt, revoked: !!person.revokedAt, now: new Date().toISOString() },
    person.accessEndsAt ? fmtDate(person.accessEndsAt.slice(0, 10)) : '',
  );
  if (!state) return null;
  return (
    <div className="rv-tags">
      <AccessState state={state} />
    </div>
  );
}

/**
 * One person: the name, the address under it, their badges, the one menu.
 * A revoked person has no menu and no badge: the Revoked fold they sit in
 * already says it. `onRevoked` runs once a revoke lands, as the row leaves
 * its group for the fold.
 */
function PersonRow({
  person,
  store,
  own,
  onRevoked,
}: {
  person: Me;
  store: PeopleStore;
  own: boolean;
  onRevoked?: () => void;
}) {
  const [mode, setMode] = useState<Mode>('idle');
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const back = useRef(false);
  // Whatever closes in the row hands focus back to the menu button that opened it.
  useEffect(() => {
    if (mode !== 'idle' || !back.current) return;
    back.current = false;
    button.current?.focus();
  }, [mode]);
  const idle = () => {
    back.current = true;
    setMode('idle');
  };
  const showLink = (href: string) => {
    setLink({ name: person.name, href });
    setMode('link');
  };
  const run = (a: RowAction) => {
    if (a !== 'link') return setMode(a);
    if (busy) return;
    setBusy(true);
    act(
      store
        .newLink(person.id)
        .then(showLink)
        .finally(() => setBusy(false)),
    );
  };
  const views: Record<Exclude<Mode, 'idle'>, () => ReactNode> = {
    email: () => <EmailEditor person={person} store={store} onDone={idle} />,
    access: () => <AccessPicker person={person} store={store} onDone={idle} />,
    link: () => (link ? <ShareLink key={link.href} link={link} onDone={idle} /> : null),
    revoke: () => (
      <Confirm
        text={`Remove ${person.name}’s access everywhere?`}
        label="Revoke"
        onYes={() => act(store.revoke(person.id).then(onRevoked ?? idle))}
        onNo={idle}
      />
    ),
    signOut: () => (
      <Confirm
        text={`Sign ${person.name} out of every device? They get one new link.`}
        label="Sign out"
        onYes={() => act(store.signOut(person.id).then(showLink))}
        onNo={idle}
      />
    ),
  };
  const editing = mode === 'email';
  return (
    <li data-revoked={person.revokedAt ? '' : undefined}>
      <div className="rv-who">
        <strong className="rv-name">{person.name}</strong>
        {person.email && !editing ? (
          <span className="rv-muted rv-email" title={person.email}>
            {person.email}
          </span>
        ) : null}
      </div>
      {person.revokedAt ? null : <Badges person={person} />}
      {person.revokedAt || mode !== 'idle' ? null : (
        <RowMenu person={person} own={own} busy={busy} run={run} buttonRef={button} />
      )}
      {mode === 'idle' ? null : (
        <fieldset className="rv-inline" aria-label={person.name} onKeyDown={escapeTo(idle)}>
          {views[mode]()}
        </fieldset>
      )}
    </li>
  );
}

/**
 * One group of the list: its heading, the kind as the Kind menu names it,
 * unless the section around it already names it (`titled` false, the studio
 * hub's), its first rows, and Show N
 * more for the rest, which Show fewer closes again. The button stays where
 * focus is while the rows open and close above it.
 */
function PeopleGroup({
  kind,
  people,
  titled,
  open,
  onOpen,
  store,
  me,
  onRevoked,
}: {
  kind: PersonKind;
  people: Me[];
  titled: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  store: PeopleStore;
  me: Me | null;
  onRevoked: () => void;
}) {
  const { shown, more } = shownOf(people, open);
  const list = useId();
  return (
    <div className="rv-group">
      {titled ? <h3 className="rv-group-title">{KIND_NAMES[kind]}</h3> : null}
      <ul id={list} className="rv-people">
        {shown.map((p) => (
          <PersonRow key={p.id} person={p} store={store} own={p.id === me?.id} onRevoked={onRevoked} />
        ))}
      </ul>
      {more ? (
        <Button
          kind="tertiary"
          size={null}
          className="rv-act rv-disclose rv-more"
          label={open ? 'Show fewer' : `Show ${more} more`}
          aria-expanded={open}
          aria-controls={list}
          trailing={<Chevron />}
          onClick={() => onOpen(!open)}
        />
      ) : null}
    </div>
  );
}

/**
 * Revoked people, last, under Add person and closed: they can no longer get in, so
 * they keep out of the way of who can. The fold's count says how many; open,
 * their rows show as the groups' do, receded, with no menu. A record stays
 * (who had access, until when), so nothing here deletes it.
 */
function RevokedFold({
  people,
  open,
  onOpen,
  store,
  buttonRef,
}: {
  people: Me[];
  open: boolean;
  onOpen: (open: boolean) => void;
  store: PeopleStore;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const list = useId();
  return (
    <div className="rv-group rv-revoked">
      <Button
        ref={buttonRef}
        kind="tertiary"
        size={null}
        className="rv-act rv-disclose rv-more"
        label={`Revoked · ${people.length}`}
        aria-expanded={open}
        aria-controls={list}
        trailing={<Chevron />}
        onClick={() => onOpen(!open)}
      />
      {open ? (
        <ul id={list} className="rv-people">
          {people.map((p) => (
            <PersonRow key={p.id} person={p} store={store} own={false} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The live groups, or what stands in for them: loading, nobody yet, or only
 * revoked people left (they wait in the fold under Add person).
 */
function PeopleList({
  people,
  groups,
  titled,
  open,
  setOpen,
  store,
  me,
  onRevoked,
}: {
  people: Me[] | null;
  groups: { kind: PersonKind; people: Me[] }[];
  titled: boolean;
  open: Record<PersonKind, boolean>;
  setOpen: (open: Record<PersonKind, boolean>) => void;
  store: PeopleStore;
  me: Me | null;
  onRevoked: () => void;
}) {
  if (people === null) return <p className="rv-muted">Loading people…</p>;
  if (people.length === 0) return <p className="rv-muted">No one here yet.</p>;
  if (groups.length === 0) return <p className="rv-muted">No one has access.</p>;
  return groups.map((g) => (
    <PeopleGroup
      key={g.kind}
      kind={g.kind}
      people={g.people}
      titled={titled}
      open={open[g.kind]}
      onOpen={(next) => setOpen({ ...open, [g.kind]: next })}
      store={store}
      me={me}
      onRevoked={onRevoked}
    />
  ));
}

/** Email off, for Studio: that people sign in by link only. The studio's people page turns it on, from its header. */
function MailOff() {
  return (
    <div className="rv-mail">
      <p className="rv-muted">Email sign-in is off, so people sign in by link only.</p>
    </div>
  );
}

/**
 * How people sign in, for Studio only (E14): with email off, by link, and
 * the prompt that turns it on; with email on, that a person with an address
 * signs in alone; and, while the last sign-in email failed, that too.
 */
function MailLines({ mail }: { mail: MailState | null }) {
  if (mail === null) return null;
  if (mail === 'off') return <MailOff />;
  return (
    <div className="rv-mail">
      <p className="rv-muted">People with an email can sign in with a code.</p>
      {mail === 'failing' ? (
        <p className="rv-mail-failing" role="status">
          Sign-in emails are failing. Links still work.
        </p>
      ) : null}
    </div>
  );
}

/**
 * `only` fixes the kind the form adds, for a list that holds one kind (the
 * studio hub's sections); `menuClassName` is the class of every select's
 * and menu's popup, the review panel's harness material unless a page gives
 * its own.
 */
export function People({
  store,
  me,
  people,
  access,
  mail,
  only,
  menuClassName = 'rv-menu',
}: {
  store: PeopleStore;
  me: Me | null;
  people: Me[] | null;
  access: Access | null;
  mail: MailState | null;
  only?: PersonKind;
  menuClassName?: string;
}) {
  // Each group folds on its own; one a person was just added to opens.
  const [open, setOpen] = useState<Record<PersonKind, boolean>>({ client: false, studio: false });
  const [revokedOpen, setRevokedOpen] = useState(false);
  // A revoked row leaves its group for the closed fold: focus goes to the fold, where they went.
  const fold = useRef<HTMLButtonElement | null>(null);
  const [toFold, setToFold] = useState(false);
  useEffect(() => {
    if (!toFold) return;
    setToFold(false);
    fold.current?.focus();
  }, [toFold]);
  const revoked = people ? revokedOf(people) : [];
  const groups = people ? groupPeople(people) : [];
  return (
    <MenuClass.Provider value={menuClassName}>
      <div className="rv-body">
        <MailLines mail={mail} />
        <PeopleList
          people={people}
          groups={groups}
          titled={!only}
          open={open}
          setOpen={setOpen}
          store={store}
          me={me}
          onRevoked={() => setToFold(true)}
        />
        <AddPerson
          store={store}
          clientDefault={access}
          mail={mail}
          only={only}
          onAdded={(kind) => setOpen((was) => openAfterAdd(was, kind))}
        />
        {revoked.length ? (
          <RevokedFold
            people={revoked}
            open={revokedOpen}
            onOpen={setRevokedOpen}
            store={store}
            buttonRef={fold}
          />
        ) : null}
      </div>
    </MenuClass.Provider>
  );
}
