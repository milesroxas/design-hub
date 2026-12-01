// The People card, for Studio: add someone, hand over their one-time link,
// and see who can comment and until when. A link signs in one device, then
// stops working, so each row offers another link for another device, and
// Add email while the person has none; the rarer actions (their address,
// access length, sign out everywhere, Revoke) wait behind More. Whatever a
// row opens (an editor, a confirm, a new link) opens inside the row, in the
// actions' place, so a row never shows two groups of controls at once.
import { fmtDate } from '@kit/format';
import { Button, Chevron, type MenuEntry, Select, useMenu } from '@kit/ui';
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type Access, LIMITS, LINK_DAYS, type PersonKind } from '../../core/review/model';
import { Action } from './Card';
import { act, type Me, type ReviewStore } from './client';
import { type Failure, formFailure, metaLine, type RowAction, rowActions } from './view';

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
/** Which edge of More its menu lines up with: its start in the panel, its end where More sits at a row's right end. */
const MoreAlign = createContext<'start' | 'end'>('start');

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

/** How links behave, in one quiet line under the button that makes them. */
function HowLinksWork() {
  return (
    <p className="rv-muted rv-disclosure rv-invite-note">
      A link signs one person in on one device, then stops. Unused, it lasts {LINK_DAYS} days. Revoke ends
      their access everywhere.
    </p>
  );
}

function AddForm({
  store,
  clientDefault,
  only,
  onLink,
}: {
  store: PeopleStore;
  clientDefault: Access | null;
  only?: PersonKind;
  onLink: (link: Link) => void;
}) {
  const [chosen, setKind] = useState<PersonKind>('client');
  const kind = only ?? chosen;
  const menu = useContext(MenuClass);
  const [access, setAccess] = useState('default');
  const [busy, setBusy] = useState(false);
  const { failure, caught, clear } = useFailure(store);
  const accessLabel = useId();
  const errorId = useId();
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Enter again while the add is out would send it twice: a busy button is not a disabled one.
    if (busy) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get('name') ?? '');
    setBusy(true);
    clear();
    act(
      store
        .addPerson(name, kind, access === 'default' ? null : (access as Access), emailValue(f))
        .then((href) => {
          onLink({ name, href });
          form.reset();
        })
        .catch(caught)
        .finally(() => setBusy(false)),
    );
  };
  const onEmail = failure?.field === 'email';
  return (
    <form className="rv-invite" onSubmit={add} onInput={failure ? clear : undefined}>
      <label className="field">
        <span className="field-label">Name</span>
        <input
          className="input"
          name="name"
          required
          maxLength={LIMITS.name}
          autoComplete="off"
          data-autofocus=""
        />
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
      {only ? null : <KindField kind={kind} onKind={setKind} />}
      <div className="field">
        <span id={accessLabel} className="field-label">
          Access
        </span>
        <Select
          labelId={accessLabel}
          menuClassName={menu}
          value={access}
          options={accessOptions(kind, clientDefault)}
          onChange={setAccess}
        />
      </div>
      <Button type="submit" kind="primary" size={null} label="Create link" busy={busy} />
      {failure && !onEmail ? <FormError id={errorId} text={failure.text} /> : null}
      <HowLinksWork />
    </form>
  );
}

/** A new link to hand over, with Copy; in a row, Done puts the row's actions back. */
function ShareLink({ link, onDone }: { link: Link; onDone?: () => void }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = () =>
    navigator.clipboard.writeText(link.href).then(
      () => setCopied(true),
      // No clipboard access (an insecure origin, a denied permission): select the link to copy by hand.
      () => field.current?.select(),
    );
  return (
    <div className="rv-share" role="status">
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
        <Button size={null} className="rv-copy" label={copied ? 'Copied' : 'Copy'} onClick={copy} />
      </div>
      {onDone ? (
        <div className="rv-row">
          <Action label="Done" onClick={onDone} />
        </div>
      ) : null}
    </div>
  );
}

