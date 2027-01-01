// Which Design Hub each project on this Mac has, and each studio the person owns, beside the newest
// on npm: what is behind, and moving the projects to it. A studio is moved in its own dialog (Steps.tsx).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, type Known, words } from './api.ts';
import { isBehind } from './contract.ts';
import { due } from './updates.ts';
import type { Library } from './useLibrary.ts';

export function useHubs({ known, studios, readKnown }: Library) {
  const [newest, setNewest] = useState<string | null>(null);
  /** The project that is being updated. */
  const [at, setAt] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const now = useRef({ last: Number.NEGATIVE_INFINITY, busy: false });

  useEffect(() => {
    const look = () => {
      if (!due(now.current.last, Date.now())) return;
      now.current.last = Date.now();
      // With no answer from npm, nothing is said to be behind.
      call('newest_hub').then(setNewest, () => null);
    };
    look();
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, []);

  const [late, old] = useMemo(() => {
    const behind = ({ version }: { version: string | null }) =>
      newest !== null && version !== null && isBehind(version, newest);
    return [studios.filter(behind), (known ?? []).filter(behind)];
  }, [newest, studios, known]);

  /** One after the other: each is an install of its own. One that fails does not stop the rest. */
  const update = useCallback(
    async (projects: readonly Known[]) => {
      if (now.current.busy) return;
      now.current.busy = true;
      setFailed({});
      for (const { folder } of projects) {
        setAt(folder);
        await call('upgrade_project', { folder }).catch((why) =>
          setFailed((had) => ({ ...had, [folder]: why?.message ?? words(why) })),
        );
        await readKnown();
      }
      setAt(null);
      now.current.busy = false;
    },
    [readKnown],
  );
  return { newest, studios: late, projects: old, behind: late.length + old.length, at, failed, update };
}
export type Hubs = ReturnType<typeof useHubs>;
