import { fmtDate, plural } from '@kit/format';
import { useHashRoute, useStoredState } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { isClientView, setClientView } from '@kit/prefs';
import { Button, Toaster, toast } from '@kit/ui';
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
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
// A sidebar docks to the left: Search, then two views. Prototypes, grouped by
// feature with each feature nested under it as a jump, and Tools, which make
// assets for several features and so answer no one feature's question.
//
// One group per feature: its one primary prototype, its alternates on a rail
// under it, the takes shown to the client and not picked on a second rail,
// then its explorations folded away. A second sprint becomes an alternate,
// since a feature has one primary. Prototypes with no feature fold into their
// own group. Archived ones leave their group.
const VIEWS = {
  prototypes: {
    href: '#/',
    title: 'Prototypes',
    icon: 'grid-01',
    lede: 'High-fidelity sketches in code, made as we sprint on features and improve the product.',
  },
  tools: {
    href: '#/tools',
    title: 'Tools',
    icon: 'sliders-04',
    lede: 'Small apps that make the assets the prototypes and the product use.',
  },
} as const;
type View = keyof typeof VIEWS;
const inView = (e: Entry, view: View) => (e.kind === 'tool') === (view === 'tools');

type Group = {
  id: string;
  title?: string;
  guide?: string;
  items: Entry[];
  alternates: Entry[];
  presented: Entry[];
  explorations: Entry[];
};
const guideFor = (f: string) =>
  guides.has(f)
    ? import.meta.env.BASE_URL === '/'
      ? guideHref(f)
      : `${import.meta.env.BASE_URL}guide/${f}/`
    : undefined;
const groupsOf = (list: Entry[]): Group[] => {
  const live = list.filter((e) => e.status !== 'archived');
  const features = [...new Set(live.map((e) => e.feature).filter(Boolean))];
  return [
    ...features.map((f) => {
      const all = live.filter((e) => e.feature === f);
      const own = all.filter((e) => e.status !== 'presented');
      const primary = own.find((e) => e.kind === 'sprint');
      const alternates = own.filter((e) => e.kind !== 'exploration' && e !== primary);
      return {
        id: `feature-${f}`,
        title: featureTitle(f),
        guide: guideFor(f),
        items: primary ? [primary] : alternates,
        alternates: primary ? alternates : [],
        presented: all.filter((e) => e.status === 'presented'),
        explorations: own.filter((e) => e.kind === 'exploration'),
      };
    }),
    {
      id: 'unassigned',
      title: 'Without a feature',
      items: [],
      alternates: [],
      presented: [],
      explorations: live.filter((e) => !e.feature),
    },
    {
      id: 'archived',
      title: 'Archived',
      items: list.filter((e) => e.status === 'archived'),
      alternates: [],
      presented: [],
      explorations: [],
    },
  ].filter((g) => g.items.length || g.alternates.length || g.presented.length || g.explorations.length);
};

// Tools are one plain list under the page title; archived ones follow under their own heading.
const toolGroupsOf = (list: Entry[]): Group[] =>
  [
    { id: 'tools', items: list.filter((e) => e.status !== 'archived') },
    { id: 'archived', title: 'Archived', items: list.filter((e) => e.status === 'archived') },
  ]
    .map((g) => ({ ...g, alternates: [], presented: [], explorations: [] }))
    .filter((g) => g.items.length);

// `ready` is a sprint handed to engineering, `in-progress` a tool being built,
// `presented` a take the client saw and did not pick, kept to refer back to.
const STATUS: Record<string, string> = { ready: 'Ready for dev', 'in-progress': 'In progress' };
const statusLabel = (status: string) => STATUS[status] ?? status;
// A presented row is dated by the day the client saw it.
const dateOf = (e: Entry) => (e.status === 'presented' && e.presented) || e.created;

