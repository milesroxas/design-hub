// What the review layer shows. Pure, so node:test runs it: no React, no DOM
// beyond the Element type a draft points at.

// A .ts path, so node:test runs this file as it is.
import { NOT_VALID } from '../../core/review/model.ts';

/**
 * A new comment being placed: the element it is about and where on it, as
 * fractions of its box, or neither for the whole page. `body` is words given
 * back after a reload (unsent.ts), which its box starts with, once.
 */
export type Draft = { target: Element | null; offset: { x: number; y: number } | null; body?: string };

/** Which threads Studio lists: every one, or one audience. Matches core's Audience values. */
export type Filter = 'all' | 'internal' | 'client';

/** The one card on screen: a thread (`body`: a reply given back after a reload, once), a comment being written, or the people. */
export type Card =
  | { type: 'thread'; id: string; body?: string }
  | { type: 'draft'; draft: Draft }
  | { type: 'people' };

/**
 * One value, so a transition (start, open a pin, close, hide) changes every
 * field it touches at once and no two fields can disagree. `commenting` is
 * comment mode: pins on the page and a click anywhere starts a comment. Off,
 * the page carries only the button. `hidden` tucks even the button into the
 * screen's edge. `filter` narrows Studio's list by audience, in memory like
 * `resolved`. `clientView` is Studio looking as a Client does: the list is
 * fetched as a Client's and Studio's controls step aside. `hidden` and
 * `clientView` outlive the page (kit/prefs.ts).
 */
export type View = {
  hidden: boolean;
  commenting: boolean;
  card: Card | null;
  resolved: boolean;
  filter: Filter;
  clientView: boolean;
};

export type ViewAction =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'open'; id: string; body?: string }
  | { type: 'draft'; draft: Draft }
  | { type: 'people' }
  | { type: 'close' }
  | { type: 'escape' }
  | { type: 'resolved' }
  | { type: 'hide' }
  | { type: 'show' }
  | { type: 'filter'; filter: Filter }
  | { type: 'clientView'; on: boolean };

export const initialView = (hidden: boolean, clientView = false): View => ({
  hidden,
  commenting: false,
  card: null,
  resolved: false,
  filter: 'all',
  clientView,
});

export function view(state: View, action: ViewAction): View {
  switch (action.type) {
    case 'start':
      return { ...state, hidden: false, commenting: true };
    case 'stop':
      return { ...state, commenting: false, card: null };
    // A link to a comment opens its thread even when comments are hidden: the link is the request to see it.
    case 'open':
      return {
        ...state,
        hidden: false,
        commenting: true,
        card: { type: 'thread', id: action.id, ...(action.body ? { body: action.body } : {}) },
      };
    case 'draft':
      return { ...state, card: { type: 'draft', draft: action.draft } };
    case 'people':
      return { ...state, commenting: true, card: state.card?.type === 'people' ? null : { type: 'people' } };
    case 'close':
      return { ...state, card: null };
    // Esc steps back one level: the card first, then comment mode.
    case 'escape':
      return state.card ? { ...state, card: null } : { ...state, commenting: false };
    case 'resolved':
      return { ...state, resolved: !state.resolved };
    case 'hide':
      return { ...state, hidden: true, commenting: false, card: null };
    case 'show':
      return { ...state, hidden: false };
    case 'filter':
      return { ...state, filter: action.filter };
    // The other view holds other threads: the card closes, and the filter goes back to all, as a Client has none.
    case 'clientView':
      return { ...state, clientView: action.on, filter: 'all', card: null };
  }
}

/**
 * How the layer looks to this person. `studio` is whether the policy gives
 * them Studio's view. As Studio: audience marks, the filter and the choice on
 * a new thread. In Client view, Studio sees none of that, as a Client does.
 */
export function lensOf(studio: boolean, v: Pick<View, 'clientView'>) {
  return { asStudio: studio && !v.clientView, clientView: studio && v.clientView };
}

