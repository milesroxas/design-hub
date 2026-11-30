import { fmtDate, plural } from '@kit/format';
import { useStoredState } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { isClientView, setClientView } from '@kit/prefs';
import { Button, Toaster, toast } from '@kit/ui';
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from 'react';
import { placeLabel } from '../core/catalog';
import { featureTitle, guideHref } from '../core/feature';
import { TRACK_LABEL, TRACKS, type Track } from '../core/project';
import type { Audience } from '../core/review/model';
import { AUDIENCE_LABEL, audienceIn, emptyState, lensOf, withAudience } from './audience';
import { ClientViewNote } from './ClientViewNote';
import { type Hub, loadHub, saveAudience } from './hub';
import { type Entry, guides } from './registry';
import { signedOut } from './review/client';
import './shell.css';

// The index is built from the server's answer (shell/hub.ts): Studio's view
// lists every prototype, a Client's only the client-facing ones. Studio,
// outside Client view, sees each prototype's audience and a switch for it.
//
// One group per feature: its one primary prototype, its alternates on a rail
// under it, then its explorations folded away. A second sprint
// becomes an alternate, since a feature has one primary. Prototypes with no
// feature fold into their own group. Archived ones leave their group.
type Group = {
  id: string;
  title: string;
  guide?: string;
  items: Entry[];
  alternates: Entry[];
  explorations: Entry[];
};
const groupsOf = (list: Entry[]): Group[] => {
  const live = list.filter((e) => e.status !== 'archived');
  const features = [...new Set(live.map((e) => e.feature).filter(Boolean))];
  return [
    ...features.map((f) => {
      const own = live.filter((e) => e.feature === f);
      const primary = own.find((e) => e.kind === 'sprint');
      const alternates = own.filter((e) => e.kind !== 'exploration' && e !== primary);
      return {
        id: `feature-${f}`,
        title: featureTitle(f),
        guide: guides.has(f)
          ? import.meta.env.BASE_URL === '/'
            ? guideHref(f)
            : `${import.meta.env.BASE_URL}guide/${f}/`
          : undefined,
        items: primary ? [primary] : alternates,
        alternates: primary ? alternates : [],
        explorations: own.filter((e) => e.kind === 'exploration'),
      };
    }),
    {
      id: 'unassigned',
      title: 'Without a feature',
      items: [],
      alternates: [],
      explorations: live.filter((e) => !e.feature),
    },
    {
      id: 'archived',
      title: 'Archived',
      items: list.filter((e) => e.status === 'archived'),
      alternates: [],
      explorations: [],
    },
  ].filter((g) => g.items.length || g.alternates.length || g.explorations.length);
};

/** The track the index shows, remembered per browser. Only the tracks the prototypes use are offered; a stale choice shows all. */
function useTrackFilter(entries: Entry[]) {
  const [track, setTrack] = useStoredState<Track | 'all'>('index-track', 'all');
  const tracks = TRACKS.filter((t) => entries.some((e) => e.track === t));
  const inTrack = (e: Entry) => track === 'all' || !tracks.includes(track) || e.track === track;
  return { filter: { tracks, value: track, onChange: setTrack }, inTrack };
}

const byQuery = (q: string) => (e: Entry) =>
  !q || `${e.title} ${e.summary} ${e.slug}`.toLowerCase().includes(q);

/** The filter text and the track, and the entries they leave: the chosen track's, matching the text. */
function useIndexFilter(entries: Entry[]) {
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim().toLowerCase());
  const { filter, inTrack } = useTrackFilter(entries);
  return { query, setQuery, q, shown: entries.filter(inTrack).filter(byQuery(q)), trackFilter: filter };
}

const RISE_CAP = 8;
const rise = (i: number) => ({ '--i': Math.min(i, RISE_CAP) }) as CSSProperties;

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string; signedOut: boolean }
  | { status: 'ready'; hub: Hub };

/**
 * The index as the server answers it for this view, and Studio's switch.
 * A switch shows at once and is undone, with a toast, if the save fails.
 * One save at a time per prototype: its switch waits until the answer, so a
 * late failure never undoes a later switch.
 */
