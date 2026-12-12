#!/usr/bin/env node
/// <reference types="node" />
// The people who comment on a project's prototypes in its studio: its
// client's people, each signing in with a one-time link on the client's own
// host, and the studio's own people. A link signs in one device, then stops
// working, so a second device needs a new link. In a linked project they are
// its client's, reached through the Mac door as the person this Mac works as
// (M2): the site makes each link, on the client's host, and mails a new
// person with an address their invite when the studio sends mail, unless
// --no-mail, the yes the People tab asks for. The door never adds or changes
// a Studio person (M15). In the studio folder, or with --studio, people are
// the studio's own, with the keys its folder holds: that is how the owner
// gives a Studio person, themselves too, a new link without a session; their
// links are on the studio's own host (studio.<apex>) once it answers, and the
// studio's .env says whether it mails. Studio also adds people from the
// People tab and the studio hub. Without a link to a studio, and with
// --local, they are this machine's dev store's, whose links open nothing
// anywhere.
import { ACCESS, PERSON_KINDS, type Person, STUDIO_SITE } from '../core/review/model.ts';
import type { HostScope, Review } from '../core/review/service.ts';
import { localStudio } from '../server/local.ts';
import { type Mailed, type Mailer, sendInvite } from '../server/mailer.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type ProjectDeps, readLink, realProjectDeps } from './lib/linked.ts';
import { COPY_FLAG } from './lib/links.ts';
import { cliReview, type DoorCall, type ProjectReview, type Shown } from './lib/review.ts';
import { openReview } from './lib/studio-deps.ts';
import { findStudio, isStudioFolder, studioHost } from './lib/studios.ts';

export const spec = {
  name: 'people',
  summary:
    'List or add the people who comment on the deployed prototypes, give them sign-in links, sign them out, revoke them, set how long they keep access, and set the address they sign in with by email.',
  positionals: [
    {
      name: 'action',
      description:
        'list (default): everyone. add: a new person and their link. link <id>: another one-time link, for another device. sign-out <id>: ends every session and unused link, and gives one new link. revoke <id>: ends their access everywhere. email <id>: sets or changes their address with --email, or clears it with --clear. github <id>: in the studio folder or with --studio, sets or changes a Studio person’s GitHub username with --github, or clears it with --clear; their waiting GitHub changes for the old name are dropped. access [id]: with an id and --access, sets that person’s access from now; without an id, reads the default a new Client gets (in a project the client’s own, else the studio’s; in the studio folder or with --studio the studio’s), or sets it with --access.',
    },
    { name: 'id', description: 'The person, for link, sign-out, revoke, email, github and access' },
  ],
  flags: {
    copy: COPY_FLAG,
    name: { type: 'string', description: 'For add: their name as it shows on comments.' },
    team: {
      type: 'string',
      description:
        "For add: shown beside their name. Absent, the studio's name for studio and the client's name for client.",
    },
    kind: {
      type: 'string',
      choices: PERSON_KINDS,
      description:
        'client comments, replies and resolves any thread; studio also deletes any comment, sorts, manages people and sees every client at studio.<apex>. Absent: client in a project, studio in the studio folder or with --studio, which take studio only. A linked project adds client people only: a Studio person is added on studio.<apex>, or with --studio in the studio folder.',
    },
    access: {
      type: 'string',
      choices: ACCESS,
      description:
        'How long they keep access: 3m, 6m or open. For add, absent means the client’s default for a client (people access reads it) and open for studio.',
    },
    email: {
      type: 'string',
      description:
        'For add and email: the address they sign in with by email, kept lower case. Optional: without one they sign in by link only. Within one client, or the studio’s own people, one person holds an address.',
    },
    github: {
      type: 'string',
      description:
        'For add and github, Studio people only (the studio folder or --studio): their GitHub username, so the studio gives them write access to its repos. Optional on add: absent, it is filled from gh on their Mac when they join. Never the studio’s own GitHub account or another person’s.',
    },
    clear: {
      type: 'boolean',
      description:
        'For email: removes their address, so they sign in by link only. For github: removes their username.',
    },
    'no-mail': {
      type: 'boolean',
      description:
        'For add: do not email them their link. Absent, a person with --email is mailed it when the studio sends mail (RESEND_API_KEY and MAIL_FROM in its .env), and mailed says how that went.',
    },
    studio: {
      type: 'string',
      description:
        'The studio whose own people these are, by slug, from anywhere on this machine; in the studio folder it is that studio. Their links are on studio.<apex>. Client people are a project’s: run people in the project linked to their client.',
    },
    local: {
      type: 'boolean',
      description: 'Use this machine’s dev store, even in a project linked to a studio.',
    },
  },
  output:
    '{ ok, store, studio?, people } or { ok, store, studio?, person, link, mailed?, next?, notice? } or { ok, store, studio?, person } or { ok, store, studio?, access }; store is studio in a linked project, with studio: { address, client, project } (address: the studio this Mac joined), and the link on the client’s host; store is studio with studio: { studio, host } for the studio’s own people (the studio folder or --studio), with notice when one is added in a project linked to that studio; local otherwise. mailed, on add: sent (Resend took the invite; have them check spam if it does not show), refused or down (it did not go: send the link yourself), or off (none was sent). A linked project on a Mac that has not joined its studio: { ok: false, code: not_joined, join?, fix }.',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];

