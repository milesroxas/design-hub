// The newest Design Hub on npm, for the build line at the sidebar's foot. It
// is read only for the studio's owner, the one person who can move the studio
// to it (`design-hub studio deploy` runs from the studio folder on their Mac),
// so no one else's page asks npm anything.
import { useEffect, useState } from 'react';

const LATEST = 'https://registry.npmjs.org/@milesroxas/design-hub/latest';

/** What the owner says to Claude to move the studio to the newest release, from the Guide. */
export const UPDATE_PROMPT = 'Update my studio to the newest Design Hub.';

/** The same, from a page on one of the studio's sites: it names the site, so Claude finds the studio from it. */
export const updatePromptFor = (host: string, latest: string): string =>
  `Update the studio behind ${host} to Design Hub ${latest}.`;

const parts = (version: string) =>
  version
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);

/** Whether `have` is older than `latest`, by major, minor and patch; a pre-release counts as its release. */
export function isBehind(have: string, latest: string): boolean {
  const a = parts(have);
  const b = parts(latest);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

/** The newest release's version once npm answers, when `enabled`; null before, on a failure, or when not enabled. */
export function useLatestRelease(enabled: boolean): string | null {
  const [latest, setLatest] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    fetch(LATEST)
      .then((r) => (r.ok ? (r.json() as Promise<{ version?: unknown }>) : null))
      .then((body) => {
        if (current && typeof body?.version === 'string') setLatest(body.version);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [enabled]);
  return latest;
}