const FILTER_NOTE = { internal: 'Internal only', client: 'Client-facing only' } as const;

/**
 * What the bar says while the filter narrows the list, so Studio never
 * forgets a thread is out of sight; null with All, and in Client view, which
 * has no filter.
 */
export function filterNote(v: Pick<View, 'filter' | 'clientView'>): string | null {
  return v.clientView || v.filter === 'all' ? null : FILTER_NOTE[v.filter];
}

/** The threads the filter lets through; in Client view, the list is already a Client's. */
export function filtered<T extends { audience: string }>(
  roots: T[],
  v: Pick<View, 'filter' | 'clientView'>,
): T[] {
  if (v.clientView || v.filter === 'all') return roots;
  return roots.filter((c) => c.audience === v.filter);
}

type Thread = { id: string; status: 'open' | 'resolved' };

/** The threads comment mode steps through: the open ones, the resolved too when shown, and always the open card's, so resolving it never pulls the card away. */
export const roundOf = <T extends Thread>(roots: T[], resolved: boolean, current: string | null): T[] =>
  roots.filter((c) => c.status === 'open' || resolved || c.id === current);

/** The thread `by` steps from `id` in the round, wrapping at both ends. */
export function stepFrom<T extends Thread>(round: T[], id: string, by: number): T | undefined {
  const at = round.findIndex((c) => c.id === id);
  return round[(at + by + round.length) % round.length];
}

/** The reply given back to the open thread's box, when one was (unsent.ts). */
export const replyOf = (card: Card | null): string | undefined =>
  card?.type === 'thread' ? card.body : undefined;

/** The thread the card shows, when it shows one. */
export const threadOf = (card: Card | null): string | null => (card?.type === 'thread' ? card.id : null);

/** The comment being placed, when the card is one. */
export const draftOf = (card: Card | null): Draft | null => (card?.type === 'draft' ? card.draft : null);

/** Where the bar's arrows go: on from the open thread, or in from an end when none is open. */
export function stepTarget<T extends Thread>(round: T[], current: string | null, by: number): T | undefined {
  if (current && round.some((c) => c.id === current)) return stepFrom(round, current, by);
  return by > 0 ? round[0] : round.at(-1);
}

/** What a new comment is about: a spot on the page, or the page as a whole. */
export type Scope = 'pin' | 'page';

/** The bar's toggle reads the card: a draft with no element is a page comment, anything else is pinning. */
export const scopeOf = (card: Card | null): Scope => {
  const d = draftOf(card);
  return d && !d.target ? 'page' : 'pin';
};

/**
 * The store once the session has ended: signed out, with nothing of the
 * person's left in it. A load and an action that meet a 401 both set it, so
 * the panel shows the same signed-out card whichever found out first.
 */
export const signedOutState = () => ({
  status: 'guest' as const,
  me: null,
  comments: [] as never[],
  people: null,
  error: null,
});

/** A failed call, as the store reads it. `status` is absent when no answer came back at all. */
export type Failure = { status?: number; message: string; problems?: string[] };

/**
 * How long the address check ignores a pointer press after it opens. The
 * check opens where Create link was, so the second press of a double press
 * would land on Send link and mail the link before the address was read.
 * Longer than a slow double click.
 */
export const CHECK_SETTLE_MS = 600;

/** Whether a press at `at` counts on an address check that opened at `openedAt` (both in ms, one clock). */
export const checkSettled = (openedAt: number, at: number) => at - openedAt >= CHECK_SETTLE_MS;

/**
 * What an action's failure leaves in the store. A 401 is the session that
 * ended, whether the review API sent it in JSON or the gate in front of it
 * sent its plain text: read by status, never by body. Anything else is the
 * error the panel shows: the server's own sentence, or, when it says only
 * that fields are not valid, the problems it named.
 */
export const afterFailure = (f: Failure) =>
  f.status === 401
    ? signedOutState()
    : { error: f.problems?.length && f.message === NOT_VALID ? f.problems.join('. ') : f.message };