/** The track the index shows, remembered per browser. Only the tracks the prototypes use are offered; a stale choice shows all. */
function useTrackFilter(entries: Entry[]) {
  const [track, setTrack] = useStoredState<Track | 'all'>('index-track', 'all');
  const tracks = TRACKS.filter((t) => entries.some((e) => e.track === t));
  const inTrack = (e: Entry) => track === 'all' || !tracks.includes(track) || e.track === track;
  return { filter: { tracks, value: track, onChange: setTrack }, inTrack };
}

const byQuery = (q: string) => (e: Entry) =>
  !q || `${e.title} ${e.summary} ${e.slug}`.toLowerCase().includes(q);

/** The search text and the track, and the entries they leave: the chosen track's, matching the text. */
function useIndexFilter(entries: Entry[]) {
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim().toLowerCase());
  const { filter, inTrack } = useTrackFilter(entries);
  const tracked = entries.filter(inTrack);
  return { query, setQuery, q, tracked, shown: tracked.filter(byQuery(q)), trackFilter: filter };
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
  const tab = useTab();
  if (loaded.status === 'ready')
    return (
      <IndexList
        tab={tab}
        entries={loaded.hub.entries}
        failed={loaded.hub.failed}
        view={loaded.hub.view}
        audience={controls ? { ...controls, clientFacing: loaded.hub.clientFacing } : null}
        head={head}
      />
    );
  return (
    <div className="index-frame">
      <Rail tab={tab} />
      <main className="index" aria-busy={loaded.status === 'loading'}>
        <IndexHead tab={tab}>{head}</IndexHead>
        {loaded.status === 'error' ? <LoadFailed loaded={loaded} /> : null}
      </main>
    </div>
  );
}