/** What an action that gives a link answers: the person, their link (or a local path, with next), and for add how mail went. */
type Given = { person: Shown; link: string; next?: string; mailed?: Mailed };

/**
 * The actions that give a link. On this machine's stores the service makes
 * the person or the link and this command puts it on a host and mails the
 * invite; over the Mac door the site does all three, as the studio hub does.
 */
type Issuer = {
  add(input: Record<string, unknown>): Promise<Given>;
  link(id: string): Promise<Given>;
  signOut(id: string): Promise<Given>;
};

type Context = {
  review: ProjectReview;
  /** Where the people are: a project's client, or the studio's own (STUDIO_SITE). */
  at: HostScope;
  /** Who acts: the CLI on a store it holds; null over the door, where the token's person does. */
  actor: Person | null;
  flags: Flags;
  id: string | undefined;
  issue: Issuer;
  /** The studio's whole service, where people are the studio's own: its access default is read and set there alone. */
  own: Review | null;
};

/** A link on the host it signs in on; a local one is a path the dev server never asks for. */
const linkFor = (token: string, host?: string) => {
  const path = `/invite/${token}`;
  if (!host)
    return {
      link: path,
      next: 'A local link signs in nowhere: the dev server has no sign-in. Link the project to a studio (design-hub project link) for links people can use.',
    };
  return { link: `https://${host}${path}` };
};

const shown = ({ epoch: _e, ...rest }: Shown & { epoch?: number }): Shown => rest;

function needId(action: string, id: string | undefined): string {
  if (!id)
    throw new CliError(`Name the person: pnpm people ${action} <id>.`, { fix: 'pnpm people lists ids.' });
  return id;
}

/** Where a store this machine holds puts a link and an invite. */
type Hosts = {
  /** The host a person's link signs them in on, or undefined for the dev store's, which has none. */
  hostFor: (person: Person) => Promise<string | undefined>;
  /** The studio's mailer, or null: the dev store's, or a studio whose .env has no mail key. */
  mailer: Mailer | null;
  /** The host a person signs in on by email, named in their invite, or undefined where none is mailed. */
  homeFor: (person: Person) => Promise<string | undefined>;
};

/** The actions that give a link, on a store this machine holds: the service's, then the host, then the invite. */
function serviceIssuer(review: Review, at: HostScope, actor: Person, hosts: Hosts, noMail: boolean): Issuer {
  const given = async (r: { person: Person; token: string }) => ({
    person: shown(r.person),
    ...linkFor(r.token, await hosts.hostFor(r.person)),
  });
  /**
   * The invite to a new person with an address (email.md, E10), unless
   * --no-mail or the studio has no mailer: their link, on the host they sign
   * in on (homeFor).
   */
  const invite = async ({ person, token }: { person: Person; token: string }): Promise<Mailed> => {
    if (noMail || !hosts.mailer || !person.email) return 'off';
    const home = await hosts.homeFor(person);
    return home ? sendInvite(hosts.mailer, review, { ...person, email: person.email }, token, home) : 'off';
  };
  return {
    async add(input) {
      const added = await review.addPerson(at, actor, input);
      return { ...(await given(added)), mailed: await invite(added) };
    },
    link: async (id) => given(await review.newLink(at, actor, id)),
    signOut: async (id) => given(await review.signOutEverywhere(at, actor, id)),
  };
}