/**
 * A failure shown beside the form that met it, so the person reads it where
 * they typed: the words the panel would show (afterFailure), and the field
 * the server named first, which the form marks. Null for a 401: the session
 * ended, and the panel signs out instead.
 */
export function formFailure(f: Failure): { text: string; field: string | null } | null {
  if (f.status === 401) return null;
  const first = f.problems?.[0];
  return { text: (afterFailure(f) as { error: string }).error, field: first ? first.split(':')[0] : null };
}

/** A kind of person, as the People list groups them. */
type Kind = 'client' | 'studio';

/**
 * The People list as groups, Client people first, then Studio, each in the
 * order the server gave and left out when it has nobody: the group says what
 * a role badge on every row used to. Revoked people are in no group: they
 * wait under one closed Revoked fold at the end (`revokedOf`), so the groups
 * hold only who can still get in.
 */
export function groupPeople<T extends { kind: Kind; revokedAt: string | null }>(
  people: T[],
): { kind: Kind; people: T[] }[] {
  return (['client', 'studio'] as const)
    .map((kind) => ({ kind, people: people.filter((p) => p.kind === kind && !p.revokedAt) }))
    .filter((g) => g.people.length > 0);
}

/** The revoked people, in the order given, for the Revoked fold under the groups. */
export const revokedOf = <T extends { revokedAt: string | null }>(people: T[]): T[] =>
  people.filter((p) => p.revokedAt);

/** Which groups are open once a person of `kind` is added: theirs, so the new row is never folded away; the rest as they were. */
export const openAfterAdd = (open: Record<Kind, boolean>, kind: Kind): Record<Kind, boolean> => ({
  ...open,
  [kind]: true,
});

/** How many of a group show before it is opened. */
export const GROUP_SHOWN = 3;

/** The rows a group shows, and how many wait behind its disclosure (none for a group of GROUP_SHOWN or fewer). */
export function shownOf<T>(people: T[], open: boolean): { shown: T[]; more: number } {
  const more = Math.max(0, people.length - GROUP_SHOWN);
  return { shown: open ? people : people.slice(0, GROUP_SHOWN), more };
}

/**
 * Where a person's access stands, or nothing while it is open and live.
 * `day` is the end date as the page writes it. Only an access that ended asks
 * for attention; revoked is said plainly, the row itself recedes. Both are
 * badges (`chip`); a running end date is a plain fact, words with no chip.
 */
export function stateBadge(
  { endsAt, revoked, now }: { endsAt: string | null; revoked: boolean; now: string },
  day: string,
): { text: string; tone: 'warning' | null; chip: boolean } | null {
  if (revoked) return { text: 'Revoked', tone: null, chip: true };
  if (endsAt === null) return null;
  return endsAt <= now
    ? { text: 'Ended', tone: 'warning', chip: true }
    : { text: `Until ${day}`, tone: null, chip: false };
}

/** What a person's row can do. */
export type RowAction = 'link' | 'email' | 'access' | 'signOut' | 'revoke' | 'github' | 'username';

/**
 * A row's menu, in order: a new link, their address, access, sign out
 * everywhere, then Revoke, set apart. Once access has ended a link would
 * open nothing and no session is left to end, so the fix leads. Your own
 * row holds only your address: nobody revokes, signs out or limits
 * themselves here.
 */
export function menuActions({
  own,
  ended,
  manages = true,
}: {
  own: boolean;
  ended: boolean;
  /** False for a studio member on Team (M13): each of these is the owner's, and would answer 403. */
  manages?: boolean;
}): RowAction[] {
  if (!manages) return [];
  if (own) return ['email'];
  return ended ? ['access', 'email', 'revoke'] : ['link', 'email', 'access', 'signOut', 'revoke'];
}

/**
 * Whether the signed-in person manages the studio's own people: anyone but a
 * member. With no role (a site older than roles) everything shows as before.
 */
