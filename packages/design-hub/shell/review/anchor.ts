// Where a comment points: the prototype's state (URL, every dial and what the
// prototype keeps for itself through @kit/kept-state) and an
// element on the page, and the way back to both. The selector is a path of
// tag:nth-of-type steps, stopping at a stable id, because prototype markup
// rarely carries test ids and a pin must survive a reload.
import { restoreDials, snapshotDials } from '@kit/dials';
import { restoreKeptState, snapshotKeptState } from '@kit/kept-state';
import { type Anchor, isSitePath, LIMITS } from '../../core/review/model';

const RESTORE_KEY = 'hub-review-restore';
const RESTORE_WAIT_MS = 3000;
// React's useId values (:r1:, «r1») change between renders of different trees; never anchor on them.
const STABLE_ID = /^[A-Za-z][\w-]*$/;

/** The hub's own parts and the popups they portal to <body>: never what a comment is about. */
export const isHarness = (el: Element | null) =>
  !!el?.closest('[data-harness], .dialkit-root, .proto-picker, [data-lapse-panel], .rv-menu');

/** The element's own id when it is stable and unique on the page, so a path can stop there. */
function stableId(node: Element): string | null {
  if (!node.id || !STABLE_ID.test(node.id)) return null;
  const id = `#${CSS.escape(node.id)}`;
  return document.querySelectorAll(id).length === 1 ? id : null;
}

/** tag, or tag:nth-of-type(n) when siblings share the tag. */
function step(node: Element): string {
  const same = node.parentElement
    ? [...node.parentElement.children].filter((c) => c.localName === node.localName)
    : [];
  return same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName;
}

function selectorFor(el: Element): string | null {
  if (isHarness(el) || el === document.body || el === document.documentElement) return null;
  const steps: string[] = [];
  for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
    const id = stableId(node);
    if (id) return [id, ...steps].join(' > ');
    steps.unshift(step(node));
  }
  return `body > ${steps.join(' > ')}`;
}

/** An element's label or words, spaces collapsed: what a reader would name it by. */
export function wordsOf(el: Element): string {
  // biome-ignore lint/performance/useDomNodeTextContent: innerText keeps the spaces between a row's parts; textContent runs them together
  const text = el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '';
  return text.trim().replace(/\s+/g, ' ');
}

/** The words an anchor keeps, cut to the limit; undefined for an element with none. */
const textFor = (el: Element) => wordsOf(el).slice(0, LIMITS.targetText) || undefined;

function resolveTarget(selector: string | null): Element | null {
  if (!selector) return null;
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

/** The prototype's own state, cut to the values that fit the limit so an oversized store never blocks a comment. */
function fittingState(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(snapshotKeptState())) {
    out[name] = value;
    if (JSON.stringify(out).length > LIMITS.stateChars) delete out[name];
  }
  return out;
}

export const currentUrl = () => location.pathname + location.search + location.hash;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Where on the element a point lies, as fractions of its box. */
function offsetOn(el: Element, point: { x: number; y: number }): NonNullable<Anchor['offset']> {
  const r = el.getBoundingClientRect();
  return {
    x: clamp(r.width ? (point.x - r.left) / r.width : 0.5),
    y: clamp(r.height ? (point.y - r.top) / r.height : 0.5),
  };
}

export function captureAnchor(
  where: { prototype: string; feature: string },
  target: Element | null,
  point: { x: number; y: number } | null,
): Anchor {
  const selector = target ? selectorFor(target) : null;
  // The element a pin can find again; the hub's own parts and the page itself are none.
  const el = selector ? target : null;
  const text = el ? textFor(el) : undefined;
  return {
    ...where,
    url: currentUrl(),
    dials: snapshotDials(),
    state: fittingState(),
    target: selector,
    ...(text ? { text } : {}),
    offset: el && point ? offsetOn(el, point) : null,
    viewport: { width: innerWidth, height: innerHeight },
  };
}

/**
 * Where a pin sits now, in viewport pixels, or null when its element is not
 * on the page. Unless `open`, it is also null when the element no longer reads
 * as it did: the selector found another element, on another route or in
 * another state. The open thread's page is already in its state, so its pin
 * shows even when the element's words have changed since.
 */
export function pinPoint(anchor: Anchor, open = false): { x: number; y: number } | null {
  const el = resolveTarget(anchor.target);
  if (!el) return null;
  if (!open && anchor.text !== undefined && wordsOf(el).slice(0, LIMITS.targetText) !== anchor.text)
    return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const o = anchor.offset ?? { x: 0.5, y: 0.5 };
  return { x: r.left + r.width * o.x, y: r.top + r.height * o.y };
}

