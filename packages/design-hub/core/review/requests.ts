// New project for a client the studio already has (M1, M5), as part of the
// review service (createReview spreads these in). Who may make one alone is
// worked out on each ask, never stored: the owner on any home, and a member
// on an org home whose members may create repos. Anyone else files a
// request, which the studio page lists on the client until the owner's
// `project new --request` makes the project (and removes it), or the owner
// or the person who asked removes it. A request keeps only what nothing
// else can tell: its name, who asked, and when. A client's person never
// files or reads one: every op here is Studio's (`setup`).
import { type GithubHome, storedHome } from './github.ts';
import {
  checkProjectInput,
  isRecord,
  type Person,
  type Project,
  type RecordedRepo,
  repoName,
  repoOf,
  type Scope,
  sameRepo,
} from './model.ts';
import { type KV, keyOf } from './store.ts';

/** A project someone asked for: its name as they typed it, who asked, and when. */
export type ProjectRequest = { id: string; name: string; by: { id: string; name: string }; at: string };

/** The most requests one client holds: enough for a week of asks, never a list to scroll. */
export const REQUESTS_MAX = 20;
/** How long a slug made from a name may be: a project's address and its repo's name. */
const SLUG_MAX = 60;

/** A request's id, as newId makes them: base 36 time, then hex. */
export const isRequestId = (v: unknown): v is string => typeof v === 'string' && /^[a-z\d]{10,40}$/.test(v);

/**
 * The slug a project's name makes: its letters and digits, accents dropped,
 * lower case, joined by single hyphens, at most SLUG_MAX long. Empty when the
 * name has none; checkProjectInput then refuses it.
 */
export function slugOf(name: unknown): string {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\d]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

/**
 * The name of a new project's repo in the home: the client's slug, then the
 * project's, so two clients may each have a Website. repoOf checks it.
 */
export const newRepoName = (client: string, slug: string) => `${client}-${slug}`;

/** A stored request, well formed, or null. */
function readRequest(json: string): ProjectRequest | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(v) || !isRequestId(v.id) || typeof v.name !== 'string' || typeof v.at !== 'string')
    return null;
  const by = v.by;
  if (!isRecord(by) || typeof by.id !== 'string' || typeof by.name !== 'string') return null;
  return { id: v.id, name: v.name, by: { id: by.id, name: by.name }, at: v.at };
}

/** Whether two names are the same ask: GitHub and the page read them with no regard to case. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What `project new` reads first: whether this person may make the project
 * (`may`), the studio's GitHub home (null before it has one), whether they
 * run the studio's GitHub side (`owns`), the project's name and slug, the
 * client's project by that slug with its repo (`taken`), whether another
 * project records the repo it gets in the home (newRepoName, `repoHeld`), and the
 * request it answers, if any. A `taken` project with that very repo is the
 * one an earlier run made, which a run again carries on from.
 */
export type Plan = {
  may: 'create' | 'request';
  home: Pick<GithubHome, 'login' | 'kind' | 'team'> | null;
  owns: boolean;
  name: string;
  slug: string;
  taken: { repo: string | null } | null;
  repoHeld: boolean;
  request: ProjectRequest | null;
};

/** What the service gives this part of it. */
export type RequestDeps = {
  kv: KV;
  now: () => Date;
  newId: () => string;
  /** Signed in, Studio, in the scope, its client live (the `setup` action); throws otherwise. */
  allowSetup: (scope: Scope, actor: Person | null) => Promise<Person>;
  /** Whether the actor runs the studio's GitHub side: the key holder, or the owner. */
  runsGithub: (actor: Person) => Promise<boolean>;
  /** The owner-only check, naming the owner and what only they can do. */
  allowOwner: (actor: Person, task: string) => Promise<void>;
  projectAt: (scope: Scope) => Promise<Project | null>;
  /** The repo of every project of every live client. */
  projectRepos: () => Promise<RecordedRepo[]>;
  /** A refusal the adapters answer by its code, with a reason by name and a fix for a command. */
  refuse: (
    code: 'invalid' | 'not_found' | 'forbidden',
    message: string,
    problems?: string[],
    said?: { reason?: string; fix?: string },
  ) => Error;
};

