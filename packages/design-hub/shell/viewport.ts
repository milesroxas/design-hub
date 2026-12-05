// A layer that takes the whole screen on a phone (the peek, the command menu,
// adding a person) sizes itself to the part of the screen the person can see.
// iOS never resizes the layout viewport for the keyboard, only the visual one,
// so a layer fixed to the whole screen ends up with its lower half behind the
// keys. Android resizes the layout itself (interactive-widget in the pages'
// viewport tag), where these values match the layout's.
import { type RefObject, useEffect, useSyncExternalStore } from 'react';

/** The shell's phone line: the same width as index.css and hub.css. Layout, so width is the right test. */
const PHONE = '(max-width: 640px)';

const subscribePhone = (fn: () => void) => {
  const q = matchMedia(PHONE);
  q.addEventListener('change', fn);
  return () => q.removeEventListener('change', fn);
};
export const isPhone = () => matchMedia(PHONE).matches;
export const usePhone = () => useSyncExternalStore(subscribePhone, isPhone);

const FIELD = 'input, textarea, select';

/**
 * Writes the visible area's top and height onto the layer (--vv-top,
 * --vv-height) while it is active, and keeps the focused field in view as the
 * keyboard rises. Under a pinch zoom it writes nothing, so the layer keeps the
 * whole screen and zooms with the page instead of shrinking to the zoomed area.
 */
export function useVisibleArea(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!active || !vv || !el) return;
    const clear = () => {
      el.style.removeProperty('--vv-top');
      el.style.removeProperty('--vv-height');
    };
    const sync = () => {
      if (Math.abs(vv.scale - 1) > 0.01) return clear();
      el.style.setProperty('--vv-top', `${vv.offsetTop}px`);
      el.style.setProperty('--vv-height', `${vv.height}px`);
    };
    const onResize = () => {
      sync();
      const at = document.activeElement;
      if (at instanceof HTMLElement && el.contains(at) && at.matches(FIELD))
        at.scrollIntoView({ block: 'nearest' });
    };
    sync();
    vv.addEventListener('resize', onResize);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', sync);
      clear();
    };
  }, [ref, active]);
}
