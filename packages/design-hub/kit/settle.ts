// What a page waits for before a picture of it is taken: `design-hub export`
// (Artboard.tsx) and `design-hub screenshot` (shell/desktop/shot.ts) both do.

/** How long an image, a video or a framed page may take to arrive before the picture goes on without it. */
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

/** How far in a video's still is taken: its first frame is often black. */
const STILL_AT = 1;

/** One video held on a frame, as a picture of it. Null when it has none to show. */
async function stillOf(video: HTMLVideoElement): Promise<HTMLImageElement | null> {
  video.preload = 'auto';
  video.muted = true;
  const seeked = new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
  if (video.readyState < HTMLMediaElement.HAVE_METADATA)
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', reject, { once: true });
    });
  video.currentTime = Math.min(STILL_AT, video.duration / 2);
  await seeked;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  const still = new Image();
  still.src = canvas.toDataURL('image/png');
  return still;
}

/**
 * Every video as a still, in its place: its poster when it has one, else a
 * frame of it. For a page that is written to a file and never used again,
 * since a file cannot play one and print leaves its frame out.
 */
export async function stillVideos(): Promise<void> {
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), IMAGES_MS));
  await Promise.all(
    [...document.querySelectorAll('video')].map(async (video) => {
      const poster = Object.assign(new Image(), { src: video.poster });
      const still = video.poster ? poster : await Promise.race([stillOf(video).catch(() => null), late]);
      if (!still) return;
      still.className = video.className;
      still.alt = video.getAttribute('aria-label') ?? '';
      video.replaceWith(still);
    }),
  );
}

/** Every page shown inside this one, loaded, or given up on when the time is up. */
export async function loadFrames(): Promise<void> {
  await Promise.race([
    Promise.all(
      [...document.querySelectorAll('iframe')].map(async (frame) => {
        const inside = frame.contentDocument;
        if (inside?.readyState === 'complete' && inside.URL !== 'about:blank') return;
        await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, IMAGES_MS)),
  ]);
}