export function requestOps({
  kv,
  now,
  newId,
  allowSetup,
  runsGithub,
  allowOwner,
  projectAt,
  projectRepos,
  refuse,
}: RequestDeps) {
  const keyIn = (scope: Scope) => keyOf({ client: scope.client }, 'requests');

  /** Every well-formed request of the scope's client, oldest first. */
  async function all(scope: Scope): Promise<ProjectRequest[]> {
    return Object.values(await kv.hgetall(keyIn(scope)))
      .flatMap((json) => readRequest(json) ?? [])
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  }

  /** The request of that id; not found for anything else. */
  async function find(scope: Scope, id: unknown): Promise<ProjectRequest> {
    const found = (await all(scope)).find((r) => r.id === id);
    if (!found)
      throw refuse('not_found', 'No such request.', [], {
        reason: 'request_unknown',
        fix: 'Tell the user that request is not on the studio page any more: someone made the project or removed it.',
      });
    return found;
  }

  /** The owner check, its refusal named for a command, with what the user is told. */
  async function ownerOnly(actor: Person, task: string, fix: string): Promise<void> {
    try {
      await allowOwner(actor, task);
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'forbidden') throw error;
      throw refuse('forbidden', (error as Error).message, [], { reason: 'not_owner', fix });
    }
  }

  /** A name and slug that pass checkProjectInput, or a refusal listing why not. */
  function named(name: unknown, slug: unknown) {
    const checked = checkProjectInput({ name, slug });
    if (!checked.ok) throw refuse('invalid', 'That cannot be a project’s name.', checked.problems);
    return checked.value;
  }

  return {
    /**
     * What New project may do for the actor in the scope's client (Plan),
     * with the name and slug checked. With `request`, the request it
     * answers, which only the owner makes. Studio only.
     */
    async newProjectPlan(scope: Scope, actor: Person | null, input: unknown): Promise<Plan> {
      const by = await allowSetup(scope, actor);
      const i = isRecord(input) ? input : {};
      const request = i.request === undefined ? null : await find(scope, i.request);
      if (request)
        await ownerOnly(
          by,
          'make a project someone asked for',
          'Tell the user it waits on the studio page for the owner, who creates it from there.',
        );
      const name = request ? request.name : i.name;
      const { slug } = named(name, i.project ?? slugOf(name));
      const home = await storedHome(kv);
      const owns = await runsGithub(by);
      const project = await projectAt({ client: scope.client, project: slug });
      const repo = project?.repo ?? null;
      const wanted = home && repoOf(`${home.login}/${newRepoName(scope.client, slug)}`);
      const holders = wanted ? (await projectRepos()).filter((r) => sameRepo(r, wanted)).length : 0;
      const ours = repo && wanted && sameRepo(repo, wanted) ? 1 : 0;
      return {
        may: owns || (home?.kind === 'org' && home.create) ? 'create' : 'request',
        home: home && { login: home.login, kind: home.kind, team: home.team },
        owns,
        name: String(name).trim(),
        slug,
        taken: project && { repo: repo && repoName(repo) },
        repoHeld: holders > ours,
        request,
      };
    },

    /**
     * A project asked for in the scope's client: the name checked (it must
     * make a slug, which Create it uses), refused when the client holds
     * REQUESTS_MAX already or the same name is asked for. Studio only.
     */
    async fileRequest(scope: Scope, actor: Person | null, name: unknown): Promise<ProjectRequest> {
      const by = await allowSetup(scope, actor);
      const checked = named(name, slugOf(name));
      const held = await all(scope);
      if (held.some((r) => sameName(r.name, checked.name)))
        throw refuse('invalid', `${checked.name} is asked for already.`, [], {
          reason: 'already_asked',
          fix: 'Tell the user it is on the studio page already, waiting for the owner.',
        });
      if (held.length >= REQUESTS_MAX)
        throw refuse('invalid', `This client has ${REQUESTS_MAX} projects asked for already.`, [], {
          reason: 'too_many_requests',
          fix: 'Tell the user to ask the studio’s owner to make or remove some of them first.',
        });
      const r: ProjectRequest = {
        id: newId(),
        name: checked.name,
        by: { id: by.id, name: by.name },
        at: now().toISOString(),
      };
      await kv.hset(keyIn(scope), r.id, JSON.stringify(r));
      return r;
    },

    /** Every request of the scope's client, oldest first. Studio only. */
    async listRequests(scope: Scope, actor: Person | null): Promise<ProjectRequest[]> {
      await allowSetup(scope, actor);
      return all(scope);
    },

    /** Removes the request of that id: by the person who asked, or the owner. Answers it. Studio only. */
    async removeRequest(scope: Scope, actor: Person | null, id: unknown): Promise<ProjectRequest> {
      const by = await allowSetup(scope, actor);
      const r = await find(scope, id);
      if (r.by.id !== by.id)
        await ownerOnly(
          by,
          'remove a project someone else asked for',
          `Tell the user only ${r.by.name} or the studio’s owner can remove it.`,
        );
      await kv.hdel(keyIn(scope), r.id);
      return r;
    },
  };
}
