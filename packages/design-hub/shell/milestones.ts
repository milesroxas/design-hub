// How the index reads the catalog, kept pure so it is tested
// (shell/milestones.test.ts). The README's fields keep their names; the hub
// shows them under the names people use:
//
//   feature                      a Milestone: the unit of work, one question
//   kind: sprint                 its Main: the current answer, one per milestone
//   docs/sprints/<f>/guide.md    its Guide
//   kind: alternate, exploration an Exploration: a take on the whole or a study of a part
//
// The index lists milestones and, under each, links to what is live. The rest
// (takes the client saw, the archive) is one level down, in the milestone's home.
import type { Meta } from '../core/catalog.ts';
import { featureTitle } from '../core/feature.ts';

/** What the index needs of a prototype: an `Entry` (shell/registry.ts) is one. */
export type Item = Pick<
  Meta,
  | 'slug'
  | 'title'
  | 'summary'
  | 'track'
  | 'status'
  | 'kind'
  | 'feature'
  | 'created'
  | 'presented'
  | 'question'
>;

export type Milestone<T extends Item = Item> = {
  id: string;
  title: string;
  summary: string;
  question: string;
  /** Its Main's status; a milestone with no Main is still exploring. */
  status: string;
  track: string;
  /** The newest date among its prototypes. */
  updated: string;
  main?: T;
  /** Open explorations, the pressing ones first: the index's quick links. */
  live: T[];
  /** Every exploration still the milestone's own work, live or settled. */
  explorations: T[];
  /** Takes the client saw and did not pick. */
  presented: T[];
  archived: T[];
};

/** A presented take is dated by the day the client saw it. */
export const dateOf = (e: Pick<Item, 'status' | 'created' | 'presented'>) =>
  (e.status === 'presented' && e.presented) || e.created;

/** The statuses of work still in motion. `review` and `ready` wait on someone, so they lead. */
const LIVE = ['review', 'ready', 'exploring', 'in-progress'];
const isLiveStatus = (status: string) => LIVE.includes(status);
/** Waits on someone: the client to look, or engineering to build. The only statuses a quick link spells out. */
export const waits = (status: string) => status === 'review' || status === 'ready';

const LABEL: Record<string, string> = {
  exploring: 'Exploring',
  'in-progress': 'In progress',
  ready: 'Ready for dev',
  decided: 'Decided',
  presented: 'Presented',
  archived: 'Archived',
};
/**
 * A status in words. `review` is the studio's own next step ("Ready to
 * present"); a client reads the same status as theirs to look at ("In review").
 */
export const statusLabel = (status: string, studio: boolean) =>
  status === 'review' ? (studio ? 'Ready to present' : 'In review') : (LABEL[status] ?? status);

const newest = (a: Item, b: Item) => dateOf(b).localeCompare(dateOf(a)) || a.title.localeCompare(b.title);
const pressing = (a: Item, b: Item) => LIVE.indexOf(a.status) - LIVE.indexOf(b.status) || newest(a, b);

function milestoneOf<T extends Item>(id: string, own: T[]): Milestone<T> {
  const open = own.filter((e) => e.status !== 'archived' && e.status !== 'presented');
  const main = open.find((e) => e.kind === 'sprint');
  const explorations = open.filter((e) => e !== main).sort(newest);
  const lead = main ?? explorations[0] ?? own[0];
  return {
    id,
    title: featureTitle(id),
    summary: main?.summary ?? '',
    question: main?.question ?? '',
    status: main?.status ?? (open.length ? 'exploring' : (lead?.status ?? 'exploring')),
    track: lead?.track ?? '',
    updated: own.map(dateOf).sort().at(-1) ?? '',
    main,
    live: explorations.filter((e) => isLiveStatus(e.status)).sort(pressing),
    explorations,
    presented: own.filter((e) => e.status === 'presented').sort(newest),
    archived: own.filter((e) => e.status === 'archived').sort(newest),
  };
}

/**
 * The prototypes as milestones, in the order their features first list, and
 * the ones that belong to none. A milestone whose every prototype is archived
 * leaves the index; its prototypes are still found by search.
 */
export function milestonesOf<T extends Item>(list: readonly T[]): { milestones: Milestone<T>[]; loose: T[] } {
  const own = list.filter((e) => e.kind !== 'tool');
  const ids = [...new Set(own.map((e) => e.feature).filter(Boolean))];
  return {
    milestones: ids
      .map((id) =>
        milestoneOf(
          id,
          own.filter((e) => e.feature === id),
        ),
      )
      .filter((m) => m.main || m.explorations.length || m.presented.length),
    loose: own.filter((e) => !e.feature && e.status !== 'archived').sort(newest),
  };
}

export type Order = 'updated' | 'name';
export const byOrder =
  (order: Order) =>
  (a: Milestone, b: Milestone): number =>
    order === 'name'
      ? a.title.localeCompare(b.title)
      : b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title);

/** Until someone folds or unfolds it, a settled milestone starts folded and an open one does not. */
export const startsFolded = (m: Pick<Milestone, 'status'>) => m.status === 'decided';

/** The most recent slugs first, each once, at most five: the sidebar's Recent. */
export const withRecent = (recent: readonly string[], slug: string) =>
  [slug, ...recent.filter((s) => s !== slug)].slice(0, 5);

/** Recent's rows: a title two of them share carries its milestone's name, so the rows can be told apart. */
export const recentRows = <E extends { title: string; feature: string }>(
  recent: readonly E[],
  milestone: (id: string) => string | undefined,
) =>
  recent.map((e) => ({
    entry: e,
    hint: recent.some((o) => o !== e && o.title === e.title) ? milestone(e.feature) : undefined,
  }));

/** An ISO date as "2 Oct", with the year only when it is not this one; empty for an empty string. Noon, so no timezone moves the day. */
export function fmtShort(iso: string, now = new Date()) {
  if (!iso) return '';
  const day = new Date(`${iso}T12:00:00`);
  return day.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}
