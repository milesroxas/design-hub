// The page's side of the desktop app: it reads the page and shows what the app
// asks it to, and writes nothing. The app's window is another origin and
// cannot reach in, so the two speak in messages (core/desktop.ts).
import {
  type Ask,
  CONCEPTS_CHANGED,
  type DeckDone,
  isSealed,
  type Preview,
  seal,
  type Tell,
} from '../../core/desktop';
import { type Carry, setCarry } from '../review/carry';
import {
  boxOf,
  drawnFrom,
  elementAt,
  elementBy,
  elementOf,
  forgetRules,
  labelOf,
  read,
  readTokens,
} from './elements';
import { holdNew, holdWindow } from './hold';
import { pageStateNow, pressDial, prototypeOf, setDials, showHarness } from './page';
import { preview, putBack } from './preview';
import { typeOver } from './type';

/** How often the page is looked at for a change of route, variant or dial. */
const LOOK_MS = 400;
/** How long React may take to draw after a module changed: it gathers a few before it renders. */
const DRAWN_MS = 120;

let origin = '';
const tell = (message: Tell) => window.parent.postMessage(seal(message), origin);

let said = '';
/** The page's state, when it is not what was said last. */
function tellState(): void {
  const state = pageStateNow();
  const now = JSON.stringify(state);
  if (now === said) return;
  said = now;
  tell({ tell: 'state', state });
}

/** The dev server is gone: nothing read now is true, so nothing is said. Vite reloads the page when it is back. */
const gone = () => null;

const tellTokens = async () => {
  const tokens = await readTokens().catch(gone);
  if (tokens) tell({ tell: 'tokens', tokens });
};

let sheets = -1;
/** A prototype's styles arrive after the page, and with each part it loads later. */
function look(): void {
  const now = document.styleSheets.length;
  holdNew(now !== sheets);
  tellState();
  if (now === sheets) return;
  sheets = now;
  forgetRules();
  void tellTokens();
}

// The boxes of what is selected, said each time one moves.
let tracked: number[] = [];
let drawn = '';
let watching = false;

function watch(): void {
  if (tracked.length === 0) {
    watching = false;
    return;
  }
  const boxes = Object.fromEntries(
    tracked.map((ref) => {
      const el = elementOf(ref);
      return [ref, el && boxOf(el)];
    }),
  );
  const now = JSON.stringify(boxes);
  if (now !== drawn) {
    drawn = now;
    tell({ tell: 'boxes', boxes });
  }
  requestAnimationFrame(watch);
}

function track(refs: number[]): void {
  tracked = refs;
  drawn = '';
  if (watching) return;
  watching = true;
  watch();
}

let shown: Preview[] = [];

function show(list: Preview[]): void {
  shown = list;
  preview(list);
  holdNew();
}

async function tellPicked(n: number, el: Element | null): Promise<void> {
  // What the source says, not what a preview shows over it.
  tell({ tell: 'picked', n, picked: el && (await read(el).catch(gone)) });
}

/** How long a page that just loaded has to draw what is looked for: less than the app waits. */
const FIND_MS = 2000;

async function find(ask: Extract<Ask, { ask: 'find' }>): Promise<void> {
  const until = Date.now() + FIND_MS;
  let el = elementBy(ask);
  while (!el && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    el = elementBy(ask);
  }
  if (el && ask.scroll) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  await tellPicked(ask.n, el);
}

function type(ref: number): void {
  const el = elementOf(ref);
  if (el instanceof HTMLElement) typeOver(el, (from, to) => tell({ tell: 'typed', ref, from, to }));
}

const carried = new Map<number, (done: DeckDone) => void>();
let carriedLast = 0;
/** The review panel's requests, which the app takes to the studio. */
const carry: Carry = (prototype, request) =>
  new Promise((resolve) => {
    carriedLast += 1;
    carried.set(carriedLast, resolve);
    tell({ tell: 'review', id: carriedLast, prototype, request });
  });

const answers: { [K in Ask['ask']]: (ask: Extract<Ask, { ask: K }>) => void } = {
  harness: (ask) => {
    setCarry(ask.studio && ask.comments ? carry : null);
    showHarness(ask.show, ask.comments);
  },
  review: ({ id, done }) => {
    carried.get(id)?.(done);
    carried.delete(id);
  },
  window: ({ height }) => {
    holdWindow(height);
    tellState();
  },
  at: ({ n, x, y }) => {
    const el = elementAt(x, y);
    const hit = el && { label: labelOf(el), box: boxOf(el), src: el.getAttribute('data-dh-src') };
    tell({ tell: 'at', n, hit });
  },
  pick: ({ n, x, y }) => void tellPicked(n, elementAt(x, y)),
  find: (ask) => void find(ask),
  track: ({ refs }) => track(refs),
  preview: ({ previews }) => show(previews),
  type: ({ ref }) => type(ref),
  dial: ({ panel, path, value }) => {
    setDials({ [panel]: { [path]: value } });
    tellState();
  },
  press: ({ panel, path }) => {
    pressDial(panel, path);
    tellState();
  },
  'reset-dials': () => {
    setDials();
    tellState();
  },
  // The deck editor hears its own (deck/app.ts).
  deck: () => {},
  'deck-added': () => {},
  'deck-refused': () => {},
  'deck-unpick': () => {},
};

/** After the source changed: what is selected is read again, and what changed is pointed at. */
async function reread(paths: string[]): Promise<void> {
  forgetRules();
  holdNew();
  await new Promise((resolve) => setTimeout(resolve, DRAWN_MS));
  // A preview that is still wanted goes back after the new sheets.
  show(shown);
  const { files, boxes } = await drawnFrom(paths);
  if (files.length > 0) tell({ tell: 'touched', files, boxes });
  const kept = tracked.map(elementOf).filter((el) => el !== null);
  tell({ tell: 'read', picked: await Promise.all(kept.map(read)) });
  await tellTokens();
  tellState();
}

/** The app's keys on the canvas that no page has a use for: zoom, fit and keep. */
const APP_KEYS = ['0', '1', '=', '-', 's'];

function onKey(event: KeyboardEvent): void {
  const { key, metaKey, defaultPrevented } = event;
  const meta = metaKey && APP_KEYS.includes(key);
  // Escape is the page's first: one that closed a menu there is spent.
  if (!meta && (key !== 'Escape' || defaultPrevented)) return;
  if (meta) event.preventDefault();
  tell({ tell: 'key', key, meta });
}

export function connect(app: string): void {
  origin = app;
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== origin || !isSealed(event.data)) return;
    const ask = event.data as unknown as Ask;
    (answers[ask.ask] as ((ask: Ask) => void) | undefined)?.(ask);
  });
  addEventListener('keydown', onKey);
  // React draws over the page as it left it, never over what a preview wrote there.
  import.meta.hot?.on('vite:beforeUpdate', putBack);
  import.meta.hot?.on('vite:afterUpdate', ({ updates }) => reread(updates.map((u) => u.path)).catch(gone));
  import.meta.hot?.on(CONCEPTS_CHANGED, ({ prototype }: { prototype: string }) => {
    if (prototype === prototypeOf()) tell({ tell: 'concepts' });
  });
  // The theme is a class on the page, and the tokens follow it.
  new MutationObserver(() => void tellTokens()).observe(document.documentElement, {
    attributeFilter: ['class'],
  });
  setInterval(look, LOOK_MS);
  tell({ tell: 'ready' });
  look();
}
