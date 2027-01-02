// The review UI's one store, and the one way to the API (`call`), which the
// index uses too: who is signed in, this prototype's comments and,
// for Studio, the people. Components read it with useSyncExternalStore and
// call its actions; every call goes to /api/review (server/api.ts), and each
// answer is merged in place, so a write never refetches the list. The list is
// what the server sent for this person: nothing here filters it.
import { useSyncExternalStore } from 'react';
import {
  type Access,
  type Anchor,
  type Audience,
  type Comment,
  clientsOf,
  type Device,
  type Person,
  type PersonKind,
  type Scope,
} from '../../core/review/model';
import type { Carry } from './carry';
import { macOps } from './macs';
import { keepUnsent } from './unsent';
import { afterFailure, signedOutState } from './view';

export type Me = Omit<Person, 'epoch'>;

/** How sign-in mail stands, for Studio: off with no mail key, failing while the last send failed. */
export type MailState = 'off' | 'on' | 'failing';
/** What an add says of the invite: Resend took it, refused it, did not answer, or none was sent. */
export type Mailed = 'sent' | 'refused' | 'down' | 'off';

/**
 * The scope the page judges its own controls in: the client this page is
 * in, as `me` names it. Studio has no client of its own, so its person's
 * `client` cannot stand in. The server answers nothing outside the real
 * scope, so this only decides which buttons show.
 */
export const pageScope = (s: { client: string }): Scope => ({ client: s.client });
/** off: this site has no review store, so the UI stays out of the way. guest: the session ended since the page loaded. */
type Status = 'loading' | 'ready' | 'guest' | 'off';

type State = {
  status: Status;
  me: Me | null;
  /** The client this page is in, from `me`; empty until it loads. */
  client: string;
  comments: Comment[];
  people: Me[] | null;
  /** The project default access length, loaded with the people. */
  access: Access | null;
  /** How sign-in mail stands, loaded with the people. */
  mail: MailState | null;
  /** The Macs the studio hub shows on its people's rows (loadDevices); null until they load, or where none can. */
  devices: Device[] | null;
  /** How many repos each Studio person waits for GitHub access to, by id: the owner's to see (loadWaiting); null until loaded. */
  waiting: Record<string, number> | null;
  /** Each waiting GitHub change in words, for the panel that gives them now: the owner's (loadWaiting). */
  githubChanges: string[];
  /** The live Studio people, by id, whose removal would take GitHub access away: the owner's (loadWaiting). */
  githubGiven: string[];
  /** The studio's GitHub home when it is an org, which a removal leaves (answer 7): the owner's (loadWaiting). */
  githubOrg: string | null;
  error: string | null;
};

class ApiError extends Error {
  status: number;
  problems: string[];
  /** A 503 with Retry-After: the store did not answer, and review is on. */
  retry: boolean;
  /** The answer was not JSON: no review API answered (`vite preview` serves its page instead). */
  notJson = false;
  constructor(status: number, message: string, problems: string[] = [], retry = false) {
    super(message);
    this.status = status;
    this.problems = problems;
    this.retry = retry;
  }
}

const API = `${import.meta.env.BASE_URL}api/review`;

/** For a click handler: the store shows every failure in the panel, so the handler has nothing left to do with one. */
export const act = (pending: Promise<unknown>) => void pending.catch(() => {});

export async function call<T>(
  op: string,
  body?: Record<string, unknown>,
  params: Record<string, string> = {},
): Promise<T> {
  const response = body
    ? await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, ...body }),
        credentials: 'same-origin',
      })
    : await fetch(`${API}?${new URLSearchParams({ op, ...params })}`, { credentials: 'same-origin' });
  const json = (await response.json().catch(() => null)) as
    | ({ error?: string; problems?: string[] } & T)
    | null;
  if (response.status === 503 && response.headers.has('retry-after'))
    throw new ApiError(503, 'The review store did not answer. Reload in a minute.', [], true);
  if (!json) {
    const error = new ApiError(
      response.status,
      `The review API did not answer with JSON (${response.status}).`,
    );
    error.notJson = true;
    throw error;
  }
  if (!response.ok)
    throw new ApiError(response.status, json.error ?? `Request failed (${response.status}).`, json.problems);
  return json;
}

/** `call` through the Mac app, which answers for the studio (carry.ts). */
const carriedBy =
  (carry: Carry, prototype: string): typeof call =>
  async <T>(op: string, body?: Record<string, unknown>, params: Record<string, string> = {}) => {
    const done = await carry(prototype, { op, ...params, ...body });
    if (!done.ok) throw new ApiError(400, done.error);
    return done as T;
  };

