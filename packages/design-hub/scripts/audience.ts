#!/usr/bin/env node
/// <reference types="node" />
// Who can see a prototype once it is shared: the studio, or the client too. A
// presentation can also be for anyone with a link of its own, or with the link
// and a password (core/review/decks.ts). Read or set through the studio's Mac door, as the
// person this Mac joined as. A link opens what the project's next share
// builds, so `share` follows. The password comes in the environment, never as
// a flag, where every program on the Mac could read it.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prototypesOf, readDeck } from '../core/deck.ts';
import { deckPath, isPrototypeSlug } from '../core/prototype.ts';
import { DECK_FOR, PASSWORD, type WhoSees } from '../core/review/decks.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { LINK_FILE, type ProjectDeps, readLink, realProjectDeps } from './lib/linked.ts';
import { openDoor } from './lib/review.ts';

export const PASSWORD_ENV = 'DESIGN_HUB_PASSWORD';

export const spec = {
  name: 'audience',
  summary:
    'Who can see a prototype or a presentation once it is shared, or set it with --for. Needs a project linked to a studio and a Mac that joined it. A prototype changes at once; after a change to a presentation, run design-hub share: a new link opens nothing until then.',
  positionals: [
    { name: 'prototype', description: 'Its folder in prototypes/, e.g. q3-review', required: true },
  ],
  flags: {
    for: {
      type: 'string',
      choices: DECK_FOR,
      description: `internal: the studio alone. client: the client’s people too, signed in. The other two are a presentation’s alone. public: anyone with its link. password: anyone with its link and password, given in the environment as ${PASSWORD_ENV} (at least ${PASSWORD.min} characters); only the person who set it changes it. internal and client end a link for good.`,
    },
  },
  output:
    '{ ok, client (null for the studio’s own projects), project (its name), repo (it records a GitHub repo), shared: { by, at, mine } or null (who shared the project last), who: { prototype, for, by, mine, url } (by set the link; url is the link, or its page for whoever is signed in), shows: [{ prototype, for }] (the prototypes on its slides: a link shows them too, a client sees only the ones for client), next? } or { ok: false, error, fix, code? }. Codes: not_linked, not_joined, not_yours (someone else’s password), studio_outdated, studio_down.',
} as const satisfies CommandSpec;

/** The prototypes on a presentation's slides, which this project has; null for a prototype that is no presentation. */
function shownBy(root: string, slug: string): string[] | null {
  const dir = join(root, 'prototypes', slug);
  if (!isPrototypeSlug(slug) || !existsSync(dir))
    throw new CliError(`There is no prototype called ${slug} in this project.`, {
      fix: 'Name its folder in prototypes/.',
    });
  const file = join(dir, 'deck.json');
  if (!existsSync(file)) return null;
  const read = readDeck(JSON.parse(readFileSync(file, 'utf8')));
  if ('problems' in read)
    throw new CliError('Its deck.json cannot be read.', { problems: read.problems.slice(0, 5) });
  return prototypesOf(read.deck).filter((p) => existsSync(join(root, 'prototypes', p)));
}

/** The address of it: its own link, or its page in the project, for whoever is signed in. */
const shown = ({ token, ...who }: WhoSees, host: unknown, project: string) => ({
  ...who,
  url: `https://${host}${token ? deckPath(token) : `/${project}/${who.prototype}/`}`,
});

export async function run(
  { positionals: [slug], flags }: Args<typeof spec>,
  deps: Pick<ProjectDeps, 'root' | 'home' | 'mac'> & { password?: string },
) {
  const inside = shownBy(deps.root, slug);
  if (!inside && (flags.for === 'public' || flags.for === 'password'))
    throw new CliError('Only a presentation can have a link of its own.', {
      fix: 'Use --for internal or --for client.',
    });
  const link = readLink(deps.root);
  if (!link)
    throw new CliError('This project is not in a studio yet, so nobody else can see it.', {
      code: 'not_linked',
      fix: `Put it in a studio first (${LINK_FILE}): design-hub project link --help says how.`,
    });
  const { call } = openDoor(deps, link.id, { client: link.client, project: link.project });
  if (flags.for)
    await call('decks.set', {
      prototype: slug,
      for: flags.for,
      ...(flags.for === 'password' && deps.password ? { password: deps.password } : {}),
    });
  const answer = await call('decks.see', { prototypes: [slug, ...(inside ?? [])] });
  const [who, ...rest] = answer.who as WhoSees[];
  return {
    client: answer.client,
    project: answer.name,
    repo: answer.repo,
    shared: answer.shared,
    who: shown(who, answer.host, link.project),
    shows: rest.map((w) => ({ prototype: w.prototype, for: w.for })),
    ...(flags.for && inside ? { next: 'design-hub share, so people see it as it is now.' } : {}),
  };
}

export const main = (args: Args<typeof spec>) =>
  run(args, { ...realProjectDeps(), password: process.env[PASSWORD_ENV] });
