// The sidebar every hub page docks to its left edge: the prototype index
// (Index.tsx), a walkthrough (Guide.tsx), the studio hub and a client's hub (studio/). At its top, on the
// hubs, the studio's brand (its logo and name); then the way
// back (on a client's hub, for Studio, back to the studio); then Search; then the page's views, each with its jumps nested under
// it; at its foot, who is signed in and Settings: on a hub, a link to its Settings page; elsewhere, the theme menu. The page says what is searched, what each view holds and where a jump
// lands; the sidebar only draws them. Its look is sidebar.css.
import { Icon, type IconName } from '@kit/Icon';
import { setAppearance, useAppearance } from '@kit/prefs';
import { Button, OverlayHost, useMenu } from '@kit/ui';
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { Brand } from '../core/review/brand';
import { ByHand } from './AgentPrompt';
import { setAskWith, useAsk, useAskWith } from './ask';
import { isBehind, useLatestRelease } from './release.ts';
import './sidebar.css';

/** A jump under a view: to a group on that view's page. Without hits while searching, it dims. */
export type SidebarJump = { key: string; label: string; hits: boolean };

export type SidebarView = {
  key: string;
  label: string;
  href: string;
  icon: IconName;
  current: boolean;
  /** Searching leaves nothing in this view: it dims rather than hides, so the sidebar never shifts. */
  empty?: boolean;
  jumps?: SidebarJump[];
};

/** What Search needs once the page has loaded; before that Search holds its place, off. */
export type SidebarSearch = {
  query: string;
  setQuery: (q: string) => void;
  /** Called on every keystroke, after `setQuery`. */
  onType?: () => void;
};