/**
 * 503 is a site without a review store; 404 is a static preview with no API at all. A 503 with
 * Retry-After is a store that did not answer: review stays on and shows the error.
 */
const isOff = (error: unknown) =>
  error instanceof ApiError && !error.retry && (error.status === 503 || error.status === 404);

/**
 * Signed out: a 401, whether the review API sent it in JSON or the gate in
 * front of it sent its plain text. Read by status, never by body.
 */
export const signedOut = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * No review API at all: none set up (`isOff`), or an answer that is not the
 * API's (a static preview's page). The gate's text 401 is not one: it is a
 * session that ended (`signedOut`).
 */
export const noApi = (error: unknown) =>
  isOff(error) || (error instanceof ApiError && error.notJson && !signedOut(error));

/**
 * `client` is the studio hub's: the client whose people a section manages,
 * sent with every people op, which the studio's own host checks. None on a
 * client's host, whose API never reads it, and none for the studio's own people.
 * `carry` is the Mac app's: every call goes through it, to the studio.
 */
export function createReviewStore(prototype: string, client?: string, carry: Carry | null = null) {
  const ask = carry ? carriedBy(carry, prototype) : call;
  const at: Record<string, string> = client ? { client } : {};
  let state: State = {
    status: 'loading',
    me: null,
    client: '',
    comments: [],
    people: null,
    access: null,
    mail: null,
    devices: null,
    waiting: null,
    githubChanges: [],
    githubGiven: [],
    githubOrg: null,
    error: null,
  };
  const listeners = new Set<() => void>();
  /** Counts loads, so an answer to an older one (Client view turned on and off fast) is dropped. */
  let loads = 0;
  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const merge = (c: Comment) => {
    const at = state.comments.findIndex((x) => x.id === c.id);
    set({
      comments: at < 0 ? [...state.comments, c] : state.comments.map((x) => (x.id === c.id ? c : x)),
      error: null,
    });
    return c;
  };
  const mergePerson = (p: Me) => {
    if (state.people)
      set({
        people: state.people.some((x) => x.id === p.id)
          ? state.people.map((x) => (x.id === p.id ? p : x))
          : [...state.people, p],
      });
    return p;
  };
  // Every action reports its failure in the store, and rethrows so the caller keeps the user's input.
  // A 401 signs the panel out, as a load that meets one does (afterFailure).
  const attempt = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      set(afterFailure(error instanceof ApiError ? error : { message: String((error as Error).message) }));
      throw error;
    }
  };
  /**
   * A new comment or a reply: met by a 401, its words are kept in this tab,
   * with who wrote them and the page, for after a reload (unsent.ts). Who is
   * read now: the 401 signs the store out before the send settles.
   */
  const sending = <T>(thread: string | null, body: string, pending: Promise<T>) => {
    const person = state.me?.id ?? null;
    return pending.catch((error: unknown) => {
      if (person && signedOut(error)) keepUnsent({ person, path: location.pathname, thread, body });
      throw error;
    });
  };
  /**
   * A command that answers with a person and their link: merges the person,
   * resolves to the whole URL. A client's host answers a path at its root; the
   * studio's own host answers the whole link, on the host it signs in on.
   */
  const linkOf = (pending: Promise<{ person: Me; link: string }>) =>
    attempt(async () => {
      const r = await pending;
      mergePerson(r.person);
      return new URL(r.link, location.origin).href;
    });

  const macs = macOps({
    call: ask,
    devices: () => state.devices,
    setDevices: (devices) => set({ devices }),
    setWaiting: (github) => set(github),
    waitingLoaded: () => state.waiting !== null,
    onSignedOut: () => set(signedOutState()),
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => state,

    /** Who is signed in and the comments; `viewAs: 'client'` is Studio's Client view, which the server applies. */
    async load(viewAs?: PersonKind) {
      const n = ++loads;
      try {
        const { person, client = '' } = await ask<{ person: Me | null; client?: string }>('me');
        if (n !== loads) return;
        if (!person) return set({ status: 'guest', me: null });
        // A site older than this shell sends no `clients`: Studio's reads as every client, as a stored profile does.
        const me = { ...person, clients: clientsOf(person.kind, person.clients) };
        const params = { prototype, ...(viewAs ? { viewAs } : {}) };
        const { comments } = await ask<{ comments: Comment[] }>('comments', undefined, params);
        if (n !== loads) return;
        set({ status: 'ready', me, client, comments, error: null });
      } catch (error) {
        if (n !== loads) return;
        if (signedOut(error)) set(signedOutState());
        else if (isOff(error)) set({ status: 'off' });
        else set({ status: 'ready', error: String((error as Error).message) });
      }
    },

    /** A new thread; `audience` is Studio's choice, and the server sets a Client's whatever is sent. */
    add: (body: string, anchor: Anchor, states: string[], audience: Audience | null) =>
      sending(
        null,
        body,
        attempt(async () =>
          merge(
            (
              await ask<{ comment: Comment }>('comment.add', {
                body,
                anchor,
                states,
                ...(audience ? { audience } : {}),
              })
            ).comment,
          ),
        ),
      ),
    reply: (thread: string, body: string) =>
      sending(
        thread,
        body,
        attempt(async () =>
          merge((await ask<{ comment: Comment }>('comment.reply', { prototype, thread, body })).comment),
        ),
      ),
    edit: (id: string, body: string) =>
      attempt(async () =>
        merge((await ask<{ comment: Comment }>('comment.edit', { prototype, id, body })).comment),
      ),
    resolve: (id: string, resolved: boolean) =>
      attempt(async () =>
        merge((await ask<{ comment: Comment }>('comment.resolve', { prototype, id, resolved })).comment),
      ),
    triage: (id: string, triage: { kind: string | null; state: string | null }, states: string[]) =>
      attempt(async () =>
        merge((await ask<{ comment: Comment }>('comment.triage', { prototype, id, triage, states })).comment),
      ),
    remove: (id: string) =>
      attempt(async () => {
        const { removed } = await ask<{ removed: string[] }>('comment.remove', { prototype, id });
        set({ comments: state.comments.filter((c) => !removed.includes(c.id)) });
      }),

    loadPeople: () =>
      attempt(async () => {
        const [{ people }, { access, mail }] = await Promise.all([
          ask<{ people: Me[] }>('people', undefined, at),
          ask<{ access: Access; mail: MailState | null }>('access', undefined, at),
        ]);
        set({ people, access, mail });
      }),
    /**
     * A new person; `access` null takes the default for their kind, `email`
     * null is links only, `mail` false sends them no invite. Resolves to their
     * link and what became of the invite, which also says how mail stands now.
     * The server names their team: the studio's for Studio, the client's for a Client.
     */
    addPerson: async (
      name: string,
      kind: PersonKind,
      access: Access | null,
      email: string | null,
      mail: boolean,
      github: string | null = null,
    ) => {
      const pending = ask<{ person: Me; link: string; mailed: Mailed }>('people.add', {
        name,
        kind,
        ...(access ? { access } : {}),
        ...(email ? { email, mail } : {}),
        ...(github ? { github } : {}),
        ...at,
      });
      const href = await linkOf(pending);
      const { mailed } = await pending;
      if (mailed !== 'off' && state.mail !== 'off') set({ mail: mailed === 'sent' ? 'on' : 'failing' });
      return { href, mailed };
    },
    /** Another one-time link, for another device. */
    newLink: (id: string) => linkOf(ask('people.link', { id, ...at })),
    /** Ends every session and unused link; resolves to the one new link. */
    signOut: (id: string) => linkOf(ask('people.signOut', { id, ...at })),
    setAccess: (id: string, access: Access) =>
      attempt(async () =>
        mergePerson((await ask<{ person: Me }>('people.access', { id, access, ...at })).person),
      ),
    /** Sets or changes the address they sign in with by email; null clears it, links only. */
    setEmail: (id: string, email: string | null) =>
      attempt(async () =>
        mergePerson((await ask<{ person: Me }>('people.email', { id, email, ...at })).person),
      ),
    /** The owner's: sets, changes or clears a Studio person's GitHub username, then reads what waits again. */
    setGithub: (id: string, github: string | null) =>
      attempt(async () => {
        mergePerson((await ask<{ person: Me }>('people.github', { id, github, ...at })).person);
        await macs.loadWaiting();
      }),
    /** Revokes them; on the owner's page, reads what waits on GitHub again, so their row shows what will be taken away. */
    revoke: (id: string) =>
      attempt(async () => {
        mergePerson((await ask<{ person: Me }>('people.revoke', { id, ...at })).person);
        await macs.reloadWaiting();
      }),
    clearError: () => set({ error: null }),

    /** The studio hub's Macs (macs.ts): `loadDevices(everyone)`, again as last asked with no argument; `removeDevice(id)`. */
    loadDevices: macs.load,
    removeDevice: macs.remove,
    /** The owner's: how many repos each Studio person waits for GitHub access to (macs.ts). */
    loadWaiting: macs.loadWaiting,
  };
}

export type ReviewStore = ReturnType<typeof createReviewStore>;

export const useReviewState = (store: ReviewStore) =>
  useSyncExternalStore(store.subscribe, store.get, store.get);
