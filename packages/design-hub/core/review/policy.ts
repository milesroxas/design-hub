// Who may do what. Studio runs the review: it adds and revokes people,
// deletes any comment, corrects triage, sets which prototypes are
// client-facing, and sets up clients, their projects and their builds. A Client comments, replies, edits
// and deletes what they wrote, and resolves or reopens any client-facing
// thread, because clients work alongside others in their own organisation.
// An internal thread does not exist for a Client: every action on one is
// refused. A revoked person, or a visitor who is not signed in, may do
// nothing here. Nor may anyone outside the op's scope: a Client works only in
// their own client, and the service answers anything outside it as not found.
// Of Studio, only the owner runs the studio's own people (`studio`, M13): adds
// them, gives them links, signs them out, revokes them, sets their access
// and address, and sets the studio's access default. A member does
// everything else Studio does, a client's people included.
import {
  type Audience,
  type Comment,
  INTERNAL_SPACE,
  KEY_HOLDER,
  type Person,
  type PersonKind,
  type Role,
  type Scope,
} from './model.ts';

export type Action =
  | 'read'
  | 'comment'
  | 'edit'
  | 'delete'
  | 'resolve'
  | 'triage'
  | 'people'
  | 'audience'
  | 'setup'
  | 'studio';

/**
 * Only what the rules read, so the browser's signed-in person (no epoch) is
 * checked by the same rules. `role` is read from the studio's owner
 * (roleOf), never stored: absent, the actor is no owner.
 */
type Actor = Pick<Person, 'id' | 'kind' | 'revokedAt' | 'client' | 'clients'> & { role?: Role | null };

/**
 * Whether a person is Studio who sees every client: Studio, with no client
 * of their own and `clients: 'all'`. Anything else (a value other than
 * `'all'`, which nothing writes yet) sees no client: it fails closed.
 */
export const isStudioWide = (p: Pick<Person, 'kind' | 'client' | 'clients'>): boolean =>
  p.kind === 'studio' && p.client === null && p.clients === 'all';

/**
 * Whether an op in `scope` is the actor's at all: Studio works in every
 * client, a Client only in their own. A person whose kind and client
 * disagree (Studio with a client, a Client with none) is in no scope, and
 * so is every op on a scope that names no client: it fails closed here.
 * The internal space is Studio's alone (internal.md, I2): no Client is in
 * it, whatever their record says.
 */
/**
 * Whether a client's things have audiences: internal or client-facing, and
 * Studio's Client view to check them. The internal space has no client, so
 * none (internal.md, I2): Studio sees all of it as Studio, always.
 */
export const hasAudiences = (scope: Pick<Scope, 'client'>): boolean => scope.client !== INTERNAL_SPACE;

export function inScope(actor: Pick<Person, 'kind' | 'client' | 'clients'>, scope: Scope): boolean {
  if (typeof scope.client !== 'string' || scope.client === '') return false;
  if (actor.kind === 'studio') return isStudioWide(actor);
  return scope.client !== INTERNAL_SPACE && actor.client === scope.client;
}

/**
 * A Studio person's role, given the studio's owner (`settings.owner`, a
 * person's id, or null while none is set): the owner, the commands that
 * hold the keys (KEY_HOLDER), and, while no owner is set, every Studio
 * person, as before roles existed; anyone else Studio is a member. A Client
 * has none.
 */
export function roleOf(actor: Pick<Person, 'id' | 'kind' | 'client'>, owner: string | null): Role | null {
  if (actor.kind !== 'studio' || actor.client !== null) return null;
  return owner === null || actor.id === owner || actor.id === KEY_HOLDER ? 'owner' : 'member';
}

/** Whether the actor runs the studio's own people (M13): a live Studio person who sees every client, as its owner. */
export const ownsStudio = (actor: Actor | null): boolean =>
  !!actor && !actor.revokedAt && isStudioWide(actor) && actor.role === 'owner';

/** Whether a comment reaches a Client. Only the exact value counts, so a record without one stays inside. */
const clientFacing = (c: Pick<Comment, 'audience'>) => c.audience === 'client';

/**
 * `root` is the thread acted on, `subject` the comment in it when that is a
 * reply (edit or delete one); without `subject`, the root is the subject.
 * Without a root, the action is on no thread: listing, or a new thread.
 */
export function can(
  actor: Actor | null,
  scope: Scope,
  action: Action,
  root?: Comment,
  subject?: Comment,
): boolean {
  if (!actor || actor.revokedAt || !inScope(actor, scope)) return false;
  const studio = actor.kind === 'studio';
  if (!studio && [root, subject].some((c) => c && !clientFacing(c))) return false;
  const own = (subject ?? root)?.author.id === actor.id;
  switch (action) {
    case 'read':
    case 'comment':
    case 'resolve':
      return true;
    case 'edit':
      return own;
    case 'delete':
      return own || studio;
    // The internal space has no people of its own: the studio's are run on the studio's host (I5).
    case 'people':
      return studio && scope.client !== INTERNAL_SPACE;
    case 'triage':
    case 'audience':
    case 'setup':
      return studio;
    case 'studio':
      return ownsStudio(actor);
  }
}

/**
 * The view a person gets: their own kind, or a narrower one they ask for.
 * Studio may look as a Client does (Client view); a Client asking for
 * Studio's still gets a Client's, so the view is never wider than the person.
 */
export function viewOf(actor: Pick<Person, 'kind'> | null, viewAs?: PersonKind | null): PersonKind {
  return actor?.kind === 'studio' && viewAs !== 'client' ? 'studio' : 'client';
}

/**
 * The comments a view may see. Studio sees all. A Client sees a client-facing
 * thread and its client-facing replies; a reply whose thread is not among
 * them is not seen either.
 */
export function visibleTo(viewAs: PersonKind, comments: Comment[]): Comment[] {
  if (viewAs === 'studio') return comments;
  const roots = new Set(comments.filter((c) => c.thread === c.id && clientFacing(c)).map((c) => c.id));
  return comments.filter((c) => clientFacing(c) && roots.has(c.thread));
}

/** A new thread's audience: a Client's is always client-facing; Studio's is internal unless Studio asks otherwise. */
export function audienceFor(actor: Pick<Person, 'kind'>, asked: Audience | null): Audience {
  return actor.kind === 'studio' ? (asked ?? 'internal') : 'client';
}
