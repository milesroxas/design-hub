import '@kit/tokens.css';
import '@kit/base.css';
import './system.css';
import { attachLapse, isClientView, setClientView } from '@kit/prefs';
import { lazy, type ReactNode, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { HARNESS } from '../core/desktop';
import { guideHref } from '../core/feature';
import { hiddenFor } from './audience';
import { ClientViewNote, PrototypeClientView } from './ClientViewNote';
import { exportControls, loadControls } from './controls';
import { isEditor } from './desktop/frame';
import { readHub } from './hub';
import { Index } from './Index';
import { Notice } from './Notice';
import { Prototype } from './Prototype';
import { getEntry, guides } from './registry';

const params = new URLSearchParams(location.search);
// `design-hub export` opens a prototype with ?export: its artboards alone, no
// review panel, no dials, no accessibility overlay (kit/Artboard.tsx).
const exporting = params.has('export');
if (exporting) document.documentElement.dataset.export = '';
// A deck shows a prototype in a frame with ?embed (kit/Slide.tsx): the prototype alone, as it runs.
const embedded = params.has('embed');
// A presentation being given is its deck's page with ?present, dev only (shell/desktop/deck/present.ts).
const presenting = import.meta.env.DEV && params.has('present');
/** The prototype alone: no comments, no accessibility overlay, no notes over it. */
const bare = exporting || embedded || presenting;
/** Takes the hub's own parts off a page that stands alone. */
function hideHarness() {
  const hidden = document.createElement('style');
  hidden.textContent = `:is(${HARNESS}) { display: none !important; }`;
  document.head.append(hidden);
}
if (embedded || presenting) hideHarness();

// Lapse patches the clocks, so it lands before any prototype (and Motion) loads.
// The module is empty unless the project installed @aiforui/lapse (vite/lapse.ts).
if (import.meta.env.DEV && params.has('lapse')) {
  const { mountLapse } = await import('virtual:design-hub/lapse');
  if (mountLapse) attachLapse(mountLapse({ position: 'bottom-left' }));
  else console.warn('[design-hub] ?lapse needs Lapse in the project: pnpm add -D @aiforui/lapse');
}

if (import.meta.env.DEV && !bare && params.get('a11y') !== '0') {
  import('./a11y').then((m) => m.watchA11y());
}

// /<slug>/ is a prototype; /guide/<feature>/ is that feature's walkthrough.
// `invite`, `api`, `_gate`, `_p`, `assets`, `guide`, `index.html` and `favicon.svg`
// belong to the hub (RESERVED in core/prototype.ts; new.ts refuses them).
// All of it below the build's base (vite/plugin.ts). Each `BASE_URL === '/'`
// test here and in Index.tsx and Guide.tsx is settled when Vite builds, so a
// hub built at `/` is byte for byte the one built before there was a base.
const [slug, sub] = (
  import.meta.env.BASE_URL === '/'
    ? location.pathname
    : location.pathname.slice(import.meta.env.BASE_URL.length - 1)
)
  .split('/')
  .filter(Boolean);
const Guide = lazy(() => import('./Guide'));

/**
 * The prototype a page opens, or none, and whether Studio's Client view is
 * what hides it: one a client cannot open reads as missing there, as it does
 * for them (the gate refuses it to a Client).
 */
async function pageEntry(name: string) {
  const entry = await getEntry(name);
  if (!entry || !isClientView()) return { entry, hidden: false };
  const answer = await readHub('client').catch(() => null);
  const hidden = hiddenFor(answer, name) && answer?.me?.kind === 'studio';
  return { entry: hidden ? undefined : entry, hidden };
}

/** Studio in Client view on a prototype a client cannot open: the missing page, with the way back. */
function HiddenInClientView({ name }: { name: string }) {
  const leave = () => {
    setClientView(false);
    location.reload();
  };
  return (
    <>
      <Notice
        title={`No prototype called “${name}”`}
        body="Check the link, or open one from all prototypes."
      />
      <ClientViewNote onLeave={leave} />
    </>
  );
}

let page: ReactNode;
let afterRender: (() => void) | undefined;
// Hub pages wear Surface's design system; a prototype keeps the project's tokens.
if (!slug || slug === 'guide') {
  document.documentElement.classList.add('sys');
  // prefs.ts painted the browser's bar before the page had its look.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(document.body).backgroundColor);
}
if (slug === 'guide') {
  page = (
    <Suspense fallback={null}>
      <Guide feature={sub} />
    </Suspense>
  );
} else if (slug && import.meta.env.DEV && isEditor()) {
  // A deck's editor, in the desktop app's window alone (shell/desktop/deck). No build has it.
  const [{ Editor }, entry] = await Promise.all([import('./desktop/deck/Editor'), getEntry(slug)]);
  page = <Editor prototype={slug} feature={entry?.feature ?? ''} />;
} else if (slug && import.meta.env.DEV && params.has('presenter')) {
  // What the person presenting reads, beside the slides in another window.
  const { Presenter } = await import('./desktop/deck/Presenter');
  page = <Presenter prototype={slug} />;
} else if (slug) {
  // The controls' audience is read beside the entry, so the first render already has it.
  // The dials load here, beside the entry: the index shows none and never asks for them.
  const [{ entry, hidden }, dials] = await Promise.all([
    pageEntry(slug),
    import('@kit/dials'),
    exporting ? exportControls() : loadControls(slug),
  ]);
  // A tool is listed under Tools, not on the index: the way back out of it goes there.
  // A project may shadow kit/dials with an older copy that has no setHome: the row then stays All prototypes.
  if (entry?.kind === 'tool') dials.setHome?.(`${import.meta.env.BASE_URL}#/tools`, 'All tools');
  if (entry?.feature && guides.has(entry.feature))
    dials.setGuide(
      import.meta.env.BASE_URL === '/'
        ? guideHref(entry.feature)
        : `${import.meta.env.BASE_URL}guide/${entry.feature}/`,
    );
  // A composer is a window of its own: the page in it is the website's, with nothing of the hub over it.
  const alone = bare || entry?.context === 'composer';
  if (alone && !bare) hideHarness();
  page = hidden ? (
    <HiddenInClientView name={slug} />
  ) : (
    <>
      <Prototype slug={slug} entry={entry} />
      {alone ? null : <PrototypeClientView />}
    </>
  );
  // The comment panel loads after the prototype is on the page, never before its first paint.
  if (entry && !alone)
    afterRender = () =>
      void import('./review/mount').then(({ mountReview }) =>
        mountReview({
          prototype: slug,
          feature: entry.feature,
          states: (entry.states ?? []).map((s) => s.name),
        }),
      );
} else {
  page = <Index />;
}

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>);
afterRender?.();
if (presenting && slug) void import('./desktop/deck/present').then((m) => m.joinPresentation(slug));