function useHub(clientView: boolean) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  useEffect(() => {
    let current = true;
    setLoaded({ status: 'loading' });
    loadHub(clientView).then(
      (hub) => current && setLoaded({ status: 'ready', hub }),
      (error: Error) =>
        current && setLoaded({ status: 'error', message: error.message, signedOut: signedOut(error) }),
    );
    return () => {
      current = false;
    };
  }, [clientView]);
  const mark = useCallback((slug: string, audience: Audience) => {
    setLoaded((l) =>
      l.status === 'ready'
        ? {
            status: 'ready',
            hub: { ...l.hub, clientFacing: withAudience(l.hub.clientFacing, slug, audience) },
          }
        : l,
    );
  }, []);
  const onSwitch = useCallback(
    (entry: Entry, audience: Audience) => {
      if (busy.current.has(entry.slug)) return;
      busy.current.add(entry.slug);
      setSaving(new Set(busy.current));
      mark(entry.slug, audience);
      saveAudience(entry.slug, audience)
        .catch((error: Error) => {
          // Only this prototype, back to what it was before this save.
          mark(entry.slug, audience === 'client' ? 'internal' : 'client');
          const as = audience === 'client' ? 'client-facing' : 'internal';
          toast(`Could not mark ${entry.title} ${as}. ${error.message}`, { kind: 'error' });
        })
        .finally(() => {
          busy.current.delete(entry.slug);
          setSaving(new Set(busy.current));
        });
    },
    [mark],
  );
  return { loaded, onSwitch, saving };
}

/** Client view, remembered per browser in kit/prefs (the comment layer reads the same choice). */
function useClientView(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(isClientView);
  const set = useCallback((next: boolean) => {
    setClientView(next);
    setOn(next);
  }, []);
  return [on, set];
}

export function Index() {
  const [clientView, setView] = useClientView();
  const { loaded, onSwitch, saving } = useHub(clientView);
  const lens = loaded.status === 'ready' ? lensOf(loaded.hub.me, loaded.hub.view) : null;
  // Leave stays in reach when the index did not load, so Client view is never a dead end.
  const note = lens ? lens.clientView : loaded.status === 'error' && clientView;
  return (
    <>
      <IndexPage
        loaded={loaded}
        controls={lens?.controls ? { onSwitch, saving } : null}
        head={lens?.controls ? <ClientViewButton onEnter={() => setView(true)} /> : null}
      />
      {note ? <ClientViewNote onLeave={() => setView(false)} /> : null}
      <Toaster />
    </>
  );
}

/** Studio's way into Client view: the index, and every comment, as a client gets them. */
function ClientViewButton({ onEnter }: { onEnter: () => void }) {
  return (
    <Button
      kind="tertiary"
      size="sm"
      icon="briefcase-01"
      iconSize={16}
      className="index-client-view"
      label="Client view"
      title="See the prototypes as a client does"
      onClick={onEnter}
    />
  );
}

type Controls = Omit<NonNullable<AudienceControls>, 'clientFacing'> | null;

function IndexPage({ loaded, controls, head }: { loaded: Loaded; controls: Controls; head: ReactNode }) {
  if (loaded.status === 'ready')
    return (
      <IndexList
        entries={loaded.hub.entries}
        failed={loaded.hub.failed}
        view={loaded.hub.view}
        audience={controls ? { ...controls, clientFacing: loaded.hub.clientFacing } : null}
        head={head}
      />
    );
  return (
    <main className="index" aria-busy={loaded.status === 'loading'}>
      <IndexHead>{head}</IndexHead>
      {loaded.status === 'error' ? <LoadFailed loaded={loaded} /> : null}
    </main>
  );
}

/** The index did not load: signed out says how to sign in again, as the client's hub does; anything else says why. */
function LoadFailed({ loaded }: { loaded: Extract<Loaded, { status: 'error' }> }) {
  if (!loaded.signedOut)
    return (
      <p className="index-none" role="alert">
        The prototypes did not load: {loaded.message}
      </p>
    );
  return (
    <section className="index-empty index-signed-out" role="alert">
      <h2>You are signed out</h2>
      <p>Reload the page to see how to sign in again.</p>
      <Button kind="secondary" size="sm" label="Reload" onClick={() => location.reload()} />
    </section>
  );
}

