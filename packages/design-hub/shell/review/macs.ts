// The studio hub's Macs, as its people's rows show them: loaded, and one
// removed. Pure of the page (the store hands in its call and its state), so
// node:test runs it.
import type { Device } from '../../core/review/model.ts';

type Call = <T>(op: string, body?: Record<string, unknown>, params?: Record<string, string>) => Promise<T>;
/** What a failure was, by status: the store's errors carry one. */
type Failure = { status?: number };

/** What the owner's page knows of the studio's GitHub changes (loadWaiting). */
export type GithubWaits = {
  waiting: Record<string, number>;
  githubChanges: string[];
  githubGiven: string[];
  githubOrg: string | null;
};
const NONE: GithubWaits = { waiting: {}, githubChanges: [], githubGiven: [], githubOrg: null };

export function macOps({
  call,
  devices,
  setDevices,
  setWaiting,
  waitingLoaded,
  onSignedOut,
}: {
  call: Call;
  devices: () => Device[] | null;
  setDevices: (devices: Device[] | null) => void;
  setWaiting: (github: GithubWaits) => void;
  /** Whether this page loaded what waits on GitHub: only the owner's does. */
  waitingLoaded: () => boolean;
  /** A 401: the session ended, and the panel signs out. */
  onSignedOut: () => void;
}) {
  /** Whose Macs were asked for last, so Try again and a reload ask the same. */
  let everyone = false;
  /**
   * The Macs Studio people's rows show: every person's for the owner
   * (`all`), else the asker's own; absent, as last asked. A site older than
   * Macs, or a load that fails, shows none: the rows are as they were.
   */
  const load = async (all = everyone) => {
    everyone = all;
    try {
      const answer = await call<{ devices: Device[] }>('devices.list', undefined, all ? { person: '*' } : {});
      setDevices(answer.devices);
    } catch (error) {
      if ((error as Failure).status === 401) onSignedOut();
      else setDevices(devices() ?? []);
    }
  };
  /**
   * Removes one Mac; it leaves the list once the site removed it. A 404 is
   * a Mac the site no longer knows (removed elsewhere, or never this
   * person's to see): the list is loaded again, so it shows what is true.
   * Any other failure is the caller's to show, beside its question.
   */
  const remove = async (id: string) => {
    try {
      await call('devices.revoke', { id });
    } catch (error) {
      const status = (error as Failure).status;
      if (status === 401) onSignedOut();
      if (status !== 404) throw error;
      return load();
    }
    setDevices(devices()?.filter((d) => d.id !== id) ?? null);
  };
  /**
   * How many GitHub changes wait for each Studio person, by id (M6), each
   * waiting change in words, who a removal would take access from, and the
   * home's org: the owner's alone to ask. A load that fails, or a site
   * older than it, shows none: the rows are as they were.
   */
  const loadWaiting = async () => {
    try {
      const answer = await call<{
        waiting?: Record<string, number>;
        changes?: string[];
        given?: string[];
        org?: string | null;
      }>('github.waiting');
      setWaiting({
        waiting: answer.waiting ?? {},
        githubChanges: answer.changes ?? [],
        githubGiven: answer.given ?? [],
        githubOrg: answer.org ?? null,
      });
    } catch (error) {
      if ((error as Failure).status === 401) onSignedOut();
      else setWaiting(NONE);
    }
  };
  /**
   * After a person changes (removed from the studio, a username changed):
   * what waits on GitHub, read again where this page reads it, so each row
   * shows what will really be given or taken away. Nothing elsewhere.
   */
  const reloadWaiting = () => (waitingLoaded() ? loadWaiting() : Promise.resolve());
  return { load, remove, loadWaiting, reloadWaiting };
}
