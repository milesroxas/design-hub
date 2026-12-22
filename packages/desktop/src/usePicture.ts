// The picture of an artboard's whole page. An artboard is its page's window, so one made as
// tall as the page would stretch every part that is as tall as the window: the project's own
// `design-hub screenshot` draws the page past a window that keeps its size.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, words } from './api.ts';

/** What the page was when its picture was asked for. */
type Then = { state: string; unkept: boolean };
export type Picture = Then &
  (
    | { is: 'coming' }
    /** The sizes are the page's own. `page` is the height of a page too tall for the picture. */
    | { is: 'here'; src: string; width: number; height: number; page: number | null }
    | { is: 'failed'; why: string }
  );

async function drawn() {
  const { png, scale, page } = await call('page_picture', { density: devicePixelRatio });
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  return { src: image.src, width: image.naturalWidth / scale, height: image.naturalHeight / scale, page };
}

/**
 * The picture of the page of the artboard `on` names, which goes when that changes. `now` is
 * how the page is at the moment: a picture of it as it was says so.
 */
export function usePicture(on: string, now: Then) {
  const [picture, setPicture] = useState<Picture | null>(null);
  /** The picture asked for last: one that comes after it was closed is let go. */
  const asked = useRef(0);
  const latest = useRef(now);
  latest.current = now;

  const close = useCallback(() => {
    asked.current += 1;
    setPicture(null);
  }, []);
  const take = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    const then = latest.current;
    setPicture({ is: 'coming', ...then });
    const got = await drawn().then(
      (image): Picture => ({ is: 'here', ...image, ...then }),
      (why): Picture => ({ is: 'failed', why: words(why), ...then }),
    );
    if (asked.current === mine) setPicture(got);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page, or another size of it, is another picture
  useEffect(() => close, [on, close]);

  return { picture, old: picture !== null && picture.state !== now.state, take, close };
}