/** The view the hash names: `#/tools` is Tools, anything else Prototypes. The tab's title follows it. */
function useTab(): View {
  const { path } = useHashRoute();
  const tab: View = path === VIEWS.tools.href ? 'tools' : 'prototypes';
  useEffect(() => {
    document.title = VIEWS[tab].title;
  }, [tab]);
  return tab;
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

function IndexHead({ tab, children }: { tab: View; children?: ReactNode }) {
  return (
    <header className="index-head">
      <div className="index-head-row">
        <h1>{VIEWS[tab].title}</h1>
        {children}
      </div>
      <p className="index-voice">{VIEWS[tab].lede}</p>
    </header>
  );
}

/** What the sidebar's search and jumps need once the index has loaded. */
type RailSearch = {
  query: string;
  setQuery: (q: string) => void;
  /** Whether the search leaves anything in this view: one without dims, so a hit elsewhere shows. */
  hits: (tab: View) => boolean;
  /** The project's features, in the order their groups list, and whether the search leaves any of each. */
  features: { slug: string; hits: boolean }[];
  /** Whether the Tools view is offered: the project has a tool, or the page is on it. */
  tools: boolean;
  onJump: (feature: string) => void;
  onType: () => void;
};

/**
 * The sidebar, docked to the left edge: under a base, the way back to the
 * client's hub; then Search; then the two views, each feature nested under
 * Prototypes as a jump to its group. Before the index loads it holds its
 * place with Search off and Prototypes alone.
 */
function Rail({ tab, search }: { tab: View; search?: RailSearch }) {
  const input = useRef<HTMLInputElement>(null);
  const tabs: View[] = search?.tools || tab === 'tools' ? ['prototypes', 'tools'] : ['prototypes'];
  return (
    <aside className="index-rail" aria-label="Sidebar">
      {import.meta.env.BASE_URL === '/' ? null : (
        <a className="index-rail-link index-rail-back" href="/">
          <Icon name="arrow-left" size={16} />
          All projects
        </a>
      )}
      <Search search={search} input={input} />
      <nav className="index-rail-nav" aria-label="Views">
        {tabs.map((v) => (
          <div key={v} className="index-rail-item">
            <a
              className="index-rail-link"
              href={VIEWS[v].href}
              aria-current={v === tab ? 'page' : undefined}
              data-empty={(search?.query && !search.hits(v)) || undefined}
            >
              <Icon name={VIEWS[v].icon} size={16} />
              {VIEWS[v].title}
            </a>
            {v === 'prototypes' && search?.features.length ? (
              <ul className="index-rail-sub" aria-label="Jump to a feature">
                {search.features.map((f) => (
                  <li key={f.slug}>
                    <button
                      type="button"
                      className="index-rail-link"
                      disabled={!f.hits}
                      onClick={() => search.onJump(f.slug)}
                    >
                      {featureTitle(f.slug)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </nav>
    </aside>
  );
}

/** Search across both views: `/` reaches it from anywhere, Escape clears it and then leaves it. */
function Search({ search, input }: { search?: RailSearch; input: RefObject<HTMLInputElement | null> }) {
  const on = Boolean(search);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [on, input]);
  const query = search?.query ?? '';
  return (
    <search className="index-search">
      <Icon name="search-md" size={16} />
      <label className="sr-only" htmlFor="index-search">
        Search prototypes{search?.tools ? ' and tools' : ''}
      </label>
      <input
        ref={input}
        id="index-search"
        type="search"
        placeholder="Search"
        autoComplete="off"
        spellCheck={false}
        aria-keyshortcuts="/"
        disabled={!search}
        value={query}
        onChange={(e) => {
          search?.setQuery(e.target.value);
          search?.onType();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (query) {
            search?.setQuery('');
            e.stopPropagation();
          } else e.currentTarget.blur();
        }}
      />
      {query ? (
        <button
          type="button"
          className="index-search-clear"
          aria-label="Clear search"
          onClick={() => {
            search?.setQuery('');
            input.current?.focus();
          }}
        >
          <Icon name="x-close" size={16} />
        </button>
      ) : (
        <span className="index-search-key" aria-hidden="true">
          /
        </span>
      )}
    </search>
  );
}

/** Studio's audience controls, outside Client view: the client-facing slugs and the switch. */
type AudienceControls = {
  clientFacing: string[];
  onSwitch: (entry: Entry, audience: Audience) => void;
  /** Prototypes whose switch waits on a save. */
  saving: ReadonlySet<string>;
} | null;

const reveal = (id: string) => {
  const heading = document.getElementById(id);
  heading?.closest('section')?.scrollIntoView({ block: 'start' });
  heading?.focus({ preventScroll: true });
};

/**
 * A feature in the sidebar jumps to its group, from either view. The jump is
 * instant and moves focus to the group's heading, so keyboard and screen
 * reader users land where sighted ones do.
 */
function useJump(tab: View) {
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (tab !== 'prototypes' || !pending.current) return;
    reveal(pending.current);
    pending.current = null;
  }, [tab]);
  return (feature: string) => {
    const id = `group-feature-${feature}`;
    if (tab === 'prototypes') return reveal(id);
    pending.current = id;
    location.hash = VIEWS.prototypes.href;
  };
}

/** Switching views or typing is met many times a day: from then on the list lands at once, with no arrival. */
function useSwitched(tab: View): [boolean, () => void] {
  const [switched, setSwitched] = useState(false);
  const first = useRef(tab);
  useEffect(() => {
    if (tab === first.current) return;
    first.current = tab;
    setSwitched(true);
  }, [tab]);
  return [switched, useCallback(() => setSwitched(true), [])];
}

/** The project's features, in the order their groups list, and whether the search leaves any of each. */
const railFeatures = (tracked: Entry[], matches: (e: Entry) => boolean) => {
  const own = tracked.filter((e) => e.kind !== 'tool' && e.status !== 'archived' && e.feature);
  return [...new Set(own.map((e) => e.feature))].map((slug) => ({
    slug,
    hits: own.some((e) => e.feature === slug && matches(e)),
  }));
};

/** Up and Down move focus through the rows and the open folds' cards. */
function walkRows(main: HTMLElement | null, e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = Array.from(
    main?.querySelectorAll<HTMLAnchorElement>('.index-row, .index-fold:not([inert]) .index-card') ?? [],
  );
  if (!rows.length) return;
  const at = rows.indexOf(document.activeElement as HTMLAnchorElement);
  const next = e.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0);
  rows[next]?.focus();
  e.preventDefault();
}

/** A pointer click with no modifier: the page fades while the prototype loads. A keyboard open (detail 0) and a modified click, which opens elsewhere, do not. */
const plainClick = (e: MouseEvent) => e.detail !== 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

/** A titled group is named by its heading; the Tools list, which has none, by the view. */
const groupLabel = (g: Group, tab: View) =>
  g.title ? { 'aria-labelledby': `group-${g.id}` } : { 'aria-label': VIEWS[tab].title };

function IndexList({
  tab,
  entries,
  failed,
  view,
  audience,
  head,
}: {
  tab: View;
  entries: Entry[];
  failed: number;
  view: Hub['view'];
  audience: AudienceControls;
  head: ReactNode;
}) {
  const { query, setQuery, q, tracked, shown, trackFilter } = useIndexFilter(entries);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [opened, setOpened] = useStoredState<Record<string, boolean>>('index-explorations-open', {});
  const [instant, setInstant] = useState(false);
  const [switched, onType] = useSwitched(tab);
  const onJump = useJump(tab);
  const main = useRef<HTMLElement>(null);
  const pool = entries.filter((e) => inView(e, tab));
  const inTab = shown.filter((e) => inView(e, tab));
  const groups = tab === 'tools' ? toolGroupsOf(inTab) : groupsOf(inTab);
  const search: RailSearch = {
    query,
    setQuery,
    hits: (v) => shown.some((e) => inView(e, v)),
    features: railFeatures(tracked, byQuery(q)),
    tools: entries.some((e) => e.kind === 'tool'),
    onJump,
    onType,
  };
  // A back-forward cache restore brings the faded page back; undo the exit.
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(null);
    };
    addEventListener('pageshow', restore);
    return () => removeEventListener('pageshow', restore);
  }, []);

  // Arrows walk the rows; keyboard moves never animate.
  const onKeyDown = (e: KeyboardEvent) => walkRows(main.current, e);

  const onOpen = (e: MouseEvent<HTMLAnchorElement>, slug: string) => {
    if (!plainClick(e)) return;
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

  const rail = (label: string, id: string, items: Entry[], at: number) => (
    <div className="index-alternates">
      <h3 id={id} className="index-alternates-label index-rise" style={rise(at)}>
        {label}
      </h3>
      <ul className="index-list" aria-labelledby={id}>
        {rows(items, at + 1)}
      </ul>
    </div>
  );

  const slots = slotsOf(groups, (g) => Boolean(q || opened[g.id]));
  return (
    <div className={frameClass(leaving, switched)}>
      <Rail tab={tab} search={search} />
      <main className={indexClass(leaving, audience)} ref={main} onKeyDown={onKeyDown}>
        <IndexHead tab={tab}>{head}</IndexHead>
        <TrackFilter
          {...trackFilter}
          onChange={(t) => {
            trackFilter.onChange(t);
            onType();
          }}
        />
        <IndexNotes view={view} tab={tab} total={pool.length} failed={failed} />
        {groups.map((g, i) => {
          const { from, alt, pres, sub } = slots[i];
          return (
            <section key={g.id} {...groupLabel(g, tab)} className="index-group">
              <GroupHead group={g} at={from} />
              {g.items.length ? <ul className="index-list">{rows(g.items, from + 1)}</ul> : null}
              {g.alternates.length ? rail('Alternates', `group-${g.id}-alternates`, g.alternates, alt) : null}
              {g.presented.length ? rail('Presented', `group-${g.id}-presented`, g.presented, pres) : null}
              {g.explorations.length ? (
                <Explorations
                  group={g}
                  at={sub}
                  open={Boolean(q || opened[g.id])}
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
        {pool.length > 0 && inTab.length === 0 ? (
          <NoMatch query={query} q={q} shown={shown} tab={tab} />
        ) : null}
      </main>
    </div>
  );
}

/**
 * Where each group's parts fall in the arrival order: its heading, its
 * primary, then each caption and its rows, then the explorations' toggle and,
 * while open, their cards. The stagger runs on across groups.
 */
function slotsOf(groups: Group[], open: (g: Group) => boolean) {
  let slot = 0;
  return groups.map((g) => {
    const from = slot;
    const alt = from + 1 + g.items.length;
    const pres = g.alternates.length ? alt + 1 + g.alternates.length : alt;
    const sub = g.presented.length ? pres + 1 + g.presented.length : pres;
    slot = g.explorations.length ? sub + 1 + (open(g) ? g.explorations.length : 0) : sub;
    return { from, alt, pres, sub };
  });
}

/** A group's heading, which a feature jump focuses, and its walkthrough at the end of the line. The Tools list has none. */
function GroupHead({ group, at }: { group: Group; at: number }) {
  if (!group.title) return null;
  return (
    <div className="index-section index-rise" style={rise(at)}>
      <h2 id={`group-${group.id}`} tabIndex={-1}>
        {group.title}
      </h2>
      {group.guide ? (
        <a className="index-guide" href={group.guide}>
          Walkthrough
          <span className="sr-only"> for {group.title}</span>
          <Icon name="arrow-right" size={16} />
        </a>
      ) : null}
    </div>
  );
}

/**
 * Nothing in this view for the search or the track. A search that matches in
 * the other view says so and links there, so a hit is never only a sidebar
 * link that did not dim.
 */
function NoMatch({ query, q, shown, tab }: { query: string; q: string; shown: Entry[]; tab: View }) {
  const elsewhere = q ? shown.filter((e) => !inView(e, tab)).length : 0;
  const other: View = tab === 'tools' ? 'prototypes' : 'tools';
  return (
    <p className="index-none" role="status">
      {q ? `Nothing here matches “${query}”.` : 'Nothing in this track.'}
      {elsewhere ? (
        <a className="index-elsewhere" href={VIEWS[other].href}>
          {elsewhere === 1 ? '1 match' : `${elsewhere} matches`} in {VIEWS[other].title}
          <Icon name="arrow-right" size={16} />
        </a>
      ) : null}
    </p>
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
      <span>{placeLabel(entry)}</span>
      <span className="index-status" data-status={entry.status}>
        {statusLabel(entry.status)}
      </span>
      <time dateTime={dateOf(entry)} className="tabular">
        {fmtDate(dateOf(entry))}
      </time>
    </span>
  );
}

const frameClass = (leaving: string | null, switched: boolean) =>
  ['index-frame', leaving && 'is-leaving', switched && 'is-switched'].filter(Boolean).join(' ');

const indexClass = (leaving: string | null, audience: AudienceControls) =>
  ['index', leaving && 'is-leaving', audience && 'has-audience'].filter(Boolean).join(' ');

/** The empty view, or how many prototypes did not load. One that failed to load is never an empty index. */
function IndexNotes({
  view,
  tab,
  total,
  failed,
}: {
  view: Hub['view'];
  tab: View;
  total: number;
  failed: number;
}) {
  const empty = emptyState(view, total + failed);
  if (empty) return <EmptyIndex kind={empty} tab={tab} />;
  if (!failed) return null;
  return (
    <p className="index-none" role="alert">
      {plural(failed, 'prototype')} did not load. Reload the page to try again.
    </p>
  );
}

/** The empty view: Studio's says how to start one; a Client's, or Client view's, that nothing is shared yet. */
function EmptyIndex({ kind, tab }: { kind: 'studio' | 'client'; tab: View }) {
  return (
    <section className="index-empty index-rise" style={rise(0)}>
      {kind === 'studio' ? (
        <>
          <h2>No {tab === 'tools' ? 'tools' : 'prototypes'} yet</h2>
          <p>
            Write the problem and the one question in a README, then start one with{' '}
            <code>pnpm new &lt;slug&gt;{tab === 'tools' ? ' --tool' : ''}</code>.
          </p>
        </>
      ) : (
        <>
          <h2>Nothing shared yet</h2>
          <p>{VIEWS[tab].title} appear here once the studio shares them with you.</p>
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
