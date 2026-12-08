// The sidebar every hub page docks to its left edge: the prototype index
// (Index.tsx), a walkthrough (Guide.tsx), the studio hub and a client's hub (studio/). Under it, the way
// back; then Search; then the page's views, each with its jumps nested under
// it; at its foot, who is signed in and Settings. The page says what is searched, what each view holds and where a jump
// lands; the sidebar only draws them. Its look is sidebar.css.
import { Icon, type IconName } from '@kit/Icon';
import { setAppearance, useAppearance } from '@kit/prefs';
import { Button, useMenu } from '@kit/ui';
import { type RefObject, useEffect, useRef, useSyncExternalStore } from 'react';
import { ByHand, usePromptCopy } from './AgentPrompt';
import { isBehind, updatePromptFor, useLatestRelease } from './release.ts';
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
  studio,
  onSearch,
  noSearch,
  build,
}: {
  back?: { href: string; label: string };
  /** What Search searches, for a screen reader: "Search clients and projects". */
  label: string;
  search?: SidebarSearch;
  views: SidebarView[];
  jumpsLabel?: string;
  onJump?: (key: string) => void;
  /** Who is signed in, at the sidebar's foot, once known. */
  who?: { name: string; team: string } | null;
  /** Where Studio goes back to every client, beside who is signed in: it is about who they are, not the page. Only on a client's hub, only for Studio. */
  studio?: string | null;
  /** Search as a button that opens the page's own search (the index's command menu), in place of the field. */
  onSearch?: () => void;
  /** A page with nothing to search (a walkthrough) leaves Search out. */
  noSearch?: boolean;
  /** Which Design Hub built the page and when, under who is signed in. Only the studio's own page. */
  build?: Build;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <aside className="index-rail" aria-label="Sidebar">
      {back ? (
        <a className="index-rail-link index-rail-back" href={back.href}>
          <Icon name="arrow-left" size={16} />
          {back.label}
        </a>
      ) : null}
      {noSearch ? null : onSearch ? (
        <button type="button" className="index-search-open" aria-keyshortcuts="Meta+K /" onClick={onSearch}>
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
              {v.label}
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
      <RailFoot who={who} studio={studio} build={build} />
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

/**
 * The sidebar's foot: who is signed in with Settings beside it, then for
 * Studio on a client's hub the way back to the studio, and on the studio's
 * own page which Design Hub built it and when.
 */
function RailFoot({
  who,
  studio,
  build,
}: {
  who?: { name: string; team: string } | null;
  studio?: string | null;
  build?: Build;
}) {
  const settings = useSettingsMenu(who);
  return (
    <div className="index-rail-foot">
      <div className="index-rail-me">
        {who ? (
          <p className="index-rail-who">
            <span className="sr-only">Signed in as </span>
            <span className="index-rail-who-name">{who.name}</span>
            <span className="index-rail-who-team">{who.team}</span>
          </p>
        ) : null}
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
      </div>
      {studio ? (
        <a className="btn btn-secondary btn-sm index-rail-studio" href={studio}>
          <span className="btn-label">Back to studio</span>
        </a>
      ) : null}
      {build ? <BuildLine build={build} /> : null}
    </div>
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

/** A newer release is ready: a small card, the version at the left and Copy at the right, which copies the update prompt; a refused clipboard shows it to copy by hand. */
function UpdatePrompt({ latest }: { latest: string }) {
  const prompt = updatePromptFor(location.host, latest);
  const [copied, copy] = usePromptCopy(prompt, COPIED_MS);
  const done = copied === 'yes';
  return (
    <div className="index-rail-update" data-by-hand={copied === 'by hand' || undefined}>
      <p>{latest} is ready.</p>
      {copied === 'by hand' ? (
        <ByHand prompt={prompt} />
      ) : (
        <Button
          kind="tertiary"
          size="sm"
          icon={done ? 'check' : 'copy-01'}
          iconSize={14}
          label={done ? 'Copied' : 'Copy'}
          aria-label={done ? 'Copied' : 'Copy update prompt'}
          aria-description="Copies a prompt to paste into Claude"
          onClick={copy}
        />
      )}
    </div>
  );
}

/** Settings: the theme for now, remembered per browser (kit/prefs.ts). In the top bar the name steps out of the row, so the sheet carries it. */
function useSettingsMenu(who?: { name: string; team: string } | null) {
  const appearance = useAppearance();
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
  return (
    <search className="index-search">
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
        disabled={!search}
        value={query}
        onChange={(e) => set(e.target.value)}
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
    </search>
  );
}
