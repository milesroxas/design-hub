// What the list shows of the projects: one studio's, and which of them are open in it. Going to a
// project shows its studio and opens it, and one that is open stays so until the person closes it: the
// rows under the pointer never move because of where they went.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Known, Studio } from './api.ts';
import { studioOf } from './library.ts';

export function useTree(known: readonly Known[] | null, studios: readonly Studio[], folder: string | null) {
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  /** The parts that show all they have. */
  const [whole, setWhole] = useState<Record<string, boolean>>({});
  const at = known?.find((k) => k.folder === folder);
  const its = studioOf(at, studios)?.id;
  useEffect(() => {
    if (its) setPicked(its);
  }, [its]);
  useEffect(() => {
    if (folder) setOpen((had) => ({ [folder]: true, ...had }));
  }, [folder]);
  /** Show the studio of the first project that is so. */
  const show = useCallback(
    (is: (k: Known) => boolean) => {
      const to = studioOf(known?.find(is), studios);
      if (to) setPicked(to.id);
    },
    [known, studios],
  );
  const studio = studios.find((s) => s.id === picked) ?? studios[0];
  return useMemo(
    () => ({
      studio,
      /** The project the person is in, or looks at. */
      at,
      open,
      whole,
      show,
      pick: setPicked,
      fold: (folder: string, to: boolean) => setOpen((had) => ({ ...had, [folder]: to })),
      unfold: (part: string, to: boolean) => setWhole((had) => ({ ...had, [part]: to })),
    }),
    [studio, at, open, whole, show],
  );
}
export type Tree = ReturnType<typeof useTree>;
