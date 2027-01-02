// The review layer on a deployed prototype. One round button turns comment
// mode on: pins appear, a click anywhere starts a comment, and a pin opens its
// thread in a card beside it. Off, the page carries only the button. It is
// harness, not product: it wears the harness material and never borrows the
// prototype's chrome. One file per part; this one holds the state and wires them.
// What a person sees is what the server sent them: Client view asks the server
// for a Client's list, and the audience filter only narrows Studio's own.
import { useStoredState } from '@kit/hooks';
import { areCommentsHidden, isClientView, setClientView, setCommentsHidden } from '@kit/prefs';
import { Button, toast } from '@kit/ui';
import {
  type Dispatch,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { type Anchor, type Audience, type Comment, isRoot } from '../../core/review/model';
import { can, hasAudiences, viewOf } from '../../core/review/policy';
import {
  captureAnchor,
  currentUrl,
  isInPlace,
  openAnchor,
  type PageState,
  pageState,
  pinPoint,
  resumeAnchor,
  scrollToTarget,
  setPageState,
  stateOf,
} from './anchor';
import { Bar } from './Bar';
import { Card } from './Card';
import { useCarry } from './carry';
import { createReviewStore, pageScope, type ReviewStore, useReviewState } from './client';
import { Field } from './Field';
import { Launcher } from './Launcher';
import { describe, draftPoint, PickLayer } from './PickLayer';
import { Pins } from './Pins';
import { DEFAULT_SPOT, isSpot, type Spot } from './snap';
import { ThreadCard } from './ThreadCard';
import { keptOn, takeUnsent } from './unsent';
import {
  type Draft,
  draftOf,
  filtered,
  filterNote,
  initialView,
  lensOf,
  replyOf,
  roundOf,
  samePage,
  scopeOf,
  stepTarget,
  threadOf,
  type View,
  type ViewAction,
  view,
} from './view';
import './review.css';

/** What turns comment mode on and off, where a page has its own place for it. */
export type LaunchProps = { commenting: boolean; openCount: number; onToggle: () => void };
type Props = {
  prototype: string;
  feature: string;
  states: string[];
  /** The page's own button, in place of the round one. */
  launch?: (props: LaunchProps) => ReactNode;
  /** Hands a thread to Claude, where the page has a chat beside it. */
  onAsk?: (root: Comment) => void;
};
type State = ReturnType<ReviewStore['get']>;
type Where = { prototype: string; feature: string };
type Lens = ReturnType<typeof lensOf>;

/** Studio in Client view: the same person, judged by the rules as a Client of this page's client, so Studio's controls step aside. */
const asClient = (s: State): State =>
  s.me ? { ...s, me: { ...s.me, kind: 'client', client: s.client } } : s;

/** The page's path, query and hash, kept current as hash routes change. */
function useCurrentUrl(): string {
  const [url, setUrl] = useState(currentUrl);
  useEffect(() => {
    const onRoute = () => setUrl(currentUrl());
    addEventListener('hashchange', onRoute);
    return () => removeEventListener('hashchange', onRoute);
  }, []);
  return url;
}

// Toasts land bottom-right; lift them clear of the button while it rests there.
function useToastLift(active: boolean) {
  useEffect(() => {
    if (!active) return;
    document.documentElement.style.setProperty('--toast-lift', '56px');
    return () => {
      document.documentElement.style.removeProperty('--toast-lift');
    };
  }, [active]);
}

/** Esc steps back one level, unless a menu or a text box with words in it owns the key. */
function useEscape(active: boolean, dispatch: Dispatch<ViewAction>) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu.is-open')) return;
      if (e.target instanceof HTMLTextAreaElement && e.target.value) return;
      dispatch({ type: 'escape' });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [active, dispatch]);
}

/** Where the button rests, remembered per browser like the theme. */
function useSpot(): [Spot, (s: Spot) => void] {
  const [stored, setStored] = useStoredState<string>('proto:comments-spot', DEFAULT_SPOT);
  return [isSpot(stored) ? stored : DEFAULT_SPOT, setStored];
}