function IndexHead({ children }: { children?: ReactNode }) {
  // Tested in place, so a base `/` build drops the branch and keeps its bytes.
  if (import.meta.env.BASE_URL !== '/') return <BasedHead>{children}</BasedHead>;
  return (
    <header className="index-head">
      <div className="index-head-row">
        <h1>Prototypes</h1>
        {children}
      </div>
      <p className="index-voice">
        High-fidelity sketches in code, made as we sprint on features and improve the product.
      </p>
    </header>
  );
}

/**
 * The head of a project's hub under its base (`/<project>/`): the way back
 * to the client's hub at the host root, then the head as at `/`. Styled
 * inline, from kit/ui's button, so the hub's stylesheet stays as it was.
 */
function BasedHead({ children }: { children?: ReactNode }) {
  return (
    <header className="index-head">
      <a
        className="btn btn-tertiary btn-sm"
        href="/"
        style={{ alignSelf: 'flex-start', height: 44, marginInlineStart: -10 }}
      >
        <Icon name="arrow-left" size={16} />
        <span className="btn-label">All projects</span>
      </a>
      <div className="index-head-row">
        <h1>Prototypes</h1>
        {children}
      </div>
      <p className="index-voice">
        High-fidelity sketches in code, made as we sprint on features and improve the product.
      </p>
    </header>
  );
}

/** Studio's audience controls, outside Client view: the client-facing slugs and the switch. */
type AudienceControls = {
  clientFacing: string[];
  onSwitch: (entry: Entry, audience: Audience) => void;
  /** Prototypes whose switch waits on a save. */
  saving: ReadonlySet<string>;
} | null;

