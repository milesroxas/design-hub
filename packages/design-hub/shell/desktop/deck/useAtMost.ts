// Whether the editor is this narrow now: it has the whole window, or what the
// app's own panels leave of it.
import { useCallback, useSyncExternalStore } from 'react';

export function useAtMost(width: number): boolean {
  const query = `(max-width: ${width}px)`;
  const listen = useCallback(
    (tell: () => void) => {
      const media = matchMedia(query);
      media.addEventListener('change', tell);
      return () => media.removeEventListener('change', tell);
    },
    [query],
  );
  return useSyncExternalStore(listen, () => matchMedia(query).matches);
}
