// The page `design-hub screenshot` opens (?shot): the prototype alone, in the
// dial state asked for, still. It says when it is ready to be looked at.
import { TALLEST_SHOT } from '../../core/export';
import { drawImages, frames } from '../../kit/settle';
import { pageStateNow, setDials, showHarness } from './page';

const WAIT_MS = 5000;
const STILL_MS = 2000;
/** How long nothing on the page changes before motion a script draws counts as over. */
const QUIET_MS = 150;

/** Runs `done` each frame until it answers true or the time is up. */
async function until(done: () => boolean, ms: number): Promise<void> {
  const end = performance.now() + ms;
  while (!done() && performance.now() < end) await frames(1);
}

/** Every animation that ends, ended. One that repeats forever is part of the look. */
const isStill = () =>
  document
    .getAnimations()
    .every(
      (a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY,
    );

/** Waits until nothing on the page moves, or the time is up: some pages always move. */
async function comeToRest(): Promise<void> {
  let changed = performance.now();
  const changes = new MutationObserver(() => {
    changed = performance.now();
  });
  changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  await until(() => isStill() && performance.now() - changed > QUIET_MS, STILL_MS);
  changes.disconnect();
}

/**
 * The page scrolled through and back to its top, a window at a time, as a
 * person reads it: what appears when it is scrolled to has appeared. It stops
 * where the picture does, so a feed that grows as it is read ends too.
 */
async function readThrough(): Promise<void> {
  const page = document.scrollingElement;
  if (!page) return;
  for (let top = innerHeight; top < Math.min(page.scrollHeight, TALLEST_SHOT); top += innerHeight) {
    scrollTo({ top, behavior: 'instant' });
    await frames(2);
  }
  scrollTo({ top: 0, behavior: 'instant' });
  await frames(2);
}

export async function settleForShot(): Promise<void> {
  showHarness(false);
  const params = new URLSearchParams(location.search);
  const wanted = params.get('dials');
  await until(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, WAIT_MS);
  if (wanted) {
    const values = JSON.parse(wanted) as Record<string, Record<string, unknown>>;
    await until(() => {
      pageStateNow();
      return setDials(values).length === 0;
    }, WAIT_MS);
  }
  await document.fonts.ready;
  await drawImages();
  if (params.get('shot') === 'full') {
    await readThrough();
    // Those that came with a part that was scrolled to.
    await drawImages();
  }
  await frames(1);
  await comeToRest();
  await frames(1);
  document.documentElement.dataset.shotReady = '1';
}