function IndexList({
  entries,
  failed,
  view,
  audience,
  head,
}: {
  entries: Entry[];
  failed: number;
  view: Hub['view'];
  audience: AudienceControls;
  head: ReactNode;
}) {
  const { query, setQuery, q, shown, trackFilter } = useIndexFilter(entries);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [opened, setOpened] = useStoredState<Record<string, boolean>>('index-explorations-open', {});
  const [instant, setInstant] = useState(false);
  const main = useRef<HTMLElement>(null);
  const groups = groupsOf(shown);
  const archivedTotal = entries.filter((e) => e.status === 'archived').length;
  // A back-forward cache restore brings the faded page back; undo the exit.
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(null);
    };
    addEventListener('pageshow', restore);
    return () => removeEventListener('pageshow', restore);
  }, []);

  // Arrows walk the rows; keyboard moves never animate.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = Array.from(
      main.current?.querySelectorAll<HTMLAnchorElement>('.index-row, .index-fold:not([inert]) .index-card') ??
        [],
    );
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement as HTMLAnchorElement);
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0);
    rows[next]?.focus();
    e.preventDefault();
  };

  // Pointer opens fade the page while the prototype loads. A keyboard open
  // (detail 0) is instant, and a modified click opens elsewhere, so neither fades.
  const onOpen = (e: MouseEvent<HTMLAnchorElement>, slug: string) => {
    if (e.detail === 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    setLeaving(slug);
  };

  // A keyboard toggle (detail 0) opens and closes without motion.
  const onToggle = (e: MouseEvent<HTMLButtonElement>, id: string) => {
    setInstant(e.detail === 0);
    setOpened((o) => ({ ...o, [id]: !o[id] }));
  };

  const rows = (items: Entry[], from: number) =>
    items.map((e, i) => (
      <li key={e.slug} className="index-rise" style={rise(from + i)}>
        <a
          className="index-row"
          href={`${import.meta.env.BASE_URL}${e.slug}/`}
          data-kind={e.kind}
          data-chosen={leaving === e.slug || undefined}
          onClick={(ev) => onOpen(ev, e.slug)}
        >
          <span className="index-title">{e.title}</span>
          <span className="index-summary">{e.summary}</span>
          <EntryMeta entry={e} className="index-meta" />
        </a>
        <AudienceSwitch entry={e} controls={audience} />
      </li>
    ));

  let slot = 0;
  return (
    <main className={indexClass(leaving, audience)} ref={main} onKeyDown={onKeyDown}>
      <IndexHead>{head}</IndexHead>
      <TrackFilter {...trackFilter} />
      {entries.length > 6 ? (
        <label className="index-filter">
          <span className="sr-only">Filter prototypes</span>
          <input
            type="search"
            placeholder="Filter"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      ) : null}
      <IndexNotes view={view} total={entries.length} failed={failed} />
      {groups.map((g) => {
        const from = slot;
        const alt = from + 1 + g.items.length;
        const sub = g.alternates.length ? alt + 1 + g.alternates.length : alt;
        const open = Boolean(q || opened[g.id]);
        slot = g.explorations.length ? sub + 1 + (open ? g.explorations.length : 0) : sub;
        return (
          <section key={g.id} aria-labelledby={`group-${g.id}`} className="index-group">
            <div className="index-section index-rise" style={rise(from)}>
              <h2 id={`group-${g.id}`}>{g.title}</h2>
              {g.guide ? (
                <a className="index-guide" href={g.guide}>
                  Walkthrough
                  <span className="sr-only"> for {g.title}</span>
                  <Icon name="arrow-right" size={16} />
                </a>
              ) : null}
            </div>
            {g.items.length ? <ul className="index-list">{rows(g.items, from + 1)}</ul> : null}
            {g.alternates.length ? (
              <div className="index-alternates">
                <h3
                  id={`group-${g.id}-alternates`}
                  className="index-alternates-label index-rise"
                  style={rise(alt)}
                >
                  Alternates
                </h3>
                <ul className="index-list" aria-labelledby={`group-${g.id}-alternates`}>
                  {rows(g.alternates, alt + 1)}
                </ul>
              </div>
            ) : null}
            {g.explorations.length ? (
              <Explorations
                group={g}
                at={sub}
                open={open}
                instant={instant}
                leaving={leaving}
                audience={audience}
                onToggle={(ev) => onToggle(ev, g.id)}
                onOpen={onOpen}
              />
            ) : null}
          </section>
        );
      })}
      {entries.length > 0 && shown.length === 0 ? (
        <p className="index-none" role="status">
          Nothing matches “{query}”.
        </p>
      ) : null}
      {entries.length > 0 ? (
        <footer className="index-foot index-rise" style={rise(slot)}>
          <p className="tabular">
            {plural(entries.length - archivedTotal, 'prototype')}
            {archivedTotal ? `, ${plural(archivedTotal, 'archived')}` : ''}
          </p>
        </footer>
      ) : null}
    </main>
  );
}

