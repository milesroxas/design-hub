import { plural } from '@kit/format';
import { useHashRoute, useStoredState } from '@kit/hooks';
import { Icon } from '@kit/Icon';
import { isClientView, setClientView } from '@kit/prefs';
import { Button, Toaster, toast, useMenu } from '@kit/ui';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { guideHref } from '../core/feature';
import { TRACK_LABEL, TRACKS, type Track } from '../core/project';
import type { Audience } from '../core/review/model';
import { AUDIENCE_LABEL, audienceIn, emptyState, lensOf, withAudience } from './audience';
import { ClientViewNote } from './ClientViewNote';
import { type CommandItem, CommandMenu } from './Command';
import { type Hub, loadHub, saveAudience } from './hub';
import { CenterPeek, MilestoneHome } from './Milestone';
import {
  byOrder,
  fmtShort,
  type Milestone,
  milestonesOf,
  type Order,
  startsFolded,
  statusLabel,
  waits,
  withRecent,
} from './milestones';
import { type Entry, guides } from './registry';
import { signedOut } from './review/client';
import { Sidebar } from './Sidebar';
import './shell.css';
import './index.css';

// The index is built from the server's answer (shell/hub.ts): Studio's view
// lists every prototype, a Client's only the client-facing ones.
//
// It lists milestones (shell/milestones.ts), not prototypes. A milestone row
// opens the milestone's home over the list (Milestone.tsx); the rows under it
// are quick links to what is live, and each opens what it names: its Main,
// its Guide, and its explorations still in motion. Everything else is one
// level down, in the home. Search is the command menu (Command.tsx). Tools
// make assets for several milestones, so they list in a view of their own.
const VIEWS = {
  milestones: { href: '#/', title: 'Milestones', icon: 'target-04' },
  tools: { href: '#/tools', title: 'Tools', icon: 'sliders-04' },
} as const;
type View = keyof typeof VIEWS;
const HOME = '#/m/';
const homeHash = (id: string) => `${HOME}${id}`;
const hrefOf = (e: Entry) => `${import.meta.env.BASE_URL}${e.slug}/`;
const guideFor = (f: string) =>
  guides.has(f)
    ? import.meta.env.BASE_URL === '/'
      ? guideHref(f)
      : `${import.meta.env.BASE_URL}guide/${f}/`
    : undefined;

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
  return (
    <>
      <IndexPage
        loaded={loaded}
        controls={lens?.controls ? { onSwitch, saving } : null}
        onClientView={toggleOf(lens, setView)}
      />
      {notes(loaded, lens, clientView) ? <ClientViewNote onLeave={() => setView(false)} /> : null}
      <Toaster />
    </>
  );
}

type Lens = ReturnType<typeof lensOf> | null;
/** Studio's way into Client view, the way back out of it, or neither. */
function toggleOf(lens: Lens, setView: (on: boolean) => void): (() => void) | null {
  if (lens?.controls) return () => setView(true);
  return lens?.clientView ? () => setView(false) : null;
}
/** Leave stays in reach when the index did not load, so Client view is never a dead end. */
const notes = (loaded: Loaded, lens: Lens, clientView: boolean) =>
  lens ? lens.clientView : loaded.status === 'error' && clientView;

type Controls = Omit<NonNullable<AudienceControls>, 'clientFacing'> | null;

function IndexPage({
  loaded,
  controls,
  onClientView,
}: {
  loaded: Loaded;
  controls: Controls;
  onClientView: (() => void) | null;
}) {
  const route = useRoute();
  if (loaded.status === 'ready')
    return (
      <IndexList
        route={route}
        hub={loaded.hub}
        audience={controls ? { ...controls, clientFacing: loaded.hub.clientFacing } : null}
        onClientView={onClientView}
      />
    );
  return (
    <div className="index-frame ix-frame">
      <Sidebar
        back={BACK}
        label="Search"
        views={[
          {
            key: 'milestones',
            label: 'Milestones',
            ...VIEWS.milestones,
            current: route.tab === 'milestones',
          },
        ]}
      />
      <main className="ix-main" aria-busy={loaded.status === 'loading'}>
        <header className="ix-toolbar">
          <div className="ix-toolbar-row">
            <h1>{VIEWS[route.tab].title}</h1>
          </div>
        </header>
        {loaded.status === 'error' ? <LoadFailed loaded={loaded} /> : null}
      </main>
    </div>
  );
}

