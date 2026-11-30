#!/usr/bin/env node
/// <reference types="node" />
// The people who comment on a project's prototypes in its studio: its
// client's people, each signing in with a one-time link on the client's own
// host. A link signs in one device, then stops working, so a second device
// needs a new link. Studio also adds people from the People tab. Without a
// link to a studio, and with --local, they are this machine's dev store's,
// whose links open nothing anywhere.
import { ACCESS, PERSON_KINDS, type Person, type Scope } from '../core/review/model.ts';
import type { Review } from '../core/review/service.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type ProjectDeps, realProjectDeps } from './lib/linked.ts';
import { cliReview } from './lib/review.ts';

export const spec = {
  name: 'people',
  summary:
    'List or add the people who comment on the deployed prototypes, give them sign-in links, sign them out, revoke them, and set how long they keep access.',
  positionals: [
    {
      name: 'action',
      description:
        'list (default): everyone. add: a new person and their link. link <id>: another one-time link, for another device. sign-out <id>: ends every session and unused link, and gives one new link. revoke <id>: ends their access everywhere. access [id]: with an id and --access, sets that person’s access from now; without an id, reads the default a new Client gets (the client’s own, else the studio’s), or sets the client’s with --access.',
    },
    { name: 'id', description: 'The person, for link, sign-out, revoke and access' },
  ],
  flags: {
    name: { type: 'string', description: 'For add: their name as it shows on comments.' },
    team: {
      type: 'string',
      description:
        "For add: shown beside their name. Absent, the studio's name for studio and the client's name for client.",
    },
    kind: {
      type: 'string',
      default: 'client',
      choices: PERSON_KINDS,
      description:
        'client comments, replies and resolves any thread; studio also deletes any comment, sorts and manages people.',
    },
    access: {
      type: 'string',
      choices: ACCESS,
      description:
        'How long they keep access: 3m, 6m or open. For add, absent means the client’s default for a client (people access reads it) and open for studio.',
    },
    local: {
      type: 'boolean',
      description: 'Use this machine’s dev store, even in a project linked to a studio.',
    },
  },
  output:
    '{ ok, store, studio?, people } or { ok, store, studio?, person, link, next?, notice? } or { ok, store, studio?, person } or { ok, store, studio?, access }; store is studio in a linked project, with studio: { studio, client, host, project }, and notice when a Studio person is added there; local otherwise',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];
type Context = {
  review: Review;
  scope: Scope;
  actor: Person;
  flags: Flags;
  id: string | undefined;
  /** The client's host in a linked project, where its links sign in. */
  host?: string;
};

/** A link on the client's own host; a local one is a path the dev server never asks for. */
const linkFor = (token: string, host?: string) => {
  const path = `/invite/${token}`;
  if (!host)
    return {
      link: path,
      next: 'A local link signs in nowhere: the dev server has no sign-in. Link the project to a studio (design-hub project link) for links people can use.',
    };
  return { link: `https://${host}${path}` };
};

const strip = <T extends { epoch: number }>({ epoch: _e, ...rest }: T) => rest;

function needId(action: string, id: string | undefined): string {
  if (!id)
    throw new CliError(`Name the person: pnpm people ${action} <id>.`, { fix: 'pnpm people lists ids.' });
  return id;
}

const withLink = (r: { person: Person; token: string }, host?: string) => ({
  person: strip(r.person),
  ...linkFor(r.token, host),
});

/** One person's access with an id, else the default for a new Client: read it, or set it with --access. */
async function access({ review, scope, actor, flags, id }: Context) {
  if (id) {
    if (!flags.access) throw new CliError('Say how long: pnpm people access <id> --access 3m|6m|open.');
    return { person: strip(await review.setAccess(scope, actor, id, flags.access)) };
  }
  return {
    access: flags.access
      ? await review.setDefaultAccess(scope, actor, flags.access)
      : await review.defaultAccess(scope, actor),
  };
}

/** What adding a Studio person in a linked project means, in plain words. */
const studioWide = ({ studio, client, host }: { studio: string; client: string; host: string }) =>
  `A Studio person sees every client of studio ${studio}, not only ${client}: every project, comment and person. This link signs them in on ${host}. For someone who should see ${client} alone, add them with --kind client.`;

const ACTIONS: Record<string, (c: Context) => Promise<Record<string, unknown>>> = {
  list: async ({ review, scope, actor }) => ({ people: (await review.listPeople(scope, actor)).map(strip) }),
  add: async ({ review, scope, actor, flags, host }) =>
    withLink(
      await review.addPerson(scope, actor, {
        name: flags.name,
        team: flags.team,
        kind: flags.kind,
        access: flags.access,
      }),
      host,
    ),
  link: async ({ review, scope, actor, id, host }) =>
    withLink(await review.newLink(scope, actor, needId('link', id)), host),
  'sign-out': async ({ review, scope, actor, id, host }) =>
    withLink(await review.signOutEverywhere(scope, actor, needId('sign-out', id)), host),
  revoke: async ({ review, scope, actor, id }) => ({
    person: strip(await review.revoke(scope, actor, needId('revoke', id))),
  }),
  access,
};

export async function run(
  { positionals: [action = 'list', id], flags }: Args<typeof spec>,
  deps: ProjectDeps,
): Promise<Record<string, unknown>> {
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!act)
    throw new CliError(`Unknown action ${action}.`, { fix: 'list, add, link, sign-out, revoke or access' });
  const found = await cliReview(flags.local, deps);
  const { review, store, scope } = found;
  // A linked project's links sign in on its client's own host, and nowhere else.
  const done = await act({ review, scope, actor: found.actor, flags, id, host: found.studio?.host });
  return {
    store,
    ...(found.studio ? { studio: found.studio } : {}),
    ...done,
    ...(found.studio && action === 'add' && flags.kind === 'studio'
      ? { notice: studioWide(found.studio) }
      : {}),
  };
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