/** A group's explorations, folded away under a toggle until asked for or a search matches them. */
function Explorations({
  group,
  at,
  open,
  instant,
  leaving,
  audience,
  onToggle,
  onOpen,
}: {
  group: Group;
  at: number;
  open: boolean;
  instant: boolean;
  leaving: string | null;
  audience: AudienceControls;
  onToggle: (e: MouseEvent<HTMLButtonElement>) => void;
  onOpen: (e: MouseEvent<HTMLAnchorElement>, slug: string) => void;
}) {
  const foldId = `group-${group.id}-explorations`;
  return (
    <>
      <h3 id={`${foldId}-title`} className="index-subsection index-rise" style={rise(at)}>
        <button
          type="button"
          className="index-fold-toggle"
          aria-expanded={open}
          aria-controls={foldId}
          onClick={onToggle}
        >
          Explorations
          <span className="index-fold-count tabular">{group.explorations.length}</span>
          <Icon name="chevron-down" size={16} />
        </button>
      </h3>
      <div
        id={foldId}
        className="index-fold"
        data-open={open || undefined}
        data-instant={instant || undefined}
        inert={!open}
      >
        <ul className="index-cards" aria-labelledby={`${foldId}-title`}>
          {group.explorations.map((e, i) => (
            <li key={e.slug} className="index-rise" style={rise(at + 1 + i)}>
              <a
                className="index-card"
                href={`${import.meta.env.BASE_URL}${e.slug}/`}
                data-chosen={leaving === e.slug || undefined}
                onClick={(ev) => onOpen(ev, e.slug)}
              >
                <span className="index-card-head">
                  <span className="index-title">{e.title}</span>
                  <Icon name="arrow-right" size={16} />
                </span>
                <span className="index-summary">{e.summary}</span>
                <EntryMeta entry={e} className="index-card-meta" />
              </a>
              <AudienceSwitch entry={e} controls={audience} />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** One button per track the project's prototypes use, plus All; shown only when there are two or more. */
function TrackFilter({
  tracks,
  value,
  onChange,
}: {
  tracks: Track[];
  value: Track | 'all';
  onChange: (t: Track | 'all') => void;
}) {
  if (tracks.length < 2) return null;
  const options: (Track | 'all')[] = ['all', ...tracks];
  return (
    <fieldset className="index-tracks">
      <legend className="sr-only">Track</legend>
      {options.map((t) => (
        <button key={t} type="button" aria-pressed={value === t} onClick={() => onChange(t)}>
          {t === 'all' ? 'All' : TRACK_LABEL[t]}
        </button>
      ))}
    </fieldset>
  );
}

function EntryMeta({ entry, className }: { entry: Entry; className: string }) {
  return (
    <span className={className}>
      {entry.track ? <span>{TRACK_LABEL[entry.track]}</span> : null}
      <span>{placeLabel(entry)}</span>
      <span className="index-status" data-status={entry.status}>
        {entry.status}
      </span>
      <time dateTime={entry.created} className="tabular">
        {fmtDate(entry.created)}
      </time>
    </span>
  );
}

const indexClass = (leaving: string | null, audience: AudienceControls) =>
  ['index', leaving && 'is-leaving', audience && 'has-audience'].filter(Boolean).join(' ');

/** The empty index, or how many prototypes did not load. One that failed to load is never an empty index. */
function IndexNotes({ view, total, failed }: { view: Hub['view']; total: number; failed: number }) {
  const empty = emptyState(view, total + failed);
  if (empty) return <EmptyIndex kind={empty} />;
  if (!failed) return null;
  return (
    <p className="index-none" role="alert">
      {plural(failed, 'prototype')} did not load. Reload the page to try again.
    </p>
  );
}

/** The empty index: Studio's says how to start one; a Client's, or Client view's, that nothing is shared yet. */
function EmptyIndex({ kind }: { kind: 'studio' | 'client' }) {
  return (
    <section className="index-empty index-rise" style={rise(0)}>
      {kind === 'studio' ? (
        <>
          <h2>No prototypes yet</h2>
          <p>
            Write the problem and the one question in a README, then start one with{' '}
            <code>pnpm new &lt;slug&gt;</code>.
          </p>
        </>
      ) : (
        <>
          <h2>Nothing shared yet</h2>
          <p>Prototypes appear here once the studio shares them with you.</p>
        </>
      )}
    </section>
  );
}

/**
 * Studio's switch for one prototype, beside its row and never inside the
 * link: the audience in words (Internal in the internal comments' amber),
 * and a switch that marks it client-facing. It waits while its save is out.
 * Nothing outside Studio's view.
 */
function AudienceSwitch({ entry, controls }: { entry: Entry; controls: AudienceControls }) {
  if (!controls) return null;
  const audience = audienceIn(controls.clientFacing, entry.slug);
  const on = audience === 'client';
  const waiting = controls.saving.has(entry.slug);
  return (
    <span className="index-audience">
      <span className="index-audience-word" data-audience={audience}>
        {AUDIENCE_LABEL[audience]}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-disabled={waiting || undefined}
        aria-label={`Client-facing: ${entry.title}`}
        title={on ? 'Clients can open this prototype' : 'Only the studio can open this prototype'}
        className="index-switch"
        onClick={() => controls.onSwitch(entry, on ? 'internal' : 'client')}
      >
        <span className="index-switch-thumb" aria-hidden="true" />
      </button>
    </span>
  );
}