/**
 * Under a base, the way back to the client's hub: the host's root for a build, where the base is one project
 * slug, and one level up in dev, where the base is below /_clients/<client>/. In dev at the root there is no
 * hub above, so the way to the dev studio.
 */
const HUB = import.meta.env.DEV ? import.meta.env.BASE_URL.replace(/[^/]+\/$/, '') : '/';
const BACK =
  import.meta.env.BASE_URL !== '/'
    ? { href: HUB, label: 'All projects' }
    : import.meta.env.DEV
      ? { href: '/_studio/', label: 'Studio hub' }
      : undefined;

/** What the hash names: `#/tools` is Tools, `#/m/<milestone>` that milestone's home over Milestones, anything else Milestones. The tab's title follows it. */
function useRoute(): { tab: View; home: string | null } {
  const { path } = useHashRoute();
  const tab: View = path === VIEWS.tools.href ? 'tools' : 'milestones';
  const home = path.startsWith(HOME) ? path.slice(HOME.length) : null;
  useEffect(() => {
    document.title = VIEWS[tab].title;
  }, [tab]);
  return { tab, home };
}

/** The index did not load: signed out says how to sign in again, as the client's hub does; anything else says why. */
function LoadFailed({ loaded }: { loaded: Extract<Loaded, { status: 'error' }> }) {
  if (!loaded.signedOut)
    return (
      <p className="ix-empty" role="alert">
        The prototypes did not load: {loaded.message}
      </p>
    );
  return (
    <section className="ix-empty" role="alert">
      <h2>You are signed out</h2>
      <p>Reload the page to see how to sign in again.</p>
      <Button kind="secondary" size="sm" label="Reload" onClick={() => location.reload()} />
    </section>
  );
}

/** Studio's audience controls, outside Client view: the client-facing slugs and the switch. */
type AudienceControls = {
  clientFacing: string[];
  onSwitch: (entry: Entry, audience: Audience) => void;
  /** Prototypes whose switch waits on a save. */
  saving: ReadonlySet<string>;
} | null;

type Filters = { track: string[]; status: string[] };
const NO_FILTERS: Filters = { track: [], status: [] };
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const passes = (filters: Filters) => (m: Milestone) =>
  (!filters.track.length || filters.track.includes(m.track)) &&
  (!filters.status.length || filters.status.includes(m.status));

/** Each milestone's fold, remembered per browser; a milestone nobody has folded follows `startsFolded`. */
function useFolds(all: Milestone[]) {
  const [folds, setFolds] = useStoredState<Record<string, boolean>>('index-folds', {});
  const isFolded = (m: Milestone) => folds[m.id] ?? startsFolded(m);
  return {
    isFolded,
    allFolded: all.length > 0 && all.every(isFolded),
    fold: (id: string, to: boolean) => setFolds({ ...folds, [id]: to }),
    foldAll: (to: boolean) => setFolds(Object.fromEntries(all.map((m) => [m.id, to]))),
  };
}

const isSearchKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
const modified = (e: KeyboardEvent) => e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
const STEP: Record<string, number> = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 };
const OWNS_KEYS =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"]';
const typing = (e: KeyboardEvent) =>
  Boolean((e.target as HTMLElement).closest?.(OWNS_KEYS)) || Boolean(document.querySelector('.menu'));

/**
 * The list's keys, from anywhere on the page: Command or Control with K, or
 * `/`, opens search; J and K, or the arrows, walk every row; Left and Right
 * fold and unfold the milestone in focus. Enter and Space are a row's own.
 */
