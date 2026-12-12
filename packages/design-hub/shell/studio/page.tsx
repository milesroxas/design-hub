// What the client hub and the studio hub share: who is signed in with the
// one list the page shows, loaded together, and the page around it (the
// sidebar docked to its left, who is signed in at its foot, the page's head
// and its body).
import { type ReactNode, useEffect, useState } from 'react';
import type { Brand } from '../../core/review/brand';
import type { Role } from '../../core/review/model';
import { call, type Me } from '../review/client';

/**
 * A hub's data: loading, failed (signed out, or anything else), or ready
 * with who is signed in, their role on the studio (null for a Client, or
 * from a site older than roles), the studio's name (null from a site older
 * than it), its brand (its name and logo, for the sidebar's top; null from
 * a site older than it) and the list.
 */
export type HubLoaded<T extends object> =
  | { status: 'loading' }
  | { status: 'error'; signedOut: boolean }
  | ({
      status: 'ready';
      me: Me | null;
      role: Role | null;
      studioName: string | null;
      brand: Brand | null;
    } & T);

/**
 * Who is signed in and their role, and the answer to `op`, the page's one list.
 * A new `tick` reads both again, the page keeping what it shows until the answer comes.
 */
export function useHubData<T extends object>(op: string, tick = 0): HubLoaded<T> {
  const [loaded, setLoaded] = useState<HubLoaded<T>>({ status: 'loading' });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new tick asks for a new read
  useEffect(() => {
    let current = true;
    Promise.all([
      call<{ person: Me | null; role?: Role | null; studioName?: string | null; brand?: Brand | null }>('me'),
      call<T>(op),
    ]).then(
      ([{ person, role = null, studioName = null, brand = null }, data]) =>
        current && setLoaded({ status: 'ready', me: person, role, studioName, brand, ...data }),
      // By status, not body: the review API's 401 is JSON, the gate's in front of it is text.
      // A read again that fails (a rename's) keeps what the page shows, unless the session ended.
      (error: { status?: number }) =>
        current &&
        setLoaded((was) =>
          was.status === 'ready' && error.status !== 401
            ? was
            : { status: 'error', signedOut: error.status === 401 },
        ),
    );
    return () => {
      current = false;
    };
  }, [op, tick]);
  return loaded;
}

/**
 * The page, in the shape of an app shell: the sidebar (who is signed in sits
 * at its foot) on the frame, and beside it one inset panel whose bar holds the
 * page's title and its one action, over the body, which scrolls on its own.
 */
export function HubPage({
  sidebar,
  title,
  action,
  inert,
  children,
}: {
  sidebar: ReactNode;
  title: string;
  action?: ReactNode;
  /** The page under a home on a phone: out of reach while the sidebar's tab bar stays live. */
  inert?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="index-frame">
      {sidebar}
      <main className="hub" inert={inert}>
        <header className="hub-head shell-bar">
          <h1>{title}</h1>
          {action ? <div className="hub-head-action">{action}</div> : null}
        </header>
        <div className="hub-body shell-scroll">{children}</div>
      </main>
    </div>
  );
}

/** Whether any of the texts holds the query, already trimmed and lowercased. */
export const hit = (q: string, ...texts: string[]) => texts.some((t) => t.toLowerCase().includes(q));

/** A search that leaves nothing, in the index's words. */
export function NoMatch({ query }: { query: string }) {
  return (
    <p className="hub-none" role="status">
      Nothing here matches “{query.trim()}”.
    </p>
  );
}
