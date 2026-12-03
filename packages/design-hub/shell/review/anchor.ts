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

export function captureAnchor(
  where: { prototype: string; feature: string },
  target: Element | null,
  point: { x: number; y: number } | null,
): Anchor {
  const selector = target ? selectorFor(target) : null;
  let offset: Anchor['offset'] = null;
  if (target && selector && point) {
    const r = target.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    offset = {
      x: clamp(r.width ? (point.x - r.left) / r.width : 0.5),
      y: clamp(r.height ? (point.y - r.top) / r.height : 0.5),
    };
  }
  return {
    ...where,
    url: currentUrl(),
    dials: snapshotDials(),
    state: fittingState(),
    target: selector,
    offset,
    viewport: { width: innerWidth, height: innerHeight },
  };
}

/** Where a pin sits now, in viewport pixels, or null when its element is not on the page. */
export function pinPoint(anchor: Anchor): { x: number; y: number } | null {
  const el = resolveTarget(anchor.target);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const o = anchor.offset ?? { x: 0.5, y: 0.5 };
  return { x: r.left + r.width * o.x, y: r.top + r.height * o.y };
}

type Saved = Pick<Anchor, 'dials' | 'state'>;

/** Runs `attempt` each frame until it misses nothing or the deadline passes, then hands on what it still misses. */
function retry(deadline: number, attempt: () => string[], then: (missing: string[]) => void) {
  const tick = () => {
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
  const deadline = performance.now() + RESTORE_WAIT_MS;
  retry(
    deadline,
    () => restoreDials(dials),
    (panels) => {
      const lost = panels.map((p) => `${p} controls`);
      const restoreState = () => {
        let left = state;
        retry(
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
  if (url.hash !== location.hash) location.hash = url.hash;
  settle(anchor, done);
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
