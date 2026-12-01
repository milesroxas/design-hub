// The People card, for Studio: who can comment, and until when. The list
// leads; adding someone waits behind one Add person button, and a row's
// actions behind its one trailing menu (a new link, their address, access,
// sign out everywhere, Revoke). Whatever a row opens (an editor, a question,
// a new link) opens inside the row, and the row's menu steps aside meanwhile,
// so a row never shows two groups of controls at once.
import { fmtDate } from '@kit/format';
import { Badge, Button, Chevron, type MenuEntry, Select, useMenu } from '@kit/ui';
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type Access, LIMITS, LINK_DAYS, type PersonKind } from '../../core/review/model';
import { Action } from './Card';
import { act, type Me, type ReviewStore } from './client';
import {
  type Failure,
  formFailure,
  menuActions,
  type RowAction,
  roleLabel,
  rolesShown,
  stateBadge,
} from './view';

type Link = { name: string; href: string };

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
  const caught = (error: unknown) => {
    const shown = formFailure(error as Failure);
    if (!shown) return;
    setFailure(shown);
    store.clearError();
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
 * Adding someone, once Add person is pressed: their name and address first;
 * kind and access keep their defaults behind Options. Focus starts on the
 * name. Create link hands the new link back (`onLink`); Cancel or Escape
 * closes the form.
 */
function AddForm({
  store,
  clientDefault,
  only,
  onLink,
  onCancel,
}: {
  store: PeopleStore;
  clientDefault: Access | null;
  only?: PersonKind;
  onLink: (link: Link) => void;
  onCancel: () => void;
}) {
  const [chosen, setKind] = useState<PersonKind>('client');
  const kind = only ?? chosen;
  const [access, setAccess] = useState('default');
  const [busy, setBusy] = useState(false);
  const { failure, caught, clear } = useFailure(store);
  const name = useRef<HTMLInputElement>(null);
  const errorId = useId();
  useEffect(() => name.current?.focus(), []);
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Enter again while the add is out would send it twice: a busy button is not a disabled one.
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const named = String(f.get('name') ?? '');
    setBusy(true);
    clear();
    act(
      store
        .addPerson(named, kind, access === 'default' ? null : (access as Access), emailValue(f))
        .then((href) => onLink({ name: named, href }))
        .catch(caught)
        .finally(() => setBusy(false)),
    );
  };
  const onEmail = failure?.field === 'email';
  return (
    <form
      className="rv-invite"
      aria-label="Add a person"
      onSubmit={add}
      onKeyDown={escapeTo(onCancel)}
      onInput={failure ? clear : undefined}
    >
      <label className="field">
        <span className="field-label">Name</span>
        <input ref={name} className="input" name="name" required maxLength={LIMITS.name} autoComplete="off" />
      </label>
      <EmailField
        label={
          <>
            Email <span className="rv-optional">(optional)</span>
          </>
        }
        invalid={onEmail}
        belowId={errorId}
        below={onEmail && failure ? <FormError id={errorId} text={failure.text} /> : null}
      />
      <AddOptions
        kind={kind}
        onKind={only ? null : setKind}
        access={access}
        onAccess={setAccess}
        clientDefault={clientDefault}
      />
      {failure && !onEmail ? <FormError id={errorId} text={failure.text} /> : null}
      <div className="rv-row rv-form-actions">
        <Button type="submit" kind="primary" size={null} label="Create link" busy={busy} />
        <Action label="Cancel" onClick={onCancel} />
      </div>
      <p className="rv-muted rv-disclosure">
        A link signs one person in on one device, then stops. Unused, it lasts {LINK_DAYS} days.
      </p>
    </form>
  );
}

/** Options: the kind (unless the list holds one) and the access, at their defaults until asked for. */
function AddOptions({
  kind,
  onKind,
  access,
  onAccess,
  clientDefault,
}: {
  kind: PersonKind;
  onKind: ((k: PersonKind) => void) | null;
  access: string;
  onAccess: (a: string) => void;
  clientDefault: Access | null;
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
              labelId={accessLabel}
              menuClassName={menu}
              value={access}
              options={accessOptions(kind, clientDefault)}
              onChange={onAccess}
            />
          </div>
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
  only,
}: {
  store: PeopleStore;
  clientDefault: Access | null;
  only?: PersonKind;
}) {
  const [stage, setStage] = useState<'closed' | 'form' | 'link'>('closed');
  const [link, setLink] = useState<Link | null>(null);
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
  if (stage === 'form')
    return (
      <AddForm
        store={store}
        clientDefault={clientDefault}
        only={only}
        onCancel={close}
        onLink={(made) => {
          setLink(made);
          setStage('link');
        }}
      />
    );
  if (stage === 'link' && link) return <ShareLink key={link.href} link={link} onDone={close} />;
  return (
    <Button
      ref={button}
      kind="tertiary"
      size={null}
      icon="plus"
      iconSize={16}
      className="rv-act rv-add-person"
      label="Add person"
      onClick={() => setStage('form')}
    />
  );
}

/** A new link to hand over, with Copy; Done closes it. Copy takes focus, so the link is one key away. */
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
      <p>Send this link to {link.name} only. It signs in one device, then stops working.</p>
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

/** A row's badges: who they are (when the list mixes them) and where their access stands. */
function Badges({ person, role }: { person: Me; role: string | null }) {
  const state = stateBadge(
    { endsAt: person.accessEndsAt, revoked: !!person.revokedAt, now: new Date().toISOString() },
    person.accessEndsAt ? fmtDate(person.accessEndsAt.slice(0, 10)) : '',
  );
  if (!role && !state) return null;
  return (
    <div className="rv-tags">
      {role ? <Badge>{role}</Badge> : null}
      {state ? <Badge tone={state.tone ?? undefined}>{state.text}</Badge> : null}
    </div>
  );
}

/**
 * One person: the name, the address under it, their badges, the one menu.
 * A revoked person has no menu.
 */
function PersonRow({
  person,
  store,
  own,
  role,
}: {
  person: Me;
  store: PeopleStore;
  own: boolean;
  role: string | null;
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
        onYes={() => act(store.revoke(person.id).then(idle))}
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
      <Badges person={person} role={role} />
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
  only,
  menuClassName = 'rv-menu',
}: {
  store: PeopleStore;
  me: Me | null;
  people: Me[] | null;
  access: Access | null;
  only?: PersonKind;
  menuClassName?: string;
}) {
  const roles = rolesShown((people ?? []).map((p) => roleLabel(p.team, KIND_NAMES[p.kind])));
  return (
    <MenuClass.Provider value={menuClassName}>
      <div className="rv-body">
        {people === null ? (
          <p className="rv-muted">Loading people…</p>
        ) : people.length === 0 ? (
          <p className="rv-muted">No one here yet.</p>
        ) : (
          <ul className="rv-people">
            {people.map((p, i) => (
              <PersonRow key={p.id} person={p} store={store} own={p.id === me?.id} role={roles[i]} />
            ))}
          </ul>
        )}
        <AddPerson store={store} clientDefault={access} only={only} />
      </div>
    </MenuClass.Provider>
  );
}
