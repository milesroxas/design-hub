/// <reference types="node" />
// The review service from the command line. In a project linked to a studio
// (`.design-hub/studio.json`) it is that studio over the Mac door (M2,
// M15): every op goes to `/api/mac` at the address this Mac joined the
// studio of the link's id at, with this Mac's token (M16), and the site acts
// as the person the token belongs to, in the link's client and project.
// `share` uses the same door (openDoor). No store is opened here and no
// studio folder read: the keys stay in the studio's folder, for the `studio`
// commands, `client add` and `people --studio`. A Mac that has not joined that studio stops, and never
// falls back to the keys. Otherwise, and with --local, it is this machine's
// store, the one `design-hub dev` uses, in its one scope, as the local
// actor. Credentials a project's .env may still hold for a store of its
// own are never read. In a studio folder there is no project to act in, so
// the review commands stop before anything is opened.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Access,
  type Comment,
  KEY_HOLDER,
  NOT_THE_STUDIO,
  type Person,
  type Scope,
} from '../../core/review/model.ts';
import {
  createReview,
  type HostScope,
  NO_CLIENT,
  NO_PROJECT,
  type Review,
} from '../../core/review/service.ts';
import { jevTriager } from '../../core/review/triage.ts';
import { checks } from '../../server/checks.ts';
import { readEnv } from '../../server/env.ts';
import { fileKV } from '../../server/file-kv.ts';
import { LOCAL_SCOPE, LOCAL_STORE, localStudio } from '../../server/local.ts';
import { CliError } from './cli.ts';
import { readItem } from './keychain.ts';
import { type ProjectDeps, readLink, realProjectDeps } from './linked.ts';
import { macCall } from './mac.ts';
import { isStudioFolder, joinedOf, STUDIO_FILE } from './studios.ts';

/** A person as an answer shows them: everything but the session epoch. */
export type Shown = Omit<Person, 'epoch'>;

/**
 * What the review commands ask of a review, as one interface: the service
 * on this machine's store meets it as it is, and the studio over the Mac
 * door (doorReview) does too. Over the door, `scope`, `at` and `actor` are
 * the door's own: the link's client and project, and the token's person.
 */
export type ProjectReview = {
  allComments(scope: Scope, actor: Person | null): Promise<Comment[]>;
  locate(
    scope: Scope,
    actor: Person | null,
    id: string,
  ): Promise<{ prototype: string; comment: Comment } | null>;
  resolve(
    scope: Scope,
    actor: Person | null,
    input: { prototype: string; id: string; resolved: boolean },
  ): Promise<Comment>;
  retriage(
    scope: Scope,
    actor: Person | null,
    input: { prototype: string; id: string; triage?: unknown; states?: unknown },
  ): Promise<Comment>;
  listPeople(at: HostScope, actor: Person | null): Promise<Shown[]>;
  revoke(at: HostScope, actor: Person | null, id: string): Promise<Shown>;
  setAccess(at: HostScope, actor: Person | null, id: string, access: unknown): Promise<Shown>;
  setEmail(at: HostScope, actor: Person | null, id: string, email: unknown): Promise<Shown>;
  defaultAccess(scope: Scope, actor: Person | null): Promise<Access>;
  setDefaultAccess(scope: Scope, actor: Person | null, access: unknown): Promise<Access>;
};

