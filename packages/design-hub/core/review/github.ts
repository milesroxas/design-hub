// The studio's GitHub side (M5, M6, M19), over the storage port, as part of
// the review service (createReview spreads these in). The studio has a home
// on GitHub, an org or a personal account, set by `design-hub github home` in
// the studio folder, which reads GitHub with the owner's sign-in and records
// here what the site needs: the home's name, its kind, whether its members
// may create repos, and on an org the studio's one team. The site holds no
// GitHub token (M6): it answers a list of changes for the owner's Mac to
// make with `design-hub github run`. The list is never stored: it is worked
// out on each read from the studio as it is now, less what the owner's Mac
// reported done, so no event has to remember to add to it. A change waits
// while a live studio member has a username and a project's repo is in the
// home, recorded by the owner (or the studio folder's key holder): a repo a
// member recorded gives nobody access until the owner records it. On a
// personal home, the member as a collaborator on that repo; on an org, the
// member in the studio's team, and the team with write on the repo. A repo
// anywhere else (a client's org) never waits. Every name in a change is
// checked by GitHub's rules before the site lists it, and again on the Mac
// before it runs. The store keeps only what the Mac reported: a change done,
// or its invite sent. Removal is the same sum the other way (M11): a give
// the studio made itself (it sent the invite) in the home, whose username
// no live studio person holds now (someone removed, their access ended, a
// username changed or cleared), waits to be taken away; taken, its mark
// goes, so the same username added again is given again.
import {
  isGithub,
  KEY_HOLDER,
  type Person,
  type RecordedRepo,
  type Repo,
  repoName,
  repoOf,
} from './model.ts';
import { type KV, keyOf } from './store.ts';

/** What the studio's GitHub home is: an organization, or one person's own account. */
export type HomeKind = 'org' | 'user';

/**
 * The studio's GitHub home as the site keeps it (`settings.githubHome`):
 * the account's name, its kind, whether its members may create repos (always
 * false for a personal account), the studio's one team on an org (null on a
 * personal account), and when it was set.
 */
export type GithubHome = { login: string; kind: HomeKind; create: boolean; team: string | null; at: string };

/** A team's slug as GitHub makes one: lower-case letters, digits and single hyphens, never first or last. */
const isTeamSlug = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,99}$/.test(v);

