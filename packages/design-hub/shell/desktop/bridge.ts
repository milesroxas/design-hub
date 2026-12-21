// The page's side of the desktop app: it reads the page and shows what the app
// asks it to, and writes nothing. The app's window is another origin and
// cannot reach in, so the two speak in messages (core/desktop.ts).
import { type Ask, isSealed, type Preview, seal, type Tell } from '../../core/desktop';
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
import { pageStateNow, setDials, showHarness } from './page';
import { preview } from './preview';
import { typeOver } from './type';

/** How often the page is looked at for a change of route, variant or dial. */
const LOOK_MS = 400;

let origin = '';
const tell = (message: Tell) => window.parent.postMessage(seal(message), origin);

let said = '';
/** The page's state, when it is not what was said last. */
function tellState(again = false): void {
  const state = pageStateNow();
  const now = JSON.stringify(state);
  if (now === said && !again) return;
  said = now;
  tell({ tell: 'state', state });
}

const tellTokens = async () => tell({ tell: 'tokens', tokens: await readTokens() });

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
}

async function tellPicked(n: number, el: Element | null): Promise<void> {
  // What the source says, not what a preview shows over it.
  tell({ tell: 'picked', n, picked: el && (await read(el)) });
}

function find(ask: Extract<Ask, { ask: 'find' }>): void {
  const el = elementBy(ask);
  if (el && ask.scroll) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  void tellPicked(ask.n, el);
}

function type(ref: number): void {
  const el = elementOf(ref);
  if (el instanceof HTMLElement) typeOver(el, (from, to) => tell({ tell: 'typed', ref, from, to }));
}

const answers: { [K in Ask['ask']]: (ask: Extract<Ask, { ask: K }>) => void } = {
  hello: () => {
    tellState(true);
    void tellTokens();
  },
  harness: (ask) => showHarness(ask.show),
  at: ({ n, x, y }) => {
    const el = elementAt(x, y);
    const hit = el && { label: labelOf(el), box: boxOf(el), src: el.getAttribute('data-dh-src') };
    tell({ tell: 'at', n, hit });
  },
  pick: ({ n, x, y }) => void tellPicked(n, elementAt(x, y)),
  find,
  track: ({ refs }) => track(refs),
  preview: ({ previews }) => show(previews),
  type: ({ ref }) => type(ref),
  'reset-dials': () => {
    setDials();
  },
};

/** After the source changed: what is selected is read again, and what changed is pointed at. */
async function reread(paths: string[]): Promise<void> {
  forgetRules();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  // A preview that is still wanted goes back after the new sheets.
  preview(shown);
  const { files, boxes } = await drawnFrom(paths);
  if (files.length > 0) tell({ tell: 'touched', files, boxes });
  const kept = tracked.map(elementOf).filter((el) => el !== null);
  tell({ tell: 'read', picked: await Promise.all(kept.map(read)) });
  await tellTokens();
  tellState();
}

export function connect(app: string): void {
  origin = app;
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== origin || !isSealed(event.data)) return;
    const ask = event.data as unknown as Ask;
    (answers[ask.ask] as ((ask: Ask) => void) | undefined)?.(ask);
  });
  import.meta.hot?.on('vite:afterUpdate', ({ updates }) => void reread(updates.map((u) => u.path)));
  // The theme is a class on the page, and the tokens follow it.
  new MutationObserver(() => void tellTokens()).observe(document.documentElement, {
    attributeFilter: ['class'],
  });
  setInterval(() => tellState(), LOOK_MS);
  tellState(true);
  void tellTokens();
}