/** The actions that give a link, over the Mac door: the site makes each link whole and mails the invite. */
function doorIssuer(call: DoorCall, noMail: boolean): Issuer {
  const given = ({ person, link, mailed }: Record<string, unknown>): Given => ({
    person: person as Shown,
    link: String(link),
    ...(mailed === undefined ? {} : { mailed: mailed as Mailed }),
  });
  return {
    add: async (input) => given(await call('people.add', { ...input, mail: !noMail })),
    link: async (id) => given(await call('people.link', { id })),
    signOut: async (id) => given(await call('people.signOut', { id })),
  };
}

/** One person's access with an id, else the default for a new Client: read it, or set it with --access. */
async function access({ review, own, at, actor, flags, id }: Context) {
  if (id) {
    if (!flags.access) throw new CliError('Say how long: pnpm people access <id> --access 3m|6m|open.');
    return { person: shown(await review.setAccess(at, actor, id, flags.access)) };
  }
  if (at === STUDIO_SITE) {
    if (!own) throw new CliError('The studio’s own default is set in the studio folder, or with --studio.');
    return {
      access: flags.access ? await own.setStudioAccess(actor, flags.access) : await own.studioAccess(actor),
    };
  }
  return {
    access: flags.access
      ? await review.setDefaultAccess(at, actor, flags.access)
      : await review.defaultAccess(at, actor),
  };
}

/**
 * Sets or changes a Studio person's GitHub username with --github, or clears
 * it with --clear (the studio folder or --studio, as the owner). Their
 * waiting changes for the old name leave the list; the new name's wait.
 */
async function github({ own, actor, flags, id }: Context) {
  const person = needId('github', id);
  if (!own) throw new CliError('A GitHub username is set in the studio folder, or with --studio.');
  if ((flags.github === undefined) === !flags.clear)
    throw new CliError('Give --github <username> or --clear.', {
      fix: 'pnpm people github <id> --github max-example, or pnpm people github <id> --clear.',
    });
  return {
    person: shown(await own.setGithub(STUDIO_SITE, actor, person, flags.clear ? null : flags.github)),
  };
}

/** Sets or changes one person's address with --email, or clears it with --clear; never both, never neither. */
async function email({ review, at, actor, flags, id }: Context) {
  const person = needId('email', id);
  if ((flags.email === undefined) === !flags.clear)
    throw new CliError('Give an address or clear it, one of the two.', {
      fix: 'pnpm people email <id> --email name@example.com, or pnpm people email <id> --clear.',
    });
  return { person: shown(await review.setEmail(at, actor, person, flags.clear ? null : flags.email)) };
}

/** What adding a Studio person with --studio in a project linked to that studio means, in plain words. */
const studioWide = ({ studio, client }: { studio: string; client: string }, link: string) =>
  `A Studio person sees every client of studio ${studio}, not only ${client}: every project, comment and person. This link signs them in on ${new URL(link).host}. For someone who should see ${client} alone, add them in this project with --kind client and no --studio.`;

/** The actions that print a link: a run that cannot print one is refused before any of them writes. */
const LINKING = new Set(['add', 'link', 'sign-out']);

const ACTIONS: Record<string, (c: Context) => Promise<Record<string, unknown>>> = {
  list: async ({ review, at, actor }) => ({ people: (await review.listPeople(at, actor)).map(shown) }),
  add: async (c) =>
    c.issue.add({
      name: c.flags.name,
      team: c.flags.team,
      kind: c.flags.kind ?? (c.at === STUDIO_SITE ? 'studio' : 'client'),
      access: c.flags.access,
      email: c.flags.email,
      ...(c.flags.github === undefined ? {} : { github: c.flags.github }),
    }),
  link: (c) => c.issue.link(needId('link', c.id)),
  'sign-out': (c) => c.issue.signOut(needId('sign-out', c.id)),
  revoke: async ({ review, at, actor, id }) => ({
    person: shown(await review.revoke(at, actor, needId('revoke', id))),
  }),
  email,
  github,
  access,
};

/**
 * The studio's own host while it answers (its proof passed in `studio
 * create` or `studio deploy`), else null: no link may be printed for a host
 * that is not yet the studio site.
 */
async function answeringStudioHost(review: Review, actor: Person, apex: string): Promise<string | null> {
  return (await review.studioHostProven(actor)) ? studioHost(apex) : null;
}

/**
 * Where a run acts and who it acts as, with what it reports of the place.
 * `canLink` refuses, before anything is written, a run that could make a link
 * and print it nowhere.
 */