/** One op through the Mac door, in the place the door was opened for: the site's answer, or the refusal as a command shows it. */
export type DoorCall = (op: string, fields?: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Where a linked project's command acts: the studio's address this Mac joined it at, the client and the project. */
type Where = { address: string; client: string; project: string };

/**
 * `actor` is who the CLI acts as on this machine's store, the local actor;
 * over the door it is null, since the site acts as the token's person.
 */
export type CliReview =
  | { review: Review; store: 'local'; scope: Scope; actor: Person; studio?: undefined; call?: undefined }
  | { review: ProjectReview; store: 'studio'; scope: Scope; actor: null; studio: Where; call: DoorCall };

/** This machine's store, the dev server's, in its one scope. */
function localReview(root: string): CliReview {
  const triage = jevTriager(readEnv(root).TYPESAFE_API_KEY ?? '', checks);
  return {
    review: createReview(fileKV(LOCAL_STORE), { triage }),
    store: 'local',
    scope: LOCAL_SCOPE,
    actor: cliActor(),
  };
}

/**
 * The address of a studio this machine holds the folder of, found by its
 * id, for the one command a Mac that has not joined it runs: only to name
 * that command, on the way to stopping. Nothing is sent to it.
 */
function ownAddress(home: string, id: string): string | null {
  const file = join(home, 'studios.json');
  try {
    const list = JSON.parse(readFileSync(file, 'utf8')) as { studios?: Record<string, { dir?: unknown }> };
    for (const { dir } of Object.values(list.studios ?? {})) {
      const config =
        typeof dir === 'string' && existsSync(join(dir, STUDIO_FILE)) ? join(dir, STUDIO_FILE) : null;
      const studio = config
        ? (JSON.parse(readFileSync(config, 'utf8')) as { id?: unknown; apex?: unknown })
        : null;
      if (studio?.id === id && typeof studio.apex === 'string') return `studio.${studio.apex}`;
    }
  } catch {
    // No list, or one that does not read: the command names the invite's address instead.
  }
  return null;
}

/**
 * The stop for a Mac that has not joined the studio a link names (M2): no
 * project command falls back to the keys. The command it names is `join`,
 * at the studio's address when this machine holds the studio's folder,
 * else the invite's; and what the owner does first when the studio's Mac
 * door is not deployed yet.
 */
function notJoined(home: string, id: string): CliError {
  const address = ownAddress(home, id);
  const join = `design-hub join --studio ${address ?? '<the studio’s address, from your invite>'}`;
  return new CliError('This Mac needs to join your studio once.', {
    code: 'not_joined',
    ...(address ? { join } : {}),
    fix: `Run ${join}, show the user the code it prints, and once they press Allow run it again with --wait 100. Then run this again. If join says the studio needs updating, the studio’s Mac door is not deployed yet. The owner first runs pnpm add @milesroxas/design-hub@latest in the studio folder, then design-hub studio deploy, and joins after that.`,
  });
}

/** What the CLI makes of a refusal from the door, by its status and the site's words. */
function refusal(
  status: number,
  body: Record<string, unknown>,
  place: Record<string, unknown>,
  address: string,
) {
  const said = typeof body.error === 'string' ? body.error : 'The studio refused.';
  if (status === 401)
    return new CliError(said, {
      code: 'mac_refused',
      fix: `Run design-hub join --studio ${address}, then try again. If this Mac was removed, or its person no longer has access, ask the studio’s owner.`,
    });
  if (status === 404 && said === NO_CLIENT)
    return new CliError(
      `Client ${place.client} is not in the studio, is archived, or is still being added. Nothing was changed.`,
      {
        code: 'client_unknown',
        fix: `Link the project to a client the studio has. The owner adds a client, or finishes adding it, with design-hub client add ${place.client} in the studio folder.`,
      },
    );
  if (status === 404 && said === NO_PROJECT)
    return new CliError(
      `The studio has no project ${place.project} for client ${place.client}; nothing was changed.`,
      {
        code: 'project_unknown',
        fix: `design-hub project link --studio ${address} --client ${place.client} --project ${place.project} makes it.`,
      },
    );
  if (status === 404 && said === NOT_THE_STUDIO)
    return new CliError(`The studio is no longer at ${address}.`, {
      code: 'mac_refused',
      fix: 'Run design-hub join --studio <the address from the invite> again. If the invite gives this address, ask the studio’s owner where the studio is now.',
    });
  return otherRefusal(status, body, said);
}

/**
 * Any other refusal, as the site said it: its words, the reason by name it
 * gives (`code`: a share another person sent first, the file budget, a share
 * over a cap, no file store, the studio down), its problems and its fix.
 */
function otherRefusal(status: number, body: Record<string, unknown>, said: string) {
  const problems = Array.isArray(body.problems) && body.problems.length ? { problems: body.problems } : {};
  const later = status === 429 || status === 503 ? 'Try again in a minute.' : null;
  const fix = typeof body.fix === 'string' ? body.fix : later;
  const code = typeof body.code === 'string' ? body.code : status === 503 ? 'studio_down' : null;
  return new CliError(said, { ...(code ? { code } : {}), ...problems, ...(fix ? { fix } : {}) });
}

/**
 * The Mac door to the joined studio of id `id`, for ops in `place`: its
 * token from the Keychain, sent only to the address `join` recorded for
 * that id (M16), never one a project names. A studio this Mac has not
 * joined stops (notJoined) before anything is sent.
 */
export function openDoor(
  deps: Pick<ProjectDeps, 'home' | 'mac'>,
  id: string,
  place: Record<string, unknown>,
): { address: string; call: DoorCall } {
  const joined = joinedOf(deps.home, id);
  const token = joined ? readItem(deps.mac.security, 'token', id) : null;
  if (!joined || !token) throw notJoined(deps.home, id);
  const { address, owner } = joined;
  const call: DoorCall = async (op, fields = {}) => {
    const { status, body } = await macCall(
      deps.mac.fetch,
      address,
      op,
      { ...fields, ...place },
      { token, owner },
    );
    if (status !== 200) throw refusal(status, body, place, address);
    return body;
  };
  return { address, call };
}

/** The studio's review over the door, as ProjectReview: each method one op, in the door's place, as its person. */
function doorReview(call: DoorCall): ProjectReview {
  return {
    allComments: async () => (await call('comments.list')).comments as Comment[],
    locate: async (_scope, _actor, id) =>
      ((await call('comments.locate', { id })).found ?? null) as {
        prototype: string;
        comment: Comment;
      } | null,
    resolve: async (_scope, _actor, input) => (await call('comment.resolve', input)).comment as Comment,
    retriage: async (_scope, _actor, input) => (await call('comment.triage', input)).comment as Comment,
    listPeople: async () => (await call('people.list')).people as Shown[],
    revoke: async (_at, _actor, id) => (await call('people.revoke', { id })).person as Shown,
    setAccess: async (_at, _actor, id, access) =>
      (await call('people.access', { id, access })).person as Shown,
    setEmail: async (_at, _actor, id, email) => (await call('people.email', { id, email })).person as Shown,
    defaultAccess: async () => (await call('access.get')).access as Access,
    setDefaultAccess: async (_scope, _actor, access) =>
      (await call('access.set', { access })).access as Access,
  };
}

/**
 * The review a command acts on, and the scope it acts in: a linked
 * project's studio over the Mac door, else this machine's store. --local is
 * always this machine's. Nothing is sent until the command's first op.
 */
export async function cliReview(local: boolean, deps: ProjectDeps = realProjectDeps()): Promise<CliReview> {
  if (local) return localReview(deps.root);
  const link = readLink(deps.root);
  if (!link) {
    if (isStudioFolder(deps.root))
      throw new CliError('This is a studio folder: people and comments belong to a project linked to it.', {
        code: 'studio_folder',
        fix: 'Run this in the project, once it is linked: design-hub project link --studio <slug> --client <slug> --project <slug>. A client’s first person comes from design-hub client add.',
      });
    return localReview(deps.root);
  }
  const { client, project } = link;
  const door = openDoor(deps, link.id, { client, project });
  return {
    review: doorReview(door.call),
    store: 'studio',
    scope: { client, project },
    actor: null,
    studio: { address: door.address, client, project },
    call: door.call,
  };
}

/** The local actor: who `--local` and `design-hub dev` act as on this machine's own store. */
const cliActor = () => localStudio(KEY_HOLDER, 'CLI');
