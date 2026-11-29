#!/usr/bin/env node
/// <reference types="node" />
// The people who comment on the deployed prototypes. The first Studio person
// is added from here; after that, Studio adds people from the People tab.
// Each person signs in with a one-time link: it signs in one device, then
// stops working, so a second device needs a new link. In a project linked to
// a studio they are its client's people, and every link is on the client's
// own host.
import { ACCESS, PERSON_KINDS, type Person, type Scope } from '../core/review/model.ts';
import type { Review } from '../core/review/service.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type ProjectDeps, realProjectDeps } from './lib/linked.ts';
import { cliActor, cliReview } from './lib/review.ts';

export const spec = {
  name: 'people',
  summary:
    'List or add the people who comment on the deployed prototypes, give them sign-in links, sign them out, revoke them, and set how long they keep access.',
  positionals: [
    {
      name: 'action',
      description:
        'list (default): everyone. add: a new person and their link. link <id>: another one-time link, for another device. sign-out <id>: ends every session and unused link, and gives one new link. revoke <id>: ends their access everywhere. access [id]: with an id and --access, sets that person’s access from now; without an id, reads the project default, or sets it with --access.',
    },
    { name: 'id', description: 'The person, for link, sign-out, revoke and access' },
  ],
  flags: {
    name: { type: 'string', description: 'For add: their name as it shows on comments.' },
    team: { type: 'string', description: "For add: the studio, or the client's company." },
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
        'How long they keep access: 3m, 6m or open. For add, absent means the project default for a client and open for studio.',
    },
    site: {
      type: 'string',
      description:
        'The deployed URL, so the link prints whole. Not in a project linked to a studio, whose links are on its client’s own host.',
    },
    local: {
      type: 'boolean',
      description: 'Use the local dev store even when the deployed one is configured.',
    },
  },
  output:
    '{ ok, store, studio?, people } or { ok, store, studio?, person, link, notice? } or { ok, store, studio?, person } or { ok, store, studio?, access }; store is studio in a linked project, with studio: { studio, client, host, project }, and notice when a Studio person is added there',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];
type Context = { review: Review; scope: Scope; actor: Person; flags: Flags; id: string | undefined };

const linkFor = (token: string, site?: string) => {
  const path = `/invite/${token}`;
  if (!site) return { link: path, next: 'Prefix the link with the deployed URL, or pass --site <url>.' };
  try {
    return { link: new URL(path, site).href };
  } catch {
    throw new CliError('--site takes a URL.', { got: site });
  }
};

const strip = <T extends { epoch: number }>({ epoch: _e, ...rest }: T) => rest;

function needId(action: string, id: string | undefined): string {
  if (!id)
    throw new CliError(`Name the person: pnpm people ${action} <id>.`, { fix: 'pnpm people lists ids.' });
  return id;
}

const withLink = (r: { person: Person; token: string }, site?: string) => ({
  person: strip(r.person),
  ...linkFor(r.token, site),
});

/** One person's access with an id, else the project default: read it, or set it with --access. */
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
  add: async ({ review, scope, actor, flags }) =>
    withLink(
      await review.addPerson(scope, actor, {
        name: flags.name,
        team: flags.team,
        kind: flags.kind,
        access: flags.access,
      }),
      flags.site,
    ),
  link: async ({ review, scope, actor, flags, id }) =>
    withLink(await review.newLink(scope, actor, needId('link', id)), flags.site),
  'sign-out': async ({ review, scope, actor, flags, id }) =>
    withLink(await review.signOutEverywhere(scope, actor, needId('sign-out', id)), flags.site),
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
  if (flags.local && flags.site)
    throw new CliError(
      '--local and --site do not go together: a local link opens nothing on the deployed site.',
      {
        fix: 'Drop --site for a local link, or drop --local to use the deployed store.',
      },
    );
  const found = await cliReview(flags.local, deps);
  const { review, store, scope } = found;
  // A link made in the local store opens nothing on the deployed site, so never print one under its URL.
  if (flags.site && store === 'local')
    throw new CliError('--site names the deployed site, but its store is not configured here.', {
      fix: 'KV_REST_API_URL and KV_REST_API_TOKEN are missing from .env: pnpm bootstrap --vercel <project> --review puts them there. For a local link, pass --local without --site.',
    });
  // A linked project's links sign in on its client's own host, and nowhere else.
  if (flags.site && found.studio)
    throw new CliError('This project is linked to a studio: its links are on its client’s own host.', {
      fix: 'Drop --site.',
    });
  const site = found.studio ? `https://${found.studio.host}` : flags.site;
  const done = await act({ review, scope, actor: cliActor(), flags: { ...flags, site }, id });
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