function useListKeys(
  list: RefObject<HTMLElement | null>,
  off: boolean,
  onSearch: () => void,
  onFold: (id: string, to: boolean) => void,
) {
  useEffect(() => {
    const walk = (by: number) => {
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('.ix-row') ?? [])];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      rows[Math.max(0, Math.min(rows.length - 1, at + by))]?.focus();
    };
    const foldFocused = (to: boolean) => {
      const id = (document.activeElement as HTMLElement | null)?.id ?? '';
      if (id.startsWith('ms-')) onFold(id.slice(3), to);
      return id.startsWith('ms-');
    };
    const plain = (e: KeyboardEvent) => {
      if (e.key === '/') onSearch();
      else if (STEP[e.key]) walk(STEP[e.key]);
      else if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;
      else return foldFocused(e.key === 'ArrowLeft');
      return true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (off) return;
      if (isSearchKey(e)) onSearch();
      else if (modified(e) || typing(e) || !plain(e)) return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
}

/** A milestone's home is the hash, so it has a link and Back closes it. It keeps its last milestone while it fades out. */
function useHome(route: { home: string | null }, all: Milestone<Entry>[]) {
  const [held, setHeld] = useState<string | null>(null);
  const [instant, setInstant] = useState(true);
  const [full, setFull] = useState(false);
  const open = all.some((m) => m.id === route.home);
  useEffect(() => {
    if (route.home) setHeld(route.home);
  }, [route.home]);
  const id = open ? route.home : held;
  // The row behind the home follows it, and takes focus back once the home has closed and the page is no longer inert.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (open) {
      last.current = route.home;
      document.getElementById(`ms-${route.home}`)?.scrollIntoView({ block: 'nearest' });
    } else if (last.current) {
      document.getElementById(`ms-${last.current}`)?.focus();
      last.current = null;
    }
  }, [open, route.home]);
  return {
    open,
    instant,
    full,
    current: all.find((m) => m.id === id),
    show: (to: string, byKeyboard: boolean) => {
      setInstant(byKeyboard);
      location.hash = homeHash(to);
    },
    toggleFull: () => setFull((f) => !f),
    close: () => {
      setFull(false);
      location.hash = VIEWS.milestones.href;
    },
  };
}

/** What was opened last from this index, remembered per browser, as the entries still listed. */
function useRecent(entries: Entry[]) {
  const [recent, setRecent] = useStoredState<string[]>('index-recent', []);
  return {
    recent: recent.map((s) => entries.find((e) => e.slug === s)).filter((e): e is Entry => Boolean(e)),
    onOpen: (e: Entry) => setRecent(withRecent(recent, e.slug)),
  };
}

/** A sidebar jump lands on a milestone's row, from either view and through any filter. */
function useJump(tab: View, clear: () => void) {
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (!pending.current || tab !== 'milestones') return;
    const row = document.getElementById(pending.current);
    pending.current = null;
    row?.scrollIntoView({ block: 'start' });
    row?.focus({ preventScroll: true });
  });
  return (id: string) => {
    pending.current = `ms-${id}`;
    clear();
    if (location.hash !== VIEWS.milestones.href) location.hash = VIEWS.milestones.href;
  };
}