const AND = new Intl.ListFormat('en', { type: 'conjunction' });

/** Names what opening a comment could not set back, so nobody takes the page for what the commenter saw. */
function sayMissing(missing: string[]) {
  if (!missing.length) return;
  toast(
    `Could not set back ${AND.format(missing)}: this page no longer has ${missing.length > 1 ? 'them' : 'it'}.`,
  );
}

/**
 * Opening a thread left on this page sets the page to its state, and the next
 * thread to the next one's; closing the card or leaving comment mode puts back
 * the page as it was before the first. A thread from another path or query
 * keeps the page as it was: Show state in its menu reloads to it.
 */
function useThreadState(current: Comment | undefined, closed: boolean) {
  const home = useRef<PageState | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const anchor = current?.anchor;
  const goHome = () => {
    if (home.current) setPageState(home.current);
    home.current = null;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a thread's state applies when it opens, not when its comments reload.
  useEffect(() => {
    if (anchor && isInPlace(anchor)) {
      home.current ??= pageState();
      // Once the page is in the thread's state, its element is the one to bring into view.
      setPageState(stateOf(anchor), (missing) => {
        sayMissing(missing);
        scrollToTarget(anchor);
      });
    } else if (anchor || closed) goHome();
  }, [current?.id, closed]);
  // Leaving comment mode. Deferred a task, so React's dev remount (StrictMode) cancels it rather than going home.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on unmount only.
  useEffect(() => {
    clearTimeout(leaving.current);
    return () => {
      leaving.current = setTimeout(goHome);
    };
  }, []);
}

/**
 * The view, its remembered parts kept in kit/prefs, and the list loaded for
 * it: Client view asks the server for a Client's list, which for a Client
 * changes nothing.
 */
function useView(store: ReviewStore): [View, Dispatch<ViewAction>] {
  const [v, dispatch] = useReducer(view, undefined, () => initialView(areCommentsHidden(), isClientView()));
  useEffect(() => {
    resumeAnchor((id, missing) => {
      dispatch({ type: 'open', id });
      sayMissing(missing);
    });
  }, []);
  useEffect(() => {
    void store.load(v.clientView ? 'client' : undefined);
  }, [store, v.clientView]);
  useEffect(() => setCommentsHidden(v.hidden), [v.hidden]);
  useEffect(() => setClientView(v.clientView), [v.clientView]);
  useEscape(v.commenting, dispatch);
  return [v, dispatch];
}

/**
 * Once signed in, a comment kept when the session ended mid-send (unsent.ts)
 * comes back, to the person who wrote it on this page only, once: its thread
 * opens with the reply in the box, or a new comment on the whole page opens
 * with the words in it (the spot it was pinned to is not kept). Anything
 * else kept is dropped.
 */
function useResume(s: Pick<State, 'status' | 'me'>, dispatch: Dispatch<ViewAction>) {
  const me = s.status === 'ready' ? (s.me?.id ?? null) : null;
  useEffect(() => {
    if (!me) return;
    const kept = takeUnsent(me, location.pathname);
    if (!kept) return;
    if (kept.thread) return dispatch({ type: 'open', id: kept.thread, body: kept.body });
    dispatch({ type: 'start' });
    dispatch({ type: 'draft', draft: { target: null, offset: null, body: kept.body } });
  }, [me, dispatch]);
}

export function Review({ prototype, feature, states, launch, onAsk }: Props) {
  const carry = useCarry();
  const store = useMemo(() => createReviewStore(prototype, undefined, carry), [prototype, carry]);
  const s = useReviewState(store);
  const [v, dispatch] = useView(store);
  useResume(s, dispatch);
  const [spot, setSpot] = useSpot();
  const url = useCurrentUrl();

  const shown = s.status === 'ready' || s.status === 'guest';
  useToastLift(shown && !launch && !v.hidden && spot === 'bottom-right');
  if (!shown) return null;

  const roots = s.comments.filter(isRoot);
  // Every open thread the person was sent, never the filtered list: a narrowed filter cannot hide one.
  const openCount = roots.filter((c) => c.status === 'open').length;
  const onToggle = () => dispatch({ type: v.commenting ? 'stop' : 'start' });
  return (
    <div data-harness="review" className="rv">
      {v.commenting &&
        (s.status === 'guest' ? (
          <GuestCard onClose={() => dispatch({ type: 'stop' })} />
        ) : (
          <Commenting
            store={store}
            s={s}
            v={v}
            dispatch={dispatch}
            url={url}
            where={{ prototype, feature }}
            states={states}
            roots={roots}
            canHide={!launch}
            onAsk={onAsk}
          />
        ))}
      {launch ? (
        launch({ commenting: v.commenting, openCount, onToggle })
      ) : (
        <Launcher
          hidden={v.hidden}
          commenting={v.commenting}
          openCount={openCount}
          spot={spot}
          onSpot={setSpot}
          onToggle={onToggle}
          onShow={() => dispatch({ type: 'show' })}
        />
      )}
    </div>
  );
}

/** Where a kept comment comes back, in plain words. */
const KEPT = {
  reply: 'Your reply is kept in this tab. Reload once you are signed in and it comes back in its thread.',
  comment:
    'Your comment is kept in this tab. Reload once you are signed in and it comes back as a comment on the whole page, not pinned.',
};

/**
 * The session ended after the page loaded (a revoke, a sign out everywhere,
 * or the end of their access): comment mode is this card and nothing else.
 * Reload picks up a session signed in since, in another tab; a comment the
 * send lost is kept in this tab for then, and the card says where it comes back.
 */
function GuestCard({ onClose }: { onClose: () => void }) {
  const kept = keptOn(location.pathname);
  return (
    <Card at={null} label="Comments" onDismiss={onClose}>
      <div className="rv-note">
        <strong>You are signed out</strong>
        <p>
          Ask the studio for a new link to read and leave comments. Signed in again in another tab? Reload.
        </p>
        {kept ? <p>{kept.reply ? KEPT.reply : KEPT.comment}</p> : null}
        <Button
          kind="secondary"
          size={null}
          className="rv-note-act"
          label="Reload"
          onClick={() => location.reload()}
        />
      </div>
    </Card>
  );
}

type ModeProps = {
  store: ReviewStore;
  s: State;
  v: View;
  dispatch: Dispatch<ViewAction>;
  url: string;
  where: Where;
  states: string[];
  roots: Comment[];
  canHide: boolean;
  onAsk?: (root: Comment) => void;
};

/** Everything comment mode puts on the page: the surface, the pins, the bar and the one card. */
function Commenting(props: ModeProps) {
  const { store, s: real, v, dispatch, url, where, states, roots, canHide, onAsk } = props;
  // In the internal space nothing has an audience: Studio is Studio there, with no marks and no Client view.
  const lens = lensOf(viewOf(real.me) === 'studio' && hasAudiences(real), v);
  const s = lens.clientView ? asClient(real) : real;
  const currentId = threadOf(v.card);
  const current = roots.find((c) => c.id === currentId);
  useThreadState(current, !v.card);
  const shown = filtered(roots, v);
  const round = roundOf(shown, v.resolved, currentId);
  const draft = draftOf(v.card);
  const open = (id: string) => dispatch({ type: 'open', id });
  // The thread's element comes into view once its state is set (useThreadState); its card follows the pin.
  const step = (by: number) => {
    const next = stepTarget(round, currentId, by);
    if (!next) return;
    open(next.id);
  };

  return (
    <>
      <PickLayer onPick={(d) => dispatch({ type: 'draft', draft: d })} onOpen={open} />
      <Pins
        comments={round.filter((c) => !!c.anchor && samePage(c.anchor.url, url))}
        active={currentId}
        draft={draft}
        onOpen={open}
      />
      <ModeBar
        store={store}
        s={s}
        lens={lens}
        v={v}
        dispatch={dispatch}
        round={round}
        roots={shown}
        index={current ? round.indexOf(current) : -1}
        onStep={step}
        canHide={canHide}
      />
      {current && (
        <OpenThread
          key={current.id}
          store={store}
          s={s}
          root={current}
          reply={replyOf(v.card)}
          round={round}
          mark={lens.asStudio}
          url={url}
          states={states}
          open={open}
          onStep={step}
          onAsk={onAsk && (() => onAsk(current))}
          onClose={() => dispatch({ type: 'close' })}
        />
      )}
      {draft && (
        <DraftCard
          store={store}
          draft={draft}
          where={where}
          states={states}
          audience={draftAudience(lens)}
          dispatch={dispatch}
        />
      )}
      {v.card?.type === 'people' && (
        <PeopleCard store={store} s={s} onClose={() => dispatch({ type: 'close' })} />
      )}
    </>
  );
}

// Only Studio opens People, so its code loads when the card opens, never with the panel.
const People = lazy(() => import('./People').then((m) => ({ default: m.People })));

function PeopleCard({ store, s, onClose }: { store: ReviewStore; s: State; onClose: () => void }) {
  return (
    <Card at={null} by=".rv-bar-more" label="People" onDismiss={onClose}>
      <header className="rv-card-head">
        <h2 className="rv-title">People</h2>
        <span className="rv-spacer" />
        <Button
          kind="tertiary"
          size={null}
          icon="x-close"
          iconSize={16}
          aria-label="Close"
          onClick={onClose}
        />
      </header>
      <Suspense fallback={null}>
        <People store={store} me={s.me} people={s.people} access={s.access} mail={s.mail} />
      </Suspense>
    </Card>
  );
}

/** Comment mode's bar, wired to the view and the store. */
function ModeBar({
  store,
  s,
  lens,
  v,
  dispatch,
  round,
  roots,
  index,
  onStep,
  canHide,
}: Pick<ModeProps, 'store' | 's' | 'v' | 'dispatch' | 'roots' | 'canHide'> & {
  lens: Lens;
  round: Comment[];
  index: number;
  onStep: (by: number) => void;
}) {
  return (
    <Bar
      count={round.length}
      index={index}
      onStep={onStep}
      scope={scopeOf(v.card)}
      onScope={(scope) => {
        // Pressing the side already on does nothing: Pin never closes a thread you are reading.
        if (scope === scopeOf(v.card)) return;
        dispatch(
          scope === 'page' ? { type: 'draft', draft: { target: null, offset: null } } : { type: 'close' },
        );
      }}
      resolved={v.resolved}
      resolvedCount={roots.filter((c) => c.status === 'resolved').length}
      // In the Mac app people are managed on the studio's own pages.
      canManagePeople={useCarry() === null && can(s.me, pageScope(s), 'people')}
      canFilter={lens.asStudio}
      filter={v.filter}
      filterNote={filterNote(v)}
      onFilter={(filter) => dispatch({ type: 'filter', filter })}
      canClientView={lens.asStudio || lens.clientView}
      clientView={lens.clientView}
      onClientView={(on) => dispatch({ type: 'clientView', on })}
      error={s.error}
      onResolved={() => dispatch({ type: 'resolved' })}
      onPeople={() => {
        dispatch({ type: 'people' });
        if (!s.people) void store.loadPeople().catch(() => {});
      }}
      onHide={canHide ? () => dispatch({ type: 'hide' }) : undefined}
      onDone={() => dispatch({ type: 'stop' })}
      onDismissError={store.clearError}
    />
  );
}

/** The thread card, beside its pin when the pin is on this view. */
function OpenThread({
  store,
  s,
  root,
  reply,
  round,
  mark,
  url,
  states,
  open,
  onStep,
  onAsk,
  onClose,
}: {
  store: ReviewStore;
  s: State;
  root: Comment;
  /** A reply given back after a reload, which the box starts with. */
  reply?: string;
  round: Comment[];
  mark: boolean;
  url: string;
  states: string[];
  open: (id: string) => void;
  onStep: (by: number) => void;
  onAsk?: () => void;
  onClose: () => void;
}) {
  const here = (c: Comment) => (c.anchor && samePage(c.anchor.url, url) ? c.anchor : null);
  const anchor = root.anchor;
  return (
    <ThreadCard
      store={store}
      me={s.me}
      scope={pageScope(s)}
      root={root}
      reply={reply}
      replies={s.comments.filter((c) => c.thread === root.id && c.id !== root.id)}
      mark={mark}
      index={round.indexOf(root)}
      total={round.length}
      states={states}
      at={here(root) ? () => pinPoint(root.anchor as Anchor, true) : null}
      onStep={onStep}
      onAsk={onAsk}
      onClose={onClose}
      // A thread on this page is already in its state; one from another path or query reloads to it.
      onShow={
        anchor && !isInPlace(anchor)
          ? () =>
              openAnchor(anchor, root.id, (missing) => {
                open(root.id);
                sayMissing(missing);
              })
          : undefined
      }
    />
  );
}

/**
 * Who a new thread is for. Studio chooses, internal first. In Client view it
 * is client-facing, as a Client's would be. A Client sends none: the server
 * makes theirs client-facing.
 */
type DraftAudience = 'choose' | 'client' | null;
const draftAudience = (lens: Lens): DraftAudience => {
  if (lens.asStudio) return 'choose';
  return lens.clientView ? 'client' : null;
};

const AUDIENCES: { value: Audience; label: string; title: string }[] = [
  { value: 'internal', label: 'Internal', title: 'Only Studio sees it' },
  { value: 'client', label: 'Client-facing', title: 'Everyone sees it, the client included' },
];

/** Studio's choice on a new thread, in the head beside the title. Fixed once posted: to tell the client later, write a new one. */
function AudienceChoice({ value, onChange }: { value: Audience; onChange: (a: Audience) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings a border and a legend the card does not want
    <div className="rv-toggle rv-audience" role="group" aria-label="Who sees it">
      {AUDIENCES.map((a) => (
        <button
          key={a.value}
          type="button"
          aria-pressed={value === a.value}
          title={a.title}
          onClick={() => onChange(a.value)}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

function DraftCard({
  store,
  draft,
  where,
  states,
  audience,
  dispatch,
}: {
  store: ReviewStore;
  draft: Draft;
  where: Where;
  states: string[];
  audience: DraftAudience;
  dispatch: Dispatch<ViewAction>;
}) {
  const [chosen, setChosen] = useState<Audience>('internal');
  const sent = audience === 'choose' ? chosen : audience;
  return (
    // The highlight shows sighted people what it is on; the label tells everyone else.
    <Card
      at={() => draftPoint(draft)}
      label={`New comment on ${describe(draft.target)}`}
      onDismiss={() => dispatch({ type: 'close' })}
    >
      <header className="rv-card-head">
        <h2 className="rv-title">New comment</h2>
        {audience === 'choose' && <AudienceChoice value={chosen} onChange={setChosen} />}
        <span className="rv-spacer" />
        <Button
          kind="tertiary"
          size={null}
          icon="x-close"
          iconSize={16}
          aria-label="Close"
          onClick={() => dispatch({ type: 'close' })}
        />
      </header>
      <div className="rv-card-foot">
        <Field
          label="New comment"
          placeholder="Add a comment"
          send="Post"
          initial={draft.body}
          autoFocus
          onSend={async (body) => {
            const anchor = captureAnchor(where, draft.target, draftPoint(draft));
            const c = await store.add(body, anchor, states, sent);
            dispatch({ type: 'open', id: c.id });
          }}
          onCancel={() => dispatch({ type: 'close' })}
        />
      </div>
    </Card>
  );
}
