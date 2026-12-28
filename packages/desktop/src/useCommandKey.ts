// ⌘ and one key, wherever the person is in the window.

import { useEffect, useRef } from 'react';

export function useCommandKey(key: string, does: () => void) {
  const latest = useRef(does);
  latest.current = does;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== key || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      latest.current();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [key]);
}