/** Brings the comment's element into view, when it is on the page. */
export function scrollToTarget(anchor: Anchor): void {
  resolveTarget(anchor.target)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

type Saved = Pick<Anchor, 'dials' | 'state'>;

// Each settle takes a new number; one still retrying when a newer one starts
// stops, so closing one comment and opening the next never ends on the first's values.
let generation = 0;

/** Runs `attempt` each frame until it misses nothing or the deadline passes, then hands on what it still misses. */
function retry(gen: number, deadline: number, attempt: () => string[], then: (missing: string[]) => void) {
  const tick = () => {
    if (gen !== generation) return;
    const missing = attempt();
    if (!missing.length || performance.now() > deadline) then(missing);
    else requestAnimationFrame(tick);
  };
  tick();
}

/**
 * Sets the dials, then the prototype's own state, retrying while panels and
 * stores register as the prototype renders. The state waits two frames after
 * the dials, so an effect that resets a step when a dial changes runs first.
 * Hands on a name for everything the page no longer has.
 */
function settle({ dials, state = {} }: Saved, then: (missing: string[]) => void) {
  const gen = ++generation;
  const deadline = performance.now() + RESTORE_WAIT_MS;
  retry(
    gen,
    deadline,
    () => restoreDials(dials),
    (panels) => {
      const lost = panels.map((p) => `${p} controls`);
      const restoreState = () => {
        let left = state;
        retry(
          gen,
          deadline,
          () => {
            const missing = restoreKeptState(left);
            left = Object.fromEntries(missing.map((name) => [name, left[name]]));
            return missing;
          },
          (names) => then([...lost, ...names]),
        );
      };
      requestAnimationFrame(() => requestAnimationFrame(restoreState));
    },
  );
}

/** What the page shows that a comment can carry: the route, the dials and the prototype's kept state. */
export type PageState = Saved & { hash: string };

/** The page as it is now, to put back when a comment closes. */
export const pageState = (): PageState => ({
  hash: location.hash,
  dials: snapshotDials(),
  state: snapshotKeptState(),
});

/** The state a comment was left in. */
export const stateOf = (anchor: Anchor): PageState => ({
  hash: new URL(anchor.url, location.origin).hash,
  dials: anchor.dials,
  state: anchor.state ?? {},
});

/** Whether a comment was left on this path and query, so its state applies without a reload. */
export function isInPlace(anchor: Anchor): boolean {
  if (!isSitePath(anchor.url)) return false;
  const url = new URL(anchor.url, location.origin);
  return url.pathname === location.pathname && url.search === location.search;
}

/** Changes the route in place, adding no history entry: opening comments is not navigation. */
function setHash(hash: string) {
  const now = location.hash === '#' ? '' : location.hash;
  if (hash === now) return;
  if (hash) location.replace(hash);
  else {
    history.replaceState(history.state, '', location.pathname + location.search);
    dispatchEvent(new HashChangeEvent('hashchange'));
  }
}

/** Sets the route, then the dials, then the kept state; `done` gets a name for each part the page no longer has. */
export function setPageState(state: PageState, done: (missing: string[]) => void = () => {}): void {
  setHash(state.hash);
  settle(state, done);
}

/**
 * Reopens a comment's state. A different path or query reloads the page
 * (the variant picker and the shell read them on load), carrying the dials
 * and the prototype's own state through sessionStorage; a different hash only
 * changes the route. `done` gets a name for each part the page no longer has.
 */
export function openAnchor(anchor: Anchor, commentId: string, done: (missing: string[]) => void): void {
  const url = new URL(anchor.url, location.origin);
  // Someone else wrote the URL: open it only on this site, inside this project's base.
  if (!isSitePath(anchor.url) || !url.pathname.startsWith(import.meta.env.BASE_URL)) {
    done([]);
    return;
  }
  if (url.pathname !== location.pathname || url.search !== location.search) {
    try {
      const saved = { id: commentId, dials: anchor.dials, state: anchor.state };
      sessionStorage.setItem(RESTORE_KEY, JSON.stringify(saved));
    } catch {
      // Storage off (a private window): the page still opens at the URL, without the dials or state.
    }
    location.assign(anchor.url);
    return;
  }
  setPageState(stateOf(anchor), done);
}

/** After a reload from openAnchor: the comment to focus, once its dials and state are set. */
export function resumeAnchor(done: (commentId: string, missing: string[]) => void): void {
  let pending: (Saved & { id: string }) | null = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(RESTORE_KEY) ?? 'null');
    sessionStorage.removeItem(RESTORE_KEY);
  } catch {
    // Storage off, or a value this page did not write: there is nothing to resume.
  }
  if (pending) {
    const { id, ...saved } = pending;
    settle(saved, (missing) => done(id, missing));
  }
}