type Found = Omit<Context, 'flags' | 'id'> & {
  store: 'local' | 'studio';
  studio?: Record<string, string>;
  canLink?: () => Promise<void>;
};

/**
 * The studio's own people (`--studio`, or the studio folder): its store, once
 * its mark says it is its own, at the studio's own host, with the keys the
 * studio's folder holds, as the owner. Client people are a project's, so
 * --kind client is refused here before anything is opened.
 */
async function studioPeople(flags: Flags, deps: ProjectDeps): Promise<Found> {
  if (flags.local)
    throw new CliError('--studio and --local name two different stores.', {
      fix: 'Drop one: --studio for the studio’s own people, --local for this machine’s dev store.',
    });
  if (flags.kind === 'client')
    throw new CliError('Client people belong to a client: none is named here.', {
      code: 'studio_people',
      fix: 'Run people add in a project linked to the client (design-hub project link), or give a new client its first person with design-hub client add.',
    });
  // Without --studio, the studio folder this runs in (the project root a command is given).
  const studio = findStudio(deps.home, flags.studio, deps.root);
  const review = await openReview(deps, studio);
  const actor = localStudio('cli', studio.config.name);
  const { slug, apex } = studio.config;
  const host = async () => studioHost(apex);
  return {
    review,
    own: review,
    actor,
    at: STUDIO_SITE,
    store: 'studio',
    studio: { studio: slug, host: studioHost(apex) },
    // Checked before the action runs (canLink), so a person, a link or a sign out is never made for no link.
    issue: serviceIssuer(
      review,
      STUDIO_SITE,
      actor,
      { hostFor: host, mailer: deps.mailer(studio), homeFor: host },
      flags['no-mail'],
    ),
    async canLink() {
      if (await answeringStudioHost(review, actor, apex)) return;
      throw new CliError(`${studioHost(apex)} does not answer yet; nothing was changed.`, {
        code: 'studio_host_waiting',
        fix: `Run design-hub studio deploy --studio ${slug}. It prints the owner's link once the host answers; then this works.`,
      });
    },
  };
}

/**
 * A project's people: a linked project's client in its studio, over the Mac
 * door, where the site makes each link and mails each invite; else this
 * machine's dev store, whose links sign in nowhere.
 */
async function projectPeople(flags: Flags, deps: ProjectDeps): Promise<Found> {
  const found = await cliReview(flags.local, deps);
  if (found.store === 'studio')
    return {
      review: found.review,
      own: null,
      store: 'studio',
      at: found.scope,
      actor: null,
      studio: found.studio,
      issue: doorIssuer(found.call, flags['no-mail']),
    };
  const none = async () => undefined;
  const { review, scope, actor } = found;
  return {
    review,
    own: null,
    store: 'local',
    at: scope,
    actor,
    issue: serviceIssuer(
      review,
      scope,
      actor,
      { hostFor: none, mailer: null, homeFor: none },
      flags['no-mail'],
    ),
  };
}

export async function run(
  { positionals: [action = 'list', id], flags }: Args<typeof spec>,
  deps: ProjectDeps,
): Promise<Record<string, unknown>> {
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!act)
    throw new CliError(`Unknown action ${action}.`, {
      fix: 'list, add, link, sign-out, revoke, email, github or access',
    });
  // The studio's own people: named by --studio, or the studio folder this runs in.
  const own =
    flags.studio !== undefined || (!flags.local && !readLink(deps.root) && isStudioFolder(deps.root));
  const found = own ? await studioPeople(flags, deps) : await projectPeople(flags, deps);
  const { store, studio, canLink, ...context } = found;
  if (canLink && LINKING.has(action)) await canLink();
  const done = await act({ ...context, flags, id });
  // A Studio person added with --studio in a project linked to that studio sees more than its client.
  const project = own ? linkedHere(deps.root, studio?.studio) : null;
  const studioAdded = project && action === 'add';
  return {
    store,
    ...(studio ? { studio } : {}),
    ...done,
    ...(studioAdded ? { notice: studioWide(project, String(done.link)) } : {}),
  };
}

/**
 * The client of the project this runs in, when it is linked to `studio`: a
 * Studio person added there with --studio sees more than it. A link that
 * cannot be read, or to another studio, is none here.
 */
function linkedHere(root: string, studio: string | undefined): { studio: string; client: string } | null {
  try {
    const link = readLink(root);
    return link && link.studio === studio ? link : null;
  } catch {
    return null;
  }
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