function IndexList({
  route,
  hub,
  audience,
  onClientView,
}: {
  route: Route;
  hub: Hub;
  audience: AudienceControls;
  onClientView: (() => void) | null;
}) {
  const { entries } = hub;
  const { tab } = route;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [order, setOrder] = useStoredState<Order>('index-order', 'updated');
  const [cmd, setCmd] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const { milestones: all, loose } = milestonesOf(entries);
  const milestones = all.filter(passes(filters)).sort(byOrder(order));
  const tools = entries.filter((e) => e.kind === 'tool');
  const folds = useFolds(all);
  const home = useHome(route, all);
  const { recent, onOpen } = useRecent(entries);
  const clear = () => setFilters(NO_FILTERS);
  const jump = useJump(tab, clear);
  useListKeys(list, cmd || home.open, () => setCmd(true), folds.fold);

  const switchFor = (e: Entry) => <AudienceSwitch entry={e} controls={audience} />;
  const items = commandItems({
    all,
    entries,
    recent,
    clientView: onClientView ? { on: !audience, toggle: onClientView } : null,
    onOpen,
    onMilestone: (id) => {
      clear();
      home.show(id, true);
    },
  });
  const shared = { hub, route, onOpen };

  return (
    <>
      <div className="index-frame ix-frame">
        <div className="ix-behind" inert={home.open || cmd || undefined}>
          <IndexRail
            {...shared}
            all={all}
            tools={tools}
            recent={recent}
            onSearch={() => setCmd(true)}
            onJump={jump}
          />
          <main className="ix-main">
            <Toolbar
              tab={tab}
              milestones={all}
              filters={filters}
              order={order}
              allFolded={folds.allFolded}
              studio={hub.view === 'studio'}
              onFilters={setFilters}
              onOrder={setOrder}
              onFoldAll={folds.foldAll}
              onClientView={audience ? onClientView : null}
            />
            <div className="ix-list" ref={list}>
              <IndexBody
                {...shared}
                milestones={milestones}
                loose={loose}
                tools={tools}
                filtered={filters.track.length + filters.status.length > 0}
                folds={folds}
                home={home}
                audience={audience ? switchFor : null}
                onClear={clear}
              />
            </div>
          </main>
        </div>
      </div>
      <HomeLayer {...shared} home={home} order={milestones.map((m) => m.id)} audience={switchFor} />
      {cmd ? <CommandMenu items={items} onClose={() => setCmd(false)} /> : null}
    </>
  );
}

type Route = { tab: View; home: string | null };
type Shared = { hub: Hub; route: Route; onOpen: (e: Entry) => void };

/** The sidebar: Search opens the command menu, each milestone is a jump, and what was opened last follows. */
function IndexRail({
  hub,
  route,
  onOpen,
  all,
  tools,
  recent,
  onSearch,
  onJump,
}: Shared & {
  all: Milestone[];
  tools: Entry[];
  recent: Entry[];
  onSearch: () => void;
  onJump: (id: string) => void;
}) {
  const views: View[] = tools.length || route.tab === 'tools' ? ['milestones', 'tools'] : ['milestones'];
  const jumps = all.map((m) => ({ key: m.id, label: m.title, hits: true }));
  return (
    <Sidebar
      back={BACK}
      label="Search"
      onSearch={onSearch}
      views={views.map((v) => ({
        key: v,
        label: VIEWS[v].title,
        href: VIEWS[v].href,
        icon: VIEWS[v].icon,
        current: v === route.tab,
        jumps: v === 'milestones' ? jumps : undefined,
      }))}
      jumpsLabel="Jump to a milestone"
      onJump={onJump}
      recent={recent.map((e) => ({ key: e.slug, label: e.title, href: hrefOf(e), onOpen: () => onOpen(e) }))}
      who={hub.me}
    />
  );
}

/** Under the toolbar: Tools, or the milestones and then the prototypes that belong to none. */
function IndexBody({
  hub,
  route,
  onOpen,
  milestones,
  loose,
  tools,
  filtered,
  folds,
  home,
  audience,
  onClear,
}: Shared & {
  milestones: Milestone<Entry>[];
  loose: Entry[];
  tools: Entry[];
  filtered: boolean;
  folds: ReturnType<typeof useFolds>;
  home: ReturnType<typeof useHome>;
  audience: ListProps['audience'];
  onClear: () => void;
}) {
  const studio = hub.view === 'studio';
  const onTools = route.tab === 'tools';
  const lists = { studio, onOpen, audience };
  const notes = (
    <IndexNotes
      view={hub.view}
      tab={route.tab}
      total={(onTools ? tools : hub.entries).length}
      failed={hub.failed}
    />
  );
  if (onTools)
    return (
      <>
        {notes}
        <Tools list={tools} {...lists} />
      </>
    );
  if (filtered && !milestones.length) return <NoMatch onClear={onClear} />;
  return (
    <>
      {notes}
      {milestones.map((m) => (
        <MilestoneGroup
          key={m.id}
          m={m}
          studio={studio}
          folded={folds.isFolded(m)}
          current={home.open && route.home === m.id}
          onFold={() => folds.fold(m.id, !folds.isFolded(m))}
          onPeek={(byKeyboard) => home.show(m.id, byKeyboard)}
          onOpen={onOpen}
        />
      ))}
      {loose.length && !filtered ? <Loose list={loose} {...lists} /> : null}
    </>
  );
}