/** The studio's team on an org home: one per studio, named after its slug. */
export const teamOf = (studioSlug: string): string => `${studioSlug}-studio`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function parse(json: string | null | undefined): unknown {
  try {
    return json == null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

/** A home as given or stored, every name checked; null for anything else. */
export function checkHome(v: unknown): Omit<GithubHome, 'at'> | null {
  if (!isRecord(v) || !isGithub(v.login) || (v.kind !== 'org' && v.kind !== 'user')) return null;
  const team = v.kind === 'org' && isTeamSlug(v.team) ? v.team : null;
  if ((v.kind === 'org') !== (team !== null) || (v.kind === 'user' && v.team !== null)) return null;
  return { login: v.login, kind: v.kind, create: v.kind === 'org' && v.create === true, team };
}

/** The stored home, well formed, or null. */
function readHome(json: string | null): GithubHome | null {
  const v = parse(json);
  const home = checkHome(v);
  return home && isRecord(v) && typeof v.at === 'string' ? { ...home, at: v.at } : null;
}

/** The studio's GitHub home as its store keeps it, well formed, or null before it has one. */
export const storedHome = async (kv: KV): Promise<GithubHome | null> =>
  readHome(await kv.hget(keyOf('studio', 'settings'), 'githubHome'));

/** Whether a repo is in the home: its owner is the home's account. GitHub compares names with no regard to case. */
const inHome = (home: Pick<GithubHome, 'login'>, repo: Pick<Repo, 'owner'>): boolean =>
  repo.owner.toLowerCase() === home.login.toLowerCase();

/**
 * One change for the owner's Mac (M19). `person` is the studio person a
 * change gives access, by id, so the studio page counts what they wait for.
 * A removal undoes a give the studio made, by username alone, since nobody
 * live holds it: a collaborator off the repo (an open invite cancelled), a
 * team member out of the org (answer 7).
 */
export type Change =
  | { kind: 'collaborator'; repo: string; user: string; person: string }
  | { kind: 'member'; org: string; team: string; user: string; person: string }
  | { kind: 'team-repo'; org: string; team: string; repo: string }
  | { kind: 'remove-collaborator'; repo: string; user: string }
  | { kind: 'remove-member'; org: string; team: string; user: string };

/** What a removal's kind and id start with: the give it undoes, after it. */
const REMOVE = 'remove-';

/**
 * A change as the list answers it: its id (one per change) and whether
 * GitHub sent an invite for it that is not accepted yet: an invited change
 * stays on the list, and each run checks it again, until the access is real.
 */
export type Pending = Change & { id: string; invited: boolean };

const isPersonId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);

/** The id a change is kept under: what it does, to what, for whom, in lower case. A removal's is its give's after `remove-`. */
export function changeId(c: Change): string {
  const give =
    'repo' in c && 'user' in c
      ? `collaborator:${c.repo}:${c.user}`
      : 'user' in c
        ? `member:${c.org}/${c.team}:${c.user}`
        : `team-repo:${c.org}/${c.team}:${c.repo}`;
  return `${c.kind.startsWith(REMOVE) ? REMOVE : ''}${give}`.toLowerCase();
}

/** The checks of each kind of change: every name by GitHub's rules, a team's repo in the team's own org. */
const collaboratorRule = (c: Record<string, unknown>) => !!repoOf(c.repo) && isGithub(c.user);
const memberRule = (c: Record<string, unknown>) => isGithub(c.org) && isTeamSlug(c.team) && isGithub(c.user);
const CHANGE_RULES: Record<Change['kind'], (c: Record<string, unknown>) => boolean> = {
  collaborator: (c) => collaboratorRule(c) && isPersonId(c.person),
  member: (c) => memberRule(c) && isPersonId(c.person),
  'team-repo': (c) => {
    const repo = repoOf(c.repo);
    return isGithub(c.org) && isTeamSlug(c.team) && !!repo && inHome({ login: String(c.org) }, repo);
  },
  'remove-collaborator': collaboratorRule,
  'remove-member': memberRule,
};

/**
 * A change with every name checked (M19), as the site lists it and the
 * owner's Mac reads it, holding only its own fields; null for anything else:
 * a name GitHub would not take, an unknown kind, a field missing.
 */
export function checkChange(v: unknown): Change | null {
  if (!isRecord(v) || typeof v.kind !== 'string' || !Object.hasOwn(CHANGE_RULES, v.kind)) return null;
  if (!CHANGE_RULES[v.kind as Change['kind']](v)) return null;
  const c = v as Change;
  if (c.kind === 'team-repo') return { kind: c.kind, org: c.org, team: c.team, repo: c.repo };
  if (c.kind === 'collaborator') return { kind: c.kind, repo: c.repo, user: c.user, person: c.person };
  if (c.kind === 'member') return { kind: c.kind, org: c.org, team: c.team, user: c.user, person: c.person };
  if (c.kind === 'remove-collaborator') return { kind: c.kind, repo: c.repo, user: c.user };
  return { kind: c.kind, org: c.org, team: c.team, user: c.user };
}

/** A pending change as the door answers it and the Mac reads it: checked, its id its own, or null. */
export function checkPending(v: unknown): Pending | null {
  const c = checkChange(v);
  if (!c || !isRecord(v) || v.id !== changeId(c)) return null;
  return { ...c, id: v.id, invited: v.invited === true };
}

/** Whether a change is about the home as it is now: a home moved elsewhere leaves its old changes behind. */
export function ofHome(home: Pick<GithubHome, 'login' | 'kind' | 'team'>, c: Change): boolean {
  if ('repo' in c && 'user' in c)
    return home.kind === 'user' && inHome(home, repoOf(c.repo) ?? { owner: '' });
  return home.kind === 'org' && c.org.toLowerCase() === home.login.toLowerCase() && c.team === home.team;
}

/** Someone a change can give access: a studio person by id, with their username. */
type Member = { id: string; github: string };

/** A removal: the change that takes access away, never one that gives it. */
type Removal = Extract<Change, { kind: 'remove-collaborator' | 'remove-member' }>;
const isRemoval = (c: Change): c is Removal => c.kind === 'remove-collaborator' || c.kind === 'remove-member';

/**
 * The removal that undoes a give, by the give's id, which holds every name
 * (in lower case: GitHub compares names with no regard to case); null for a
 * team's repo, which no person was given, and for any other id.
 */
function removalOf(giveId: string): Removal | null {
  const [kind, where = '', user] = giveId.split(':');
  const [org, team] = where.split('/');
  const c =
    kind === 'collaborator'
      ? checkChange({ kind: 'remove-collaborator', repo: where, user })
      : kind === 'member'
        ? checkChange({ kind: 'remove-member', org, team, user })
        : null;
  return c && isRemoval(c) ? c : null;
}

/**
 * Every change the home asks for, given its members with a username and the
 * repos in it the owner recorded: on a personal home each member on each
 * repo; on an org each member in the team, repo or none (a member may make
 * the studio's repos in the org and give the team write on them), and the
 * team on each repo.
 */
function changesFor(home: GithubHome, members: Member[], repos: Repo[]): Change[] {
  if (home.kind === 'user')
    return members.flatMap((m) =>
      repos.map((r): Change => ({ kind: 'collaborator', repo: repoName(r), user: m.github, person: m.id })),
    );
  const team = home.team as string;
  return [
    ...members.map((m): Change => ({ kind: 'member', org: home.login, team, user: m.github, person: m.id })),
    ...repos.map((r): Change => ({ kind: 'team-repo', org: home.login, team, repo: repoName(r) })),
  ];
}

/**
 * How many repos each person waits for GitHub access to, by id: on a
 * personal home, the repos of their pending changes; on an org, every repo
 * in the home while they wait to join the team, else each repo the team
 * waits for write on. `repos` are every project's repos in the home, each
 * once, whoever recorded them: the team holds a member's too. Someone no
 * longer live (`gone`) counts the removals that wait for their username: a
 * repo each on a personal home, one on an org.
 */
export function waitingOf(
  pending: Pending[],
  members: Member[],
  repos: Repo[],
  gone: Member[] = [],
): Record<string, number> {
  const teamWaits = pending.filter((c) => c.kind === 'team-repo').length;
  const counts: Record<string, number> = {};
  for (const m of members) {
    const own = pending.filter(
      (c) => (c.kind === 'collaborator' || c.kind === 'member') && c.person === m.id,
    );
    const n = own.some((c) => c.kind === 'member') ? repos.length : own.length + teamWaits;
    if (n) counts[m.id] = n;
  }
  for (const p of gone) {
    const n = pending.filter((c) => isRemoval(c) && c.user === p.github.toLowerCase()).length;
    if (n) counts[p.id] = n;
  }
  return counts;
}

/** What a change does, in a few plain words that name its username. */
export function changeText(c: Change): string {
  if (c.kind === 'collaborator') return `${c.user} gets write access to ${c.repo}`;
  if (c.kind === 'member') return `${c.user} is invited to ${c.org} and its ${c.team} team`;
  if (c.kind === 'remove-collaborator') return `${c.user} loses access to ${c.repo}`;
  if (c.kind === 'remove-member') return `${c.user} is removed from ${c.org}`;
  return `the ${c.team} team gets write access to ${c.repo}`;
}

/** What the service gives this part of it: its store and clock, and its own reads and checks. */
export type GithubDeps = {
  kv: KV;
  now: () => Date;
  /** The actor, signed in and Studio who sees every client; throws otherwise. */
  studioActor: (actor: Person | null) => Person;
  /**
   * The check of every GitHub op: the key holder, or the studio's owner once
   * one is set (never every Studio person, as the older ops allow while none
   * is), naming what only the owner can do.
   */
  allowGithub: (actor: Person, task: string) => Promise<void>;
  /** The studio's owner, a person's id, or null while none is set. */
  ownerId: () => Promise<string | null>;
  /** Every live Studio person who sees every client. */
  studioPeople: () => Promise<Person[]>;
  /** Every Studio person who is not live: revoked, or their access ended. */
  formerPeople: () => Promise<Person[]>;
  /** The repo of every project of every live client, as recorded, with who recorded it. */
  projectRepos: () => Promise<RecordedRepo[]>;
  /** A refusal the adapters answer by its code. */
  refuse: (code: 'invalid', message: string, problems: string[]) => Error;
};

/**
 * What the store keeps of a give, by its id: whether the studio sent an
 * invite for it, and when it was done. `invited` stays once it is done: it
 * is what makes the access the studio's to take back (removalsIn), since a
 * give found already there on its first run (a collaborator, or someone in
 * the org, before the studio) was never the studio's.
 */
type Mark = { invited: boolean; doneAt: string | null };

function readMark(json: string): Mark {
  const v = parse(json);
  return isRecord(v)
    ? { invited: v.invited === true, doneAt: typeof v.doneAt === 'string' ? v.doneAt : null }
    : { invited: false, doneAt: null };
}

/** Why a username cannot be a studio person's, as a problem the add and change forms show under the field. */
const GITHUB_HOME_PROBLEM = 'github: That is the studio’s account. Type theirs.';
const GITHUB_TAKEN_PROBLEM = 'github: Someone here already has that username.';

/** The most ids one `github.done` call takes: a run reports each change as it goes. */
const DONE_MAX = 200;

export function githubOps({
  kv,
  now,
  studioActor,
  allowGithub,
  ownerId,
  studioPeople,
  formerPeople,
  projectRepos,
  refuse,
}: GithubDeps) {
  const settings = keyOf('studio', 'settings');
  const list = keyOf('studio', 'github');
  const home = () => storedHome(kv);
  const RUN = 'run the studio’s GitHub changes';

  /** The home's members who can be given access: live, with a username, not the owner, not the home's own account. */
  async function membersOf(h: GithubHome): Promise<Member[]> {
    const owner = await ownerId();
    return (await studioPeople())
      .filter((p) => p.github && p.id !== owner && p.github.toLowerCase() !== h.login.toLowerCase())
      .map((p) => ({ id: p.id, github: p.github as string }));
  }

  /**
   * The repos in the home that the owner or the key holder recorded, each
   * once: a member's choice gives nobody access (`anyone`: every project's,
   * only to count what a member waits for). With no owner set, every
   * studio person is the owner (roleOf), as in `design-hub dev`; no Mac can
   * run a change then (the door asks for the owner's own Mac).
   */
  async function reposIn(h: GithubHome, anyone = false): Promise<Repo[]> {
    const owner = await ownerId();
    const byOwner = (r: RecordedRepo) => owner === null || r.by?.id === KEY_HOLDER || r.by?.id === owner;
    const trusted = (await projectRepos()).filter((r) => inHome(h, r) && (anyone || byOwner(r)));
    const names = trusted.map((r) => repoName(r).toLowerCase());
    return trusted
      .filter((_, i) => names.indexOf(names[i]) === i)
      .map(({ host, owner: o, name }) => ({ host, owner: o, name }));
  }

  const markOf = (marks: Record<string, string>, id: string): Mark =>
    Object.hasOwn(marks, id) ? readMark(marks[id]) : { invited: false, doneAt: null };

  /** The removal of each give the studio made itself (it sent the invite), in the home as it is now. */
  const studioGives = (h: GithubHome, marks: Record<string, string>): Removal[] =>
    Object.keys(marks)
      .filter((id) => markOf(marks, id).invited)
      .flatMap((id) => removalOf(id) ?? [])
      .filter((c) => ofHome(h, c));

  /**
   * What the studio takes back (M11): each give it made itself whose
   * username no live studio person holds now. Never the home's own account
   * or the owner's username (the owner is live), whoever held it before.
   */
  async function removalsIn(h: GithubHome, marks: Record<string, string>): Promise<Removal[]> {
    const kept = new Set(
      [h.login, ...(await studioPeople()).map((p) => p.github ?? '')].map((n) => n.toLowerCase()),
    );
    return studioGives(h, marks).filter((c) => !kept.has(c.user));
  }

  /**
   * Every change the studio as it is now asks for and the owner's Mac has
   * not reported done, in a fixed order, every name checked (M19): a live
   * member with a username, a repo a project names and the owner recorded,
   * the current home; and every removal (removalsIn).
   */
  async function pendingIn(h: GithubHome): Promise<Pending[]> {
    const marks = await kv.hgetall(list);
    const gives = changesFor(h, await membersOf(h), await reposIn(h))
      .flatMap((c) => checkChange(c) ?? [])
      .filter((c) => !markOf(marks, changeId(c)).doneAt);
    return [...gives, ...(await removalsIn(h, marks))]
      .map((c) => ({ ...c, id: changeId(c), invited: markOf(marks, changeId(c)).invited }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Why `name` cannot be a username for the person `except` (null: someone
   * new): it is the home's own account, or another live studio person holds
   * it. Null when it can.
   */
  async function githubRefusal(name: string, except: string | null): Promise<string | null> {
    const lower = name.toLowerCase();
    if ((await home())?.login.toLowerCase() === lower) return GITHUB_HOME_PROBLEM;
    const held = (await studioPeople()).some((p) => p.id !== except && p.github?.toLowerCase() === lower);
    return held ? GITHUB_TAKEN_PROBLEM : null;
  }

  return {
    githubRefusal,

    /**
     * Sets the studio's GitHub home, as `design-hub github home` read it on
     * GitHub, and answers how many changes wait in it (`waiting`). Every
     * name is checked; anything else is refused with nothing written.
     * Changing it moves no repo: the list is the new home's from then on.
     * The owner's alone.
     */
    async setGithubHome(actor: Person | null, input: unknown): Promise<GithubHome & { waiting: number }> {
      const by = studioActor(actor);
      await allowGithub(by, 'set the studio’s GitHub home');
      const checked = checkHome(input);
      if (!checked)
        throw refuse('invalid', 'That is not a GitHub home.', [
          'home: a GitHub account, org or user, by GitHub’s rules; an org with its team',
        ]);
      const h: GithubHome = { ...checked, at: now().toISOString() };
      await kv.hset(settings, 'githubHome', JSON.stringify(h));
      return { ...h, waiting: (await pendingIn(h)).length };
    },

    /**
     * The home's name and kind, for any Studio person: `work` on a member's
     * Mac reads it to tell a repo in the home (ask the owner, accept an
     * org's invite) from one elsewhere (managed by its owner).
     */
    async githubHomeOf(actor: Person | null): Promise<Pick<GithubHome, 'login' | 'kind'> | null> {
      studioActor(actor);
      const h = await home();
      return h && { login: h.login, kind: h.kind };
    },

    /** The home and every change pending in it, for the owner's Mac to run (github run). The owner's alone. */
    async githubPending(actor: Person | null): Promise<{ home: GithubHome | null; changes: Pending[] }> {
      const by = studioActor(actor);
      await allowGithub(by, RUN);
      const h = await home();
      return { home: h, changes: h ? await pendingIn(h) : [] };
    },

    /**
     * What the owner's Mac made: `ids` done for good, `invited` sent an
     * invite that waits to be accepted, so it stays on the list, marked. Only
     * a change pending now (pendingIn) is marked: one the studio stopped
     * asking for since the Mac read the list (a person revoked, a username
     * changed, a repo cleared, the home moved) gets no mark, so it waits
     * again when it is true again. An id in both is invited: an invite is
     * never done. A give done keeps whether the studio invited for it (Mark).
     * A removal done takes its give's mark away, so the same username added
     * again is given again; a removal is never invited. Answers the ids it
     * changed. The owner's alone.
     */
    async githubDone(actor: Person | null, ids: unknown, invited?: unknown): Promise<string[]> {
      const by = studioActor(actor);
      await allowGithub(by, RUN);
      const h = await home();
      const pending = new Set(h ? (await pendingIn(h)).map((c) => c.id) : []);
      const before = await kv.hgetall(list);
      const listed = (v: unknown) =>
        Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string').slice(0, DONE_MAX) : [];
      const sent = new Set(listed(invited));
      const marks = [
        ...listed(ids)
          .filter((id) => !sent.has(id))
          .map((id) => ({ id, doneAt: now().toISOString(), invited: markOf(before, id).invited })),
        ...[...sent].map((id) => ({ id, doneAt: null, invited: true })),
      ];
      const changed: string[] = [];
      for (const { id, ...mark } of marks) {
        if (!pending.has(id) || (id.startsWith(REMOVE) && mark.invited)) continue;
        if (id.startsWith(REMOVE)) await kv.hdel(list, id.slice(REMOVE.length));
        else await kv.hset(list, id, JSON.stringify(mark satisfies Mark));
        changed.push(id);
      }
      return changed;
    },

    /**
     * For the studio page, the owner's alone: how many GitHub changes wait
     * for each studio person, by id (waitingOf); each change in words, for
     * the panel that makes them now; `given`, the live members whose Remove
     * from studio would take GitHub access away (the studio invited them to
     * some); `org`, the home's name when it is an org, which a removal
     * leaves (answer 7).
     */
    async githubWaiting(actor: Person | null): Promise<{
      waiting: Record<string, number>;
      changes: string[];
      given: string[];
      org: string | null;
    }> {
      const by = studioActor(actor);
      await allowGithub(by, 'see the studio’s GitHub changes');
      const h = await home();
      if (!h) return { waiting: {}, changes: [], given: [], org: null };
      const pending = await pendingIn(h);
      const members = await membersOf(h);
      const gone = (await formerPeople()).flatMap((p) => (p.github ? [{ id: p.id, github: p.github }] : []));
      const made = new Set(studioGives(h, await kv.hgetall(list)).map((c) => c.user));
      return {
        waiting: waitingOf(pending, members, await reposIn(h, true), gone),
        changes: pending.map(changeText),
        given: members.filter((m) => made.has(m.github.toLowerCase())).map((m) => m.id),
        org: h.kind === 'org' ? h.login : null,
      };
    },
  };
}
