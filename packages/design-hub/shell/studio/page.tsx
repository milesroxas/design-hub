// What the client hub and the studio hub share: who is signed in with the
// one list the page shows, loaded together, and the page around it (its
// head, its body, and who is signed in at the foot).
import { type ReactNode, useEffect, useState } from 'react';
import { call, type Me } from '../review/client';

/** A hub's data: loading, failed (signed out, or anything else), or ready with who is signed in and the list. */
export type HubLoaded<T extends object> =
  | { status: 'loading' }
  | { status: 'error'; signedOut: boolean }
  | ({ status: 'ready'; me: Me | null } & T);

/** Who is signed in, and the answer to `op`, the page's one list. */
export function useHubData<T extends object>(op: string): HubLoaded<T> {
  const [loaded, setLoaded] = useState<HubLoaded<T>>({ status: 'loading' });
  useEffect(() => {
    let current = true;
    Promise.all([call<{ person: Me | null }>('me'), call<T>(op)]).then(
      ([{ person }, data]) => current && setLoaded({ status: 'ready', me: person, ...data }),
      // By status, not body: the review API's 401 is JSON, the gate's in front of it is text.
      (error: { status?: number }) =>
        current && setLoaded({ status: 'error', signedOut: error.status === 401 }),
    );
    return () => {
      current = false;
    };
  }, [op]);
  return loaded;
}

/** The page: its title and voice, its body, and who is signed in once that is known. */
export function HubPage({
  title,
  voice,
  me,
  children,
}: {
  title: string;
  voice: string;
  me: Me | null;
  children: ReactNode;
}) {
  return (
    <main className="hub">
      <header className="hub-head">
        <h1>{title}</h1>
        <p className="hub-voice">{voice}</p>
      </header>
      {children}
      {me ? (
        <footer className="hub-foot">
          Signed in as {me.name}, {me.team}
        </footer>
      ) : null}
    </main>
  );
}