/** The open milestone's home, over the index. */
function HomeLayer({
  hub,
  onOpen,
  home,
  order,
  audience,
}: Shared & {
  home: ReturnType<typeof useHome>;
  order: string[];
  audience: (e: Entry) => ReactNode;
}) {
  const m = home.current;
  return (
    <CenterPeek
      open={home.open}
      instant={home.instant}
      order={order}
      id={m?.id}
      full={home.full}
      onFull={home.toggleFull}
      onStep={(id) => home.show(id, true)}
      onPrimary={() => m?.main && openEntry(m.main, onOpen)}
      onClose={home.close}
    >
      {m ? (
        <MilestoneHome
          m={m}
          studio={hub.view === 'studio'}
          guide={guideFor(m.id)}
          hrefOf={hrefOf}
          onOpen={onOpen}
          audience={audience}
        />
      ) : null}
    </CenterPeek>
  );
}

/** Opening by key, where no link was clicked: the prototype is remembered as recent, then the page goes there. */
function openEntry(e: Entry, onOpen: (e: Entry) => void) {
  onOpen(e);
  location.assign(hrefOf(e));
}

/** Everything the command menu finds: what was opened last, every milestone, prototype and tool, and Client view. */
function commandItems({
  all,
  entries,
  recent,
  clientView,
  onOpen,
  onMilestone,
}: {
  all: Milestone<Entry>[];
  entries: Entry[];
  recent: Entry[];
  clientView: { on: boolean; toggle: () => void } | null;
  onOpen: (e: Entry) => void;
  onMilestone: (id: string) => void;
}): CommandItem[] {
  const title = (id: string) => all.find((m) => m.id === id)?.title;
  const entry = (group: CommandItem['group']) => (e: Entry) => ({
    id: `${group}-${e.slug}`,
    group,
    label: e.title,
    text: `${e.summary} ${e.slug}`,
    hint: title(e.feature),
    icon: e.kind === 'tool' ? ('sliders-04' as const) : ('grid-01' as const),
    run: () => openEntry(e, onOpen),
  });
  return [
    ...recent.map(entry('Recent')),
    ...all.map((m) => ({
      id: `milestone-${m.id}`,
      group: 'Milestones' as const,
      label: m.title,
      text: m.summary,
      icon: 'target-04' as const,
      run: () => onMilestone(m.id),
    })),
    ...entries.filter((e) => e.kind !== 'tool').map(entry('Prototypes')),
    ...entries.filter((e) => e.kind === 'tool').map(entry('Tools')),
    ...(clientView
      ? [
          {
            id: 'client-view',
            group: 'Actions' as const,
            label: clientView.on ? 'Leave client view' : 'Client view',
            icon: 'briefcase-01' as const,
            run: clientView.toggle,
          },
        ]
      : []),
  ];
}

type Facet = { key: keyof Filters; label: string; values: [string, string][] };

/** What the list can be narrowed by: the tracks and statuses its milestones have, each offered only when there are two or more. */
function facetsOf(milestones: Milestone[], studio: boolean): Facet[] {
  const tracks = TRACKS.filter((t) => milestones.some((m) => m.track === t));
  const statuses = [...new Set(milestones.map((m) => m.status))];
  const facets: Facet[] = [
    { key: 'track', label: 'Track', values: tracks.map((t) => [t, TRACK_LABEL[t as Track]]) },
    { key: 'status', label: 'Status', values: statuses.map((s) => [s, statusLabel(s, studio)]) },
  ];
  return facets.filter((f) => f.values.length > 1);
}