export const managesStudio = (role: 'owner' | 'member' | null | undefined) => role !== 'member';

/**
 * Whose Macs the studio hub asks for: everyone's for the owner (the list
 * shows each on its person's row), only one's own for anyone else.
 */
export const macsAsked = (role: 'owner' | 'member' | null | undefined) => role === 'owner';

/**
 * The studio hub's head action: Turn on email sign-in on Team while
 * mail is off, New client on Clients (held while the list loads, so it does
 * not move; with no client yet the empty list holds it). Both are the
 * owner's (M1): a member sees neither.
 */
export function headActionOf(
  view: 'clients' | 'people',
  s: { loading: boolean; clients: number; mail: 'off' | 'on' | 'failing' | null; manages: boolean },
): 'mail' | 'newClient' | null {
  if (!s.manages) return null;
  if (view === 'people') return s.mail === 'off' ? 'mail' : null;
  return s.loading || s.clients > 0 ? 'newClient' : null;
}

/** A Mac as a row shows it. */
type MacOf = { id: string; person: string; name: string };

/**
 * The Mac lines in a person's menu: one Remove each, named when there are
 * several, so each line says which. A plain "Remove Mac" when there is one.
 */
export function macRemoves<T extends MacOf>(macs: T[]): { mac: T; label: string }[] {
  return macs.map((mac) => ({ mac, label: macs.length === 1 ? 'Remove Mac' : `Remove ${mac.name}` }));
}

/**
 * When a Mac was last used, in calendar days where the page is: today,
 * yesterday, or so many days ago. A listed Mac is under MAC.idleDays old.
 */
export function usedText(lastUsedAt: string, now: Date): string {
  const ago = agoText(lastUsedAt, now);
  return `Used ${ago}`;
}

