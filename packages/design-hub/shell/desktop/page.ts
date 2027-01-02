// What the desktop app needs of a prototype's page besides its elements: the
// hub's own parts out of the way, the dials, the variants, and the state.
import { COMMENTS, HARNESS, type Moved, type PageState } from '../../core/desktop';
import { isPrototypeSlug } from '../../core/prototype';

const hidden = document.createElement('style');

/** Shows or hides the hub's own parts, or all but the comments: on the canvas, an artboard is the prototype alone. */
export function showHarness(show: boolean, comments = false): void {
  hidden.textContent = `:is(${HARNESS})${comments ? `:not(${COMMENTS})` : ''} { display: none !important; }`;
  if (show) hidden.remove();
  else document.head.append(hidden);
}

/** The prototype this page is, or null for one of the hub's own. */
export function prototypeOf(): string | null {
  const [first] = location.pathname.slice(import.meta.env.BASE_URL.length).split('/');
  return isPrototypeSlug(first) ? first : null;
}

type Dials = typeof import('@kit/dials');
type Values = Record<string, Record<string, unknown>>;

/** The panels that set how a person looks at the prototype, not what it is. */
const VIEWING = ['View', 'Board'];

let dials: Dials | null = null;
let asked = false;
/** Each panel's values when it was first seen: what the prototype opens with. */
const initial: Values = {};

function readDials(): Values {
  if (!asked && prototypeOf()) {
    asked = true;
    // The shell loaded it for the prototype already; the hub's own pages never ask for it.
    void import('@kit/dials').then((m) => {
      dials = m;
    });
  }
  // A project may shadow kit/dials with an older copy that has no snapshot.
  const now = dials?.snapshotDials?.() ?? {};
  for (const [panel, values] of Object.entries(now)) initial[panel] ??= structuredClone(values);
  return now;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function movedIn(now: Values): Moved[] {
  return Object.entries(now)
    .filter(([panel]) => !VIEWING.includes(panel))
    .flatMap(([panel, values]) =>
      Object.entries(values)
        .filter(([name, value]) => !same(value, initial[panel]?.[name]))
        .map(([name, value]) => ({ panel, name, value, initial: initial[panel]?.[name] })),
    );
}

/** Sets the dials back to what the prototype opened with, or to `values`. */
export function setDials(values: Values = initial): string[] {
  return dials?.restoreDials?.(values) ?? Object.keys(values);
}

/** Presses a dial that is a button. */
export const pressDial = (panel: string, path: string) => dials?.pressDial?.(panel, path);

/** The picker's variants, by name, and the open one's place among them. */
function variantsNow(): { variants: string[]; variant: number } {
  // The picker's tools (replay, choose) are buttons in it too, and name no variant.
  const items = [
    ...document.querySelectorAll(
      '.proto-picker > .proto-picker-item:not(.proto-picker-replay, .proto-picker-choose)',
    ),
  ];
  const open = items.findIndex((el) => el.getAttribute('aria-current') === 'true');
  return { variants: items.map((el) => el.textContent?.trim() ?? ''), variant: Math.max(0, open) + 1 };
}

/**
 * How tall the content is. A page is never shorter than its frame, so a page
 * that fits reads as its frame's height.
 */
const heightNow = () => document.scrollingElement?.scrollHeight ?? innerHeight;

/**
 * How tall the content is when the frame is taller: where the lowest of it ends. What is fixed to the
 * window ends where the window does, and so says nothing.
 */
function contentNow(): number {
  const all = heightNow();
  if (all > innerHeight) return all;
  let end = 0;
  for (const el of document.querySelectorAll('html, body, body *')) {
    const { bottom, height } = el.getBoundingClientRect();
    if (height === 0 || bottom + scrollY <= end) continue;
    if (getComputedStyle(el).position !== 'fixed') end = bottom + scrollY;
  }
  return Math.min(all, Math.ceil(end));
}

export function pageStateNow(): PageState {
  const now = readDials();
  return {
    url: location.pathname + location.search + location.hash,
    title: document.title,
    ...variantsNow(),
    height: heightNow(),
    content: contentNow(),
    dials: now,
    panels: dials?.dialPanels?.() ?? [],
    moved: movedIn(now),
    comments: document.querySelector('[data-harness="review-root"]') !== null,
  };
}