const ended = (p: Me) => p.accessEndsAt !== null && p.accessEndsAt <= new Date().toISOString();

/** When someone's access ends, as the row says it. */
function accessText(p: Me): string {
  if (p.revokedAt) return 'revoked';
  if (p.accessEndsAt === null) return 'open-ended';
  const day = fmtDate(p.accessEndsAt.slice(0, 10));
  return ended(p) ? `access ended ${day}` : `until ${day}`;
}

/** Who a row is: the name and its line on one line, the address under it. Editing it, the field holds the address. */
function Who({ person, editing }: { person: Me; editing?: boolean }) {
  return (
    <div className="rv-who">
      <div className="rv-person">
        <strong>{person.name}</strong>
        <span className="rv-muted">{metaLine(person.team, KIND_NAMES[person.kind], accessText(person))}</span>
      </div>
      {person.email && !editing ? <span className="rv-muted rv-email">{person.email}</span> : null}
    </div>
  );
}

type Mode = 'idle' | 'email' | 'access' | 'signOut' | 'revoke' | 'link';

/** A question with its answer and a way out, in the row. */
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
  return (
    <>
      <p className="rv-confirm">{text}</p>
      <div className="rv-row">
        <Action label={label} danger onClick={onYes} />
        <Action label="Keep" onClick={onNo} />
      </div>
    </>
  );
}