export function Sidebar({
  back,
  label,
  search,
  views,
  jumpsLabel,
  onJump,
  who,
  onSearch,
  noSearch,
  build,
  brand,
  settings,
}: {
  /** The studio's logo and name, at the top: null holds their place while the page loads; absent, a page without them. */
  brand?: Brand | null;
  /** The hub's Settings page: the gear at the foot goes there, and says so while it is open. Absent, the gear opens the theme menu. */
  settings?: { href: string; current: boolean };
  back?: { href: string; label: string };
  /** What Search searches, for a screen reader: "Search clients and projects". */
  label: string;
  search?: SidebarSearch;
  views: SidebarView[];
  jumpsLabel?: string;
  onJump?: (key: string) => void;
  /** Who is signed in, at the sidebar's foot, once known. */
  who?: { name: string; team: string } | null;
  /** Search as a button that opens the page's own search (the index's command menu), in place of the field. */
  onSearch?: () => void;
  /** A page with nothing to search (a walkthrough) leaves Search out. */
  noSearch?: boolean;
  /** Which Design Hub built the page and when, under who is signed in. For Studio only, on the studio's page and a client's hub. */
  build?: Build;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <aside className="index-rail" aria-label="Sidebar">
      {brand === undefined ? null : <BrandMark brand={brand} home={views[0]?.href ?? '#/'} />}
      {back ? (
        <a className="index-rail-link index-rail-back" href={back.href}>
          <Icon name="arrow-left" size={16} />
          {back.label}
        </a>
      ) : null}
      {noSearch ? null : onSearch ? (
        <button
          type="button"
          className="index-search-open"
          aria-label="Search"
          aria-keyshortcuts="Meta+K /"
          onClick={onSearch}
        >
          <Icon name="search-md" size={16} />
          <span>Search</span>
          <span className="index-search-key" aria-hidden="true">
            {MOD}K
          </span>
        </button>
      ) : (
        <Search search={search} label={label} input={input} />
      )}
      <nav className="index-rail-nav" aria-label="Views">
        {views.map((v) => (
          <div key={v.key} className="index-rail-item">
            <a
              className="index-rail-link"
              href={v.href}
              aria-current={v.current ? 'page' : undefined}
              data-empty={v.empty || undefined}
            >
              <Icon name={v.icon} size={16} />
              <span>{v.label}</span>
            </a>
            {v.jumps?.length ? (
              <ul className="index-rail-sub" aria-label={jumpsLabel}>
                {v.jumps.map((j) => (
                  <li key={j.key}>
                    <button
                      type="button"
                      className="index-rail-link"
                      disabled={!j.hits}
                      onClick={() => onJump?.(j.key)}
                    >
                      <span className="index-rail-label">{j.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </nav>
      <RailFoot who={who} build={build} settings={settings} />
      {/* The question a first ask puts (ask.ts). */}
      <OverlayHost />
    </aside>
  );
}

/**
 * Which Design Hub a page was built with (vite/build-info.ts), and when;
 * builtAt is null on a dev server. `upgrade`: the reader can move the studio
 * to a newer release (its owner), so the foot checks npm and, when the studio
 * is behind, offers the prompt that does it.
 */
type Build = { version: string; builtAt: string | null; upgrade?: boolean };

const BUILT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The sidebar's foot: who is signed in, with Settings beside it, then for Studio which Design Hub built the page and when. */
function RailFoot({
  who,
  build,
  settings,
}: {
  who?: { name: string; team: string } | null;
  build?: Build;
  settings?: { href: string; current: boolean };
}) {
  return (
    <div className="index-rail-foot">
      <div className="index-rail-me">
        {who ? (
          <p className="index-rail-who">
            <span className="index-rail-mark" aria-hidden="true">
              {Array.from(who.name)[0]}
            </span>
            <span className="sr-only">Signed in as </span>
            <span className="index-rail-who-name">{who.name}</span>
            <span className="index-rail-who-team">{who.team}</span>
          </p>
        ) : null}
        {settings ? (
          <a
            className="btn btn-tertiary btn-sm btn-icon index-rail-settings"
            href={settings.href}
            aria-label="Settings"
            aria-current={settings.current ? 'page' : undefined}
          >
            <Icon name="settings-02" size={16} />
          </a>
        ) : (
          <ThemeMenu who={who} />
        )}
      </div>
      {build ? <BuildLine build={build} /> : null}
    </div>
  );
}

/** Settings where a page has no Settings page of its own: the theme menu. */
function ThemeMenu({ who }: { who?: { name: string; team: string } | null }) {
  const settings = useSettingsMenu(who);
  return (
    <>
      <Button
        kind="tertiary"
        size="sm"
        icon="settings-02"
        iconSize={16}
        aria-label="Settings"
        className="index-rail-settings"
        {...settings.triggerProps}
      />
      {settings.menu}
    </>
  );
}

/**
 * The studio's brand, at the sidebar's top, a link to the hub's first view
 * (on a phone the lone view's tab steps out, so this is the way back from
 * Settings). A wordmark (a wide logo) says the name itself, so it stands
 * alone with the name as its text; a mark sits beside the name. A logo that
 * fails to load leaves the name. While the page loads, an empty row of the
 * same height holds the place, so nothing moves.
 */
function BrandMark({ brand, home }: { brand: Brand | null; home: string }) {
  if (!brand) return <div className="index-rail-brand" aria-hidden="true" />;
  return (
    <a className="index-rail-brand" href={home}>
      <BrandBody brand={brand} />
    </a>
  );
}

/** The logo and the name, or the name alone; a wordmark alone, the name its text. */
function BrandBody({ brand }: { brand: Brand }) {
  const [broken, setBroken] = useState<string | null>(null);
  const logo = brand.logo?.src === broken ? null : brand.logo;
  const name = <span className="index-rail-brand-name">{brand.name}</span>;
  if (!logo) return name;
  const failed = () => setBroken(logo.src);
  if (logo.wide) return <img className="is-wide" src={logo.src} alt={brand.name ?? ''} onError={failed} />;
  return (
    <>
      <img src={logo.src} alt="" onError={failed} />
      {name}
    </>
  );
}

/** How long Copy says Copied. */
const COPIED_MS = 1600;

/** The build line: the version and when it was built, and for the owner of a studio that is behind, the newer version and its prompt. */
function BuildLine({ build }: { build: Build }) {
  const latest = useLatestRelease(Boolean(build.upgrade));
  const newer = latest && isBehind(build.version, latest) ? latest : null;
  return (
    <div className="index-rail-build">
      <p>
        <span>Design Hub {build.version}</span>
        {/* A dev server has no build time; Local under the name already says where this runs. */}
        {build.builtAt ? (
          <span>
            Built <time dateTime={build.builtAt}>{BUILT.format(new Date(build.builtAt))}</time>
          </span>
        ) : null}
      </p>
      {newer ? <UpdatePrompt latest={newer} /> : null}
    </div>
  );
}

/** A newer release is ready: a small card, the version at the left and Update at the right, which asks Claude for it. */
function UpdatePrompt({ latest }: { latest: string }) {
  const { asked, press, prompt, hint } = useAsk(
    { do: 'update', studio: location.host, version: latest },
    COPIED_MS,
  );
  const said = { no: 'Update', opening: 'Opening', copied: 'Copied', 'by hand': '' }[asked];
  return (
    <div className="index-rail-update" data-by-hand={asked === 'by hand' || undefined}>
      <p>{latest} is ready.</p>
      {asked === 'by hand' ? (
        <ByHand prompt={prompt} />
      ) : (
        <Button
          kind="tertiary"
          size="sm"
          label={said}
          aria-label={asked === 'no' ? 'Update with Claude' : said}
          title={hint}
          aria-description={hint}
          onClick={press}
        />
      )}
    </div>
  );
}

/** Settings: the theme and, once picked, where the buttons that ask Claude send it (ask.ts), remembered per browser. In the top bar the name steps out of the row, so the sheet carries it. */
function useSettingsMenu(who?: { name: string; team: string } | null) {
  const appearance = useAppearance();
  const askWith = useAskWith();
  const topBar = useSyncExternalStore(onTopBar, isTopBar);
  return useMenu({
    header: topBar && who ? `${who.name} · ${who.team}` : undefined,
    sheet: true,
    label: 'Settings',
    align: 'end',
    width: 200,
    items: [
      { heading: 'Theme' },
      { label: 'System', checked: appearance === 'system', onClick: () => setAppearance('system') },
      { label: 'Light', checked: appearance === 'light', onClick: () => setAppearance('light') },
      { label: 'Dark', checked: appearance === 'dark', onClick: () => setAppearance('dark') },
      ...(askWith
        ? [
            { heading: 'Claude requests' },
            { label: 'Mac app', checked: askWith === 'app', onClick: () => setAskWith('app') },
            { label: 'Copy a prompt', checked: askWith === 'copy', onClick: () => setAskWith('copy') },
          ]
        : []),
    ],
  });
}

/** Below 1024px the sidebar is a bar across the top (sidebar.css). */
const TOP_BAR = matchMedia('(max-width: 1023px)');
const isTopBar = () => TOP_BAR.matches;
function onTopBar(fn: () => void) {
  TOP_BAR.addEventListener('change', fn);
  return () => TOP_BAR.removeEventListener('change', fn);
}

/** The modifier a shortcut names: Command on Apple's keyboards, Control elsewhere. */
const MOD = /mac|iphone|ipad/i.test(navigator.userAgent) ? '⌘' : 'Ctrl ';

/** Search: `/` reaches it from anywhere, Escape clears it and then leaves it. */
function Search({
  search,
  label,
  input,
}: {
  search?: SidebarSearch;
  label: string;
  input: RefObject<HTMLInputElement | null>;
}) {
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
  const set = (q: string) => {
    search?.setQuery(q);
    search?.onType?.();
  };
  // On a phone Search is a glyph in the bar until tapped; the field opens under the bar, and stays while it holds a query.
  const [open, setOpen] = useState(false);
  const shown = open || Boolean(query);
  const reveal = () => {
    flushSync(() => setOpen(true));
    input.current?.focus();
  };
  const cancel = () => {
    set('');
    setOpen(false);
    input.current?.blur();
  };
  return (
    <>
      <SearchToggle shown={shown} disabled={!search} onOpen={reveal} />
      <SearchField
        input={input}
        label={label}
        query={query}
        set={set}
        disabled={!search}
        shown={shown}
        onCancel={cancel}
        onLeave={() => setOpen(false)}
      />
    </>
  );
}

/** Search's glyph in a phone's top bar (sidebar.css hides it on a wide screen, where the field always shows). */
function SearchToggle({
  shown,
  disabled,
  onOpen,
}: {
  shown: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="btn btn-tertiary btn-icon index-search-toggle"
      aria-label="Search"
      aria-expanded={shown}
      aria-controls="index-search"
      disabled={disabled}
      onClick={onOpen}
    >
      <Icon name="search-md" size={16} />
    </button>
  );
}

/** The field: `/` reaches it, Escape clears it and then leaves it; on a phone, Cancel closes it. */
function SearchField({
  input,
  label,
  query,
  set,
  disabled,
  shown,
  onCancel,
  onLeave,
}: {
  input: RefObject<HTMLInputElement | null>;
  label: string;
  query: string;
  set: (q: string) => void;
  disabled: boolean;
  shown: boolean;
  onCancel: () => void;
  onLeave: () => void;
}) {
  return (
    <search className="index-search" data-open={shown || undefined}>
      <Icon name="search-md" size={16} />
      <label className="sr-only" htmlFor="index-search">
        {label}
      </label>
      <input
        ref={input}
        id="index-search"
        type="search"
        placeholder="Search"
        autoComplete="off"
        spellCheck={false}
        aria-keyshortcuts="/"
        disabled={disabled}
        value={query}
        onChange={(e) => set(e.target.value)}
        onBlur={() => {
          if (!query) onLeave();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (query) {
            set('');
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
            set('');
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
      <button type="button" className="index-search-cancel" onClick={onCancel}>
        Cancel
      </button>
    </search>
  );
}