function useFilterMenu(facets: Facet[], filters: Filters, onFilters: (f: Filters) => void) {
  return useMenu({
    label: 'Filter',
    align: 'end',
    width: 220,
    items: facets.flatMap((f) => [
      { heading: f.label },
      ...f.values.map(([value, label]) => ({
        label,
        checked: filters[f.key].includes(value),
        onClick: () => onFilters({ ...filters, [f.key]: toggle(filters[f.key], value) }),
      })),
    ]),
  });
}

function useDisplayMenu(
  order: Order,
  onOrder: (o: Order) => void,
  allFolded: boolean,
  onFoldAll: (to: boolean) => void,
) {
  return useMenu({
    label: 'Display',
    align: 'end',
    width: 220,
    items: [
      { heading: 'Order' },
      { label: 'Last updated', checked: order === 'updated', onClick: () => onOrder('updated') },
      { label: 'Name', checked: order === 'name', onClick: () => onOrder('name') },
      '-',
      { label: allFolded ? 'Unfold all' : 'Fold all', onClick: () => onFoldAll(!allFolded) },
    ],
  });
}

function Toolbar({
  tab,
  milestones,
  filters,
  order,
  allFolded,
  studio,
  onFilters,
  onOrder,
  onFoldAll,
  onClientView,
}: {
  tab: View;
  milestones: Milestone[];
  filters: Filters;
  order: Order;
  allFolded: boolean;
  studio: boolean;
  onFilters: (f: Filters) => void;
  onOrder: (o: Order) => void;
  onFoldAll: (to: boolean) => void;
  /** Studio's way into Client view: the index, and every comment, as a client gets them. */
  onClientView: (() => void) | null;
}) {
  const facets = facetsOf(milestones, studio);
  const filter = useFilterMenu(facets, filters, onFilters);
  const display = useDisplayMenu(order, onOrder, allFolded, onFoldAll);
  const listing = tab === 'milestones' && milestones.length > 0;
  return (
    <header className="ix-toolbar">
      <div className="ix-toolbar-row">
        <h1>{VIEWS[tab].title}</h1>
        <div className="ix-toolbar-actions">
          {listing ? <ListActions filter={facets.length ? filter : null} display={display} /> : null}
          <ClientViewAction sep={listing} onClientView={onClientView} />
        </div>
      </div>
      {listing ? <Chips facets={facets} filters={filters} onFilters={onFilters} /> : null}
      {filter.menu}
      {display.menu}
    </header>
  );
}

/** Studio's way into Client view, set off from the list's own actions. */
function ClientViewAction({ sep, onClientView }: { sep: boolean; onClientView: (() => void) | null }) {
  if (!onClientView) return null;
  return (
    <>
      {sep ? <span className="ix-toolbar-sep" aria-hidden="true" /> : null}
      <Button
        kind="tertiary"
        size="sm"
        icon="briefcase-01"
        iconSize={16}
        label="Client view"
        aria-label="Client view"
        title="See the prototypes as a client does"
        onClick={onClientView}
      />
    </>
  );
}

type MenuHandle = ReturnType<typeof useMenu>;
/** Filter, when there is something to narrow by, and Display. */
function ListActions({ filter, display }: { filter: MenuHandle | null; display: MenuHandle }) {
  return (
    <>
      {filter ? (
        <Button
          kind="tertiary"
          size="sm"
          icon="filter-lines"
          iconSize={16}
          label="Filter"
          aria-label="Filter"
          {...filter.triggerProps}
        />
      ) : null}
      <Button
        kind="tertiary"
        size="sm"
        icon="sliders-02"
        iconSize={16}
        label="Display"
        aria-label="Display"
        {...display.triggerProps}
      />
    </>
  );
}