/** How long ago, in calendar days where the page is: today, yesterday, or so many days ago. */
export function agoText(at: string, now: Date): string {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.max(0, Math.round((day(now) - day(new Date(at))) / 86_400_000));
  if (days === 0) return 'today';
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Who shared a project's live build and when, as one phrase (M10). */
export const sharedText = (shared: { by: string; at: string }, now: Date): string =>
  `Shared by ${shared.by}, ${agoText(shared.at, now)}`;

/** A question a person's row asks before it acts, in a dialog: removing a Mac, revoking them, signing them out. */
export type Ask = {
  kind: 'mac' | 'revoke' | 'signOut';
  name: string;
  /**
   * Revoking one of the studio's own people is Remove from studio (M11): how
   * many Macs it ends, whether a removal of GitHub access the studio gave
   * them will wait for the owner's Mac, and the org it takes them out of
   * when the studio's GitHub home is one (answer 7).
   */
  studio?: RemoveFromStudio;
};

type RemoveFromStudio = { macs: number; github: boolean; org?: string | null };

/** What Remove from studio does on GitHub: off the studio's repos, or out of its org and every repo in it. */
const githubWords = (org: string | null | undefined) =>
  org
    ? `The next time you open Claude, they’ll be removed from ${org} on GitHub and lose access to all its repositories.`
    : 'The next time you open Claude, they’ll lose access to the studio’s GitHub repositories.';

/** What Remove from studio ends, a line each, and what it leaves (M11). */
function removeWords(name: string, { macs, github, org }: RemoveFromStudio) {
  return {
    title: `Remove ${name} from the studio?`,
    body: [
      'They’ll be signed out in every browser.',
      ...(macs
        ? [
            macs === 1
              ? 'Their Mac will stop working with the studio.'
              : `Their ${macs} Macs will stop working with the studio.`,
          ]
        : []),
      ...(github ? [githubWords(org)] : []),
      macs === 1
        ? 'Project files already on their Mac stay there.'
        : 'Project files already on their Macs stay there.',
    ],
    confirm: 'Remove',
    dismiss: 'Cancel',
    fallback: 'They were not removed. Try again in a minute.',
  };
}

/**
 * A row's question, in its dialog's words: the title is the question, the
 * body what happens, the confirm the outcome's verb, the dismiss Cancel. Every one is destructive, so Cancel takes focus. `fallback` is what
 * a failure says when the site gave no sentence of its own.
 */
export function askWords({ kind, name, studio }: Ask): {
  title: string;
  body: string | string[];
  confirm: string;
  dismiss: string;
  fallback: string;
} {
  const dismiss = 'Cancel';
  if (kind === 'revoke' && studio) return removeWords(name, studio);
  if (kind === 'mac')
    return {
      title: `Remove ${name}?`,
      body: 'It will stop working with the studio. Project files already on it stay there.',
      confirm: 'Remove',
      dismiss,
      fallback: 'The Mac was not removed. Try again in a minute.',
    };
  if (kind === 'revoke')
    return {
      title: `Remove ${name}’s access everywhere?`,
      body: 'They won’t be able to open anything you’ve shared. You can add them again later.',
      confirm: 'Remove access',
      dismiss,
      fallback: 'Their access was not removed. Try again in a minute.',
    };
  return {
    title: `Sign ${name} out of every device?`,
    body: 'You’ll get a new sign-in link to send them.',
    confirm: 'Sign out',
    dismiss,
    fallback: 'They were not signed out. Try again in a minute.',
  };
}

/**
 * What a failed answer says in its dialog: the site's own sentence when it
 * refused for a reason trying again will not fix (403: who to ask; 422: the
 * person's access ended or they were revoked meanwhile), else the
 * question's fallback, that nothing changed and when to try again. Never a
 * status number.
 */
export function askFailure(f: { status?: number; message?: string }, fallback: string): string {
  return (f.status === 403 || f.status === 422) && f.message ? f.message : fallback;
}

/**
 * What a key does while a row's question is open, wherever focus is: Escape
 * closes it (not while the answer sends), Tab stays inside it, and any
 * other key aimed at the page behind goes nowhere, so `/` cannot take focus
 * to the search behind the scrim. A key inside it does what it does there.
 */
export function askKey(key: string, inside: boolean): 'close' | 'trap' | 'hold' | 'pass' {
  if (key === 'Escape') return 'close';
  if (key === 'Tab') return 'trap';
  return inside ? 'pass' : 'hold';
}

/**
 * An answer a row's question sends, said once: when it fails, the question
 * says why, so the store's own record of it (its banner behind the scrim)
 * is cleared, except a 401, which signs the page out.
 */
export function sayOnce<T>(
  pending: Promise<T>,
  clear: () => void,
  signedOut: (error: unknown) => boolean,
): Promise<T> {
  return pending.catch((error: unknown) => {
    if (!signedOut(error)) clear();
    throw error;
  });
}

/** A path, query and hash split at the first '#'; a bare '#' counts as no hash. */
const splitHash = (url: string): [string, string] => {
  const at = url.indexOf('#');
  if (at < 0) return [url, ''];
  const hash = url.slice(at);
  return [url.slice(0, at), hash === '#' ? '' : hash];
};

/** A path and query with the first variant left out: `?v=1` is the page with no `v` (kit/Variants). */
export const pagePath = (page: string): string => page.replace(/\?v=1(?:&|$)/, '?').replace(/\?$/, '');

/**
 * Whether a comment left at `anchorUrl` is about the page at `url`. Path and
 * query must match. The hashes must match too, unless one of them is empty: a
 * page with no hash shows its prototype's default route, which the same page
 * reached from a link carries as a hash (`/list/` and `/list/#/items`).
 * The pin still hides when its element is not on the page.
 */
export function samePage(anchorUrl: string, url: string): boolean {
  const [anchorPage, anchorHash] = splitHash(anchorUrl);
  const [page, hash] = splitHash(url);
  return pagePath(anchorPage) === pagePath(page) && (anchorHash === hash || !anchorHash || !hash);
}
