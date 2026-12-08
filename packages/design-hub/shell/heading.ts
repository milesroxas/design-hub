import { useEffect, useState } from 'react';

/**
 * The id of the heading the reader is in, among those `selector` finds when
 * the page mounts: the last one above the top third of the viewport.
 * Captured, so a panel's own scroll counts as well as the page's (under
 * 1024px the page scrolls).
 */
export function useCurrentHeading(selector: string): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const heads = Array.from(document.querySelectorAll<HTMLElement>(selector));
    if (!heads.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = innerHeight / 3;
      let found: string | null = null;
      for (const h of heads) {
        if (h.getBoundingClientRect().top <= line) found = h.id;
        else break;
      }
      setCurrent(found);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [selector]);
  return current;
}
