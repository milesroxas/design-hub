// The page `design-hub screenshot` opens (?shot): the prototype alone, in the
// dial state asked for, still. It says when it is ready to be looked at.
import { pageStateNow, setDials, showHarness } from './page';

const WAIT_MS = 5000;
const STILL_MS = 2000;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Runs `done` each frame until it answers true or the time is up. */
async function until(done: () => boolean, ms: number): Promise<void> {
  const end = performance.now() + ms;
  while (!done() && performance.now() < end) await frame();
}

/** Every animation that ends, ended. One that repeats forever is part of the look. */
const isStill = () =>
  document
    .getAnimations()
    .every(
      (a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY,
    );

/**
 * Every image, drawn. One that loads only when scrolled to is asked for now:
 * the browser would never start it, and a full-page picture shows it. One that
 * never arrives is left out when the time is up.
 */
async function drawImages(): Promise<void> {
  const images = [...document.images];
  for (const img of images) img.loading = 'eager';
  await Promise.race([
    Promise.all(images.map((img) => img.decode().catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, WAIT_MS)),
  ]);
}

export async function settleForShot(): Promise<void> {
  showHarness(false);
  const wanted = new URLSearchParams(location.search).get('dials');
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
  await frame();
  await until(isStill, STILL_MS);
  await frame();
  document.documentElement.dataset.shotReady = '1';
}
