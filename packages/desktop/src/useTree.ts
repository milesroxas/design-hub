// What the list shows of the projects: one studio's, or those in none, and which of them are open in it. Going to a
// project shows its studio and opens it, and one that is open stays so until the person closes it: the
// rows under the pointer never move because of where they went.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Known, Studio } from './api.ts';
import { LEFT, studioOf } from './library.ts';

export function useTree(known: readonly Known[] | null, studios: readonly Studio[], folder: string | null) {
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  /** The parts that show all they have. */
  const [whole, setWhole] = useState<Record<string, boolean>>({});
  const at = known?.find((k) => k.folder === folder);
  const its = at && (studioOf(at, studios) ?? LEFT).id;
  useEffect(() => {
    if (its) setPicked(its);
  }, [its]);
  useEffect(() => {
    if (folder) setOpen((had) => ({ [folder]: true, ...had }));
  }, [folder]);
  /** Show the part with a project that is so: the one that shows, when it has one. */
  const show = useCallback(
    (is: (k: Known) => boolean) => {
      const parts = (known ?? []).filter(is).map((k) => (studioOf(k, studios) ?? LEFT).id);
      setPicked((had) => (had !== null && parts.includes(had) ? had : (parts[0] ?? had)));
    },
    [known, studios],
  );
  /** Whether any project is in no studio. */
  const left = known?.some((k) => !studioOf(k, studios)) ?? false;
  const studio =
    picked === LEFT.id && left ? undefined : (studios.find((s) => s.id === picked) ?? studios[0]);
  return useMemo(
    () => ({
      /** The studio that shows, or none: the projects that are in none. */
      studio,
      left,
      /** The project the person is in, or looks at. */
      at,
      open,
      whole,
      show,
      pick: setPicked,
      fold: (folder: string, to: boolean) => setOpen((had) => ({ ...had, [folder]: to })),
      unfold: (part: string, to: boolean) => setWhole((had) => ({ ...had, [part]: to })),
    }),
    [studio, left, at, open, whole, show],
  );
}
export type Tree = ReturnType<typeof useTree>;