/** Each filter in use, as a chip that removes it. */
function Chips({
  facets,
  filters,
  onFilters,
}: {
  facets: Facet[];
  filters: Filters;
  onFilters: (f: Filters) => void;
}) {
  const active = facets.filter((f) => filters[f.key].length);
  if (!active.length) return null;
  const labelOf = (f: Facet, v: string) => f.values.find(([value]) => value === v)?.[1] ?? v;
  return (
    <div className="ix-chips">
      {active.map((f) => (
        <span key={f.key} className="ix-chip">
          <span className="ix-chip-facet">{f.label}</span>
          {filters[f.key].map((v) => labelOf(f, v)).join(', ')}
          <button
            type="button"
            className="ix-chip-x"
            aria-label={`Remove the ${f.label.toLowerCase()} filter`}
            onClick={() => onFilters({ ...filters, [f.key]: [] })}
          >
            <Icon name="x-close" size={14} />
          </button>
        </span>
      ))}
      <button type="button" className="ix-chips-clear" onClick={() => onFilters(NO_FILTERS)}>
        Clear
      </button>
    </div>
  );
}

/** A milestone is the one row with a home: it opens it. The rows under it are quick links, and each opens what it names. */
function MilestoneGroup({
  m,
  studio,
  folded,
  current,
  onFold,
  onPeek,
  onOpen,
}: {
  m: Milestone<Entry>;
  studio: boolean;
  folded: boolean;
  current: boolean;
  onFold: () => void;
  onPeek: (byKeyboard: boolean) => void;
  onOpen: (e: Entry) => void;
}) {
  const guide = guideFor(m.id);
  return (
    <ul className="ix-rows" aria-label={m.title}>
      <li className="ix-item ix-ms" data-current={current || undefined}>
        <button
          type="button"
          className="ix-fold"
          aria-expanded={!folded}
          aria-label={`${m.title} quick links`}
          title={folded ? 'Show quick links' : 'Hide quick links'}
          onClick={onFold}
        >
          <Icon name="chevron-down" size={16} />
        </button>
        <a
          id={`ms-${m.id}`}
          className="ix-row"
          href={homeHash(m.id)}
          aria-haspopup="dialog"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onPeek(e.detail === 0);
          }}
        >
          <span className="ix-title">{m.title}</span>
          <span className="ix-status" data-status={m.status}>
            {statusLabel(m.status, studio)}
          </span>
          <time className="ix-date tabular" dateTime={m.updated}>
            {fmtShort(m.updated)}
          </time>
          <span className="ix-cue" aria-hidden="true">
            Open
            <Icon name="arrow-right" size={14} />
          </span>
        </a>
      </li>
      {folded ? null : (
        <>
          {m.main ? (
            <LinkRow
              title={m.main.title}
              note="Main"
              href={hrefOf(m.main)}
              onOpen={() => m.main && onOpen(m.main)}
            />
          ) : null}
          {guide ? <LinkRow title="Guide" href={guide} /> : null}
          {m.live.length ? (
            <li className="ix-item ix-kind" data-child>
              Explorations
            </li>
          ) : null}
          {m.live.map((e) => (
            <LinkRow
              key={e.slug}
              nested
              title={e.title}
              status={waits(e.status) ? e.status : undefined}
              studio={studio}
              href={hrefOf(e)}
              onOpen={() => onOpen(e)}
            />
          ))}
        </>
      )}
    </ul>
  );
}

/** A quick link: its title, and at the end either a status that waits on someone or a quiet note. */
function LinkRow({
  nested,
  title,
  note,
  status,
  studio = true,
  date,
  href,
  onOpen,
  audience,
}: {
  nested?: boolean;
  title: string;
  note?: string;
  status?: string;
  studio?: boolean;
  date?: string;
  href: string;
  onOpen?: () => void;
  /** Studio's switch, for a row with no milestone home to hold it. */
  audience?: ReactNode;
}) {
  return (
    <li className="ix-item" data-child data-nested={nested || undefined}>
      <a className="ix-row ix-link" href={href} onClick={onOpen}>
        <span className="ix-lead">
          <span className="ix-title">{title}</span>
        </span>
        {status ? (
          <span className="ix-status" data-status={status}>
            {statusLabel(status, studio)}
          </span>
        ) : note ? (
          <span className="ix-note">{note}</span>
        ) : null}
        {date ? (
          <time className="ix-date tabular" dateTime={date}>
            {fmtShort(date)}
          </time>
        ) : null}
      </a>
      {audience}
    </li>
  );
}

