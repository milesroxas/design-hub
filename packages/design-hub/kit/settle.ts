// What a page waits for before a picture of it is taken: `design-hub export`
// (Artboard.tsx) and `design-hub screenshot` (shell/desktop/shot.ts) both do.

/** How long an image may take to arrive before the picture goes on without it. */
const IMAGES_MS = 5000;

export async function frames(n: number): Promise<void> {
  for (let left = n; left > 0; left--) await new Promise((resolve) => requestAnimationFrame(resolve));
}

/**
 * Every image, drawn. One that loads only when scrolled to is asked for now:
 * the browser would never start it, and a picture past the window shows it.
 * One that never arrives is left out when the time is up.
 */
export async function drawImages(): Promise<void> {
  const images = [...document.images];
  for (const img of images) img.loading = 'eager';
  await Promise.race([
    Promise.all(images.map((img) => img.decode().catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, IMAGES_MS)),
  ]);
}