function AccessPicker({ person, store, onDone }: { person: Me; store: PeopleStore; onDone: () => void }) {
  const label = useId();
  const menu = useContext(MenuClass);
  return (
    <>
      <p id={label} className="rv-confirm">
        Access from today
      </p>
      <div className="rv-row">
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

/** What each action is called on its button or in More. */
const ACTION_LABEL: Record<Exclude<RowAction, 'email'>, string> = {
  link: 'New link',
  access: 'Change access',
  signOut: 'Sign out everywhere',
  revoke: 'Revoke',
};
const labelOf = (a: RowAction, person: Me) =>
  a === 'email' ? (person.email ? 'Change email' : 'Add email') : ACTION_LABEL[a];

/** `own` is the signed-in person's own row: it offers their address alone, never a revoke, sign out or access of themselves. */
type RowProps = { person: Me; store: PeopleStore; own: boolean };

/**
 * A row's one line of actions: what Studio reaches for, then More with the
 * rest, Revoke last and set apart. `run` starts one; `refs` let focus come
 * back to the button that opened an editor once it closes.
 */
function Actions({
  person,
  own,
  run,
  refs,
  busy,
}: {
  person: Me;
  own: boolean;
  /** The shown action whose request is out (a new link): its button says so, and a second press waits. */
  busy: RowAction | null;
  run: (a: RowAction, from: string) => void;
  refs: RefObject<Record<string, HTMLButtonElement | null>>;
}) {
  const menuClass = useContext(MenuClass);
  const align = useContext(MoreAlign);
  const { shown, more } = rowActions({ own, ended: ended(person), email: !!person.email });
  const items: MenuEntry[] = more.flatMap((a): MenuEntry[] => [
    ...(a === 'revoke' ? (['-'] as const) : []),
    { label: labelOf(a, person), value: a, danger: a === 'revoke' },
  ]);
  const { triggerProps, menu } = useMenu({
    items,
    align,
    className: menuClass,
    label: `More for ${person.name}`,
    onSelect: (value) => run(value as RowAction, 'more'),
  });
  return (
    <div className="rv-row rv-acts">
      {shown.map((a) => (
        <Button
          key={a}
          ref={(el: HTMLButtonElement | null) => {
            refs.current[a] = el;
          }}
          kind="tertiary"
          size={null}
          className="rv-act"
          label={labelOf(a, person)}
          busy={busy === a}
          onClick={() => run(a, a)}
        />
      ))}
      {more.length ? (
        <>
          <Button
            {...triggerProps}
            ref={(el: HTMLButtonElement | null) => {
              triggerProps.ref(el);
              refs.current.more = el;
            }}
            kind="tertiary"
            size={null}
            className="rv-act rv-more"
            label="More"
            aria-label={`More for ${person.name}`}
            trailing={<Chevron />}
          />
          {menu}
        </>
      ) : null}
    </div>
  );
}

/**
 * What takes focus when a row opens something: the choice for access, Keep
 * on a question (never the destructive answer), Copy on a new link. None for
 * the email editor, which focuses its field on a pointer and not on touch.
 */
const FIRST_FOCUS: Record<Exclude<Mode, 'idle'>, string> = {
  email: ':not(*)',
  access: '.select',
  revoke: '.rv-row > .btn:last-child',
  signOut: '.rv-row > .btn:last-child',
  link: '.rv-copy',
};

function PersonRow({ person, store, own }: RowProps) {
  const [mode, setMode] = useState<Mode>('idle');
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState<RowAction | null>(null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const back = useRef<string | null>(null);
  const inline = useRef<HTMLFieldSetElement>(null);
  // Whatever closes in the row hands focus back to the button that opened it, or to More; what opens takes it
  // (the email editor focuses its own field).
  useEffect(() => {
    if (mode !== 'idle') {
      inline.current?.querySelector<HTMLElement>(FIRST_FOCUS[mode])?.focus();
      return;
    }
    if (!back.current) return;
    (refs.current[back.current] ?? refs.current.more)?.focus();
    back.current = null;
  }, [mode]);
  const idle = () => setMode('idle');
  const showLink = (href: string) => {
    setLink({ name: person.name, href });
    setMode('link');
  };
  const run = (a: RowAction, from: string) => {
    back.current = from;
    if (a !== 'link') return setMode(a);
    if (busy) return;
    setBusy('link');
    act(
      store
        .newLink(person.id)
        .then(showLink)
        .finally(() => setBusy(null)),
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
  // Escape steps back out of what the row opened, unless a menu inside it owns the key.
  const onKey = (e: KeyboardEvent<HTMLFieldSetElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu.is-open')) return;
    e.preventDefault();
    e.stopPropagation();
    idle();
  };
  return (
    <>
      <Who person={person} editing={mode === 'email'} />
      {mode === 'idle' ? (
        <Actions person={person} own={own} run={run} refs={refs} busy={busy} />
      ) : (
        <fieldset ref={inline} className="rv-inline" aria-label={person.name} onKeyDown={onKey}>
          {views[mode]()}
        </fieldset>
      )}
    </>
  );
}

/**
 * `only` fixes the kind the form adds, for a list that holds one kind (the
 * studio hub's sections); `menuClassName` is the class of every select's
 * and menu's popup, the review panel's harness material unless a page gives
 * its own; `menuAlign` the edge of More its menu lines up with.
 */
export function People({
  store,
  me,
  people,
  access,
  only,
  menuClassName = 'rv-menu',
  menuAlign = 'start',
}: {
  store: PeopleStore;
  me: Me | null;
  people: Me[] | null;
  access: Access | null;
  only?: PersonKind;
  menuClassName?: string;
  menuAlign?: 'start' | 'end';
}) {
  const [link, setLink] = useState<Link | null>(null);
  return (
    <MenuClass.Provider value={menuClassName}>
      <MoreAlign.Provider value={menuAlign}>
        <div className="rv-body">
          <section className="rv-add" aria-label="Add someone">
            <AddForm store={store} clientDefault={access} only={only} onLink={setLink} />
            {/* Keyed by the link, so a second one starts on Copy again. */}
            {link && <ShareLink key={link.href} link={link} />}
          </section>
          {people === null ? (
            <p className="rv-muted">Loading people…</p>
          ) : (
            <ul className="rv-people">
              {people.map((p) => (
                <li key={p.id} data-revoked={p.revokedAt ? '' : undefined}>
                  {p.revokedAt ? (
                    <Who person={p} />
                  ) : (
                    <PersonRow person={p} store={store} own={p.id === me?.id} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </MoreAlign.Provider>
    </MenuClass.Provider>
  );
}