type ListProps = {
  list: Entry[];
  studio: boolean;
  onOpen: (e: Entry) => void;
  /** Studio's switch for one prototype; null outside Studio's view. */
  audience: ((e: Entry) => ReactNode) | null;
};

/** Prototypes that belong to no milestone, as links under their own heading. */
function Loose({ list, studio, onOpen, audience }: ListProps) {
  return (
    <ul className="ix-rows" aria-labelledby="ix-loose" data-audience={audience ? true : undefined}>
      <li className="ix-item ix-ms">
        <h2 id="ix-loose" className="ix-loose-head">
          No milestone
        </h2>
      </li>
      {list.map((e) => (
        <LinkRow
          key={e.slug}
          title={e.title}
          status={waits(e.status) ? e.status : undefined}
          studio={studio}
          href={hrefOf(e)}
          onOpen={() => onOpen(e)}
          audience={audience?.(e)}
        />
      ))}
    </ul>
  );
}

/** Tools are one plain list of links, each with where it stands and when it was made; archived ones follow under their own heading. */
function Tools({ list, studio, onOpen, audience }: ListProps) {
  const rows = (tools: Entry[]) =>
    tools.map((e) => (
      <LinkRow
        key={e.slug}
        title={e.title}
        note={statusLabel(e.status, studio)}
        date={e.created}
        href={hrefOf(e)}
        onOpen={() => onOpen(e)}
        audience={audience?.(e)}
      />
    ));
  const archived = list.filter((e) => e.status === 'archived');
  const live = list.filter((e) => e.status !== 'archived');
  return (
    <>
      {live.length ? (
        <ul className="ix-rows ix-tools" aria-label="Tools" data-audience={audience ? true : undefined}>
          {rows(live)}
        </ul>
      ) : null}
      {archived.length ? (
        <ul
          className="ix-rows ix-tools"
          aria-labelledby="ix-tools-archived"
          data-audience={audience ? true : undefined}
        >
          <li className="ix-item ix-ms">
            <h2 id="ix-tools-archived" className="ix-loose-head">
              Archived
            </h2>
          </li>
          {rows(archived)}
        </ul>
      ) : null}
    </>
  );
}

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
    <p className="ix-empty" role="alert">
      {plural(failed, 'prototype')} did not load. Reload the page to try again.
    </p>
  );
}

/** The empty view: Studio's says how to start one; a Client's, or Client view's, that nothing is shared yet. */
function EmptyIndex({ kind, tab }: { kind: 'studio' | 'client'; tab: View }) {
  const tools = tab === 'tools';
  return (
    <section className="ix-empty">
      {kind === 'studio' ? (
        <>
          <h2>No {tools ? 'tools' : 'milestones'} yet</h2>
          <p>
            Write the problem and the one question in a README, then start one with{' '}
            <code>pnpm new &lt;slug&gt;{tools ? ' --tool' : ' --feature <milestone>'}</code>.
          </p>
        </>
      ) : (
        <>
          <h2>Nothing shared yet</h2>
          <p>{tools ? 'Tools' : 'Prototypes'} appear here once the studio shares them with you.</p>
        </>
      )}
    </section>
  );
}

function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <section className="ix-empty" role="status">
      <h2>Nothing matches these filters</h2>
      <Button kind="secondary" size="sm" label="Clear filters" onClick={onClear} />
    </section>
  );
}

/**
 * Studio's switch for one prototype, at the end of its row in the milestone's
 * home and never inside the link: the audience in words (Internal in the
 * internal comments' amber), and a switch that marks it client-facing. It
 * waits while its save is out. Nothing outside Studio's view.
 */
function AudienceSwitch({ entry, controls }: { entry: Entry; controls: AudienceControls }): ReactNode {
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
