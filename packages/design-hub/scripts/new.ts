#!/usr/bin/env node
/// <reference types="node" />
// Scaffolds a prototype from the package's templates/ (a Space, or --app inside the
// track's shell: AppShell for a product, SiteShell for a website), or a
// feature's walkthrough at docs/sprints/<feature>/guide.md.
// A feature has one primary prototype (--sprint); --alternate is refused
// until it exists, so the index always has a primary to show first.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Kind } from '../core/catalog.ts';
import { DECK_FORMATS } from '../core/deck.ts';
import { featureTitle, guideHref, SLUG } from '../core/feature.ts';
import { TRACKS, type Track, trackFor } from '../core/project.ts';
import { isPrototypeSlug, RESERVED } from '../core/prototype.ts';
import { devPort, readEnv } from '../server/env.ts';
import { DOCS, PROTOTYPES, ROOT, TEMPLATES } from '../server/paths.ts';
import { readProject } from '../server/project.ts';
import { primaryOf } from './lib/catalog.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';

/** The presentations `--deck` starts from: a folder each in templates/decks/, over what every deck has in templates/deck/. */
export const DECKS = ['client', 'blank'] as const;

export const spec = {
  name: 'new',
  summary: 'Scaffold a prototype folder, or with --guide a feature walkthrough.',
  positionals: [
    { name: 'slug', description: 'kebab-case folder name (with --guide: the feature)', required: true },
  ],
  flags: {
    app: {
      type: 'boolean',
      description:
        "Inside the track's shell (AppShell for product, SiteShell for website) instead of the Space.",
    },
    track: {
      type: 'string',
      choices: TRACKS,
      description:
        "The track it belongs to. Default: the project's only track; required when it has several.",
    },
    deck: {
      type: 'string',
      choices: DECKS,
      description:
        'A presentation (miles-deck), on any track. client: the client presentation template. blank: one empty slide.',
    },
    format: {
      type: 'string',
      choices: DECK_FORMATS,
      default: 'slide',
      description:
        'With --deck: slide (16:9), letter (US Paper, blank only) or rich (one page of sections that scrolls, stacks on a phone and can hold live prototypes).',
    },
    composer: {
      type: 'boolean',
      description:
        'A page composer for a website (miles-compose), listed under Tools: pages composed from the website’s own blocks, drawn by the website’s dev server.',
    },
    canvas: {
      type: 'string',
      default: 'http://localhost:3000/compose',
      description: 'With --composer: the address of the website’s compose page in its dev server.',
    },
    sprint: { type: 'boolean', description: "The feature's one primary prototype. Needs --feature." },
    alternate: {
      type: 'boolean',
      description: 'Another take on the primary. Needs --feature and a primary.',
    },
    tool: {
      type: 'boolean',
      description:
        'A small app that makes assets for several features: listed under Tools, not in a feature group, and starts In progress.',
    },
    feature: { type: 'string', description: 'The feature slug: the folder under docs/sprints/.' },
    title: { type: 'string', description: 'Display title. Default: the slug in sentence case.' },
    guide: { type: 'boolean', description: 'Scaffold docs/sprints/<feature>/guide.md instead.' },
  },
  output: '{ ok, created, url, next }',
} as const satisfies CommandSpec;

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

const created = () => new Date().toISOString().slice(0, 10);
const localUrl = (path: string) => `http://localhost:${devPort(readEnv(ROOT)) ?? '<port>'}${path}`;

/** A value as a file holds it: inside a JSON string, a quote or a backslash is escaped. */
const written = (path: string, value: string) =>
  path.endsWith('.json') ? JSON.stringify(value).slice(1, -1) : value;

/** Copies a template file or folder, or several folders into one, and fills its {{placeholders}}. */
function scaffold(from: string | string[], dest: string, vars: Record<string, string>): void {
  if (existsSync(dest)) throw new CliError(`${relative(ROOT, dest)} already exists.`);
  mkdirSync(dirname(dest), { recursive: true });
  for (const src of [from].flat()) cpSync(src, dest, { recursive: true });
  const files = statSync(dest).isDirectory() ? readdirSync(dest).map((f) => join(dest, f)) : [dest];
  for (const path of files) {
    let text = readFileSync(path, 'utf8');
    for (const [key, value] of Object.entries(vars))
      text = text.replaceAll(`{{${key}}}`, () => written(path, value));
    writeFileSync(path, text);
  }
}

function guide(feature: string) {
  if (!SLUG.test(feature)) throw new CliError('The feature is a kebab-case slug.', { got: feature });
  const dest = join(DOCS, 'sprints', feature, 'guide.md');
  scaffold(join(TEMPLATES, 'guide.md'), dest, {
    feature,
    title: featureTitle(feature),
    created: created(),
  });
  return {
    created: relative(ROOT, dest),
    url: localUrl(guideHref(feature)),
    next: `Write it from the States table. Screenshots go in docs/sprints/${feature}/assets/guide/.`,
  };
}

/**
 * The template folder: brand collateral is always a board of artboards;
 * otherwise the Space, or the shell of the prototype's track. A project
 * without tracks gets the product shell, as before.
 */
export function templateFor(track: Track | '', app: boolean): string {
  if (track === 'brand') return 'brand';
  if (!app) return 'space';
  return track === 'website' ? 'site' : 'app';
}

/** The prototype's track from --track and project.json, refused when the project cannot take it. */
function resolveTrack({ track, composer }: Args<typeof spec>['flags']): Track | '' {
  const { project, problems } = readProject();
  if (problems.length)
    throw new CliError('.design-hub/project.json is invalid.', {
      problems,
      fix: 'Rewrite it with design-hub tracks set --track <track>.',
    });
  const resolved = trackFor(project, track, composer ? 'website' : undefined);
  if ('problem' in resolved) throw new CliError(resolved.problem);
  return resolved.track;
}

/** The kind the flags ask for, refused when the feature's state does not allow it. */
export function kindFor(
  flags: Pick<Args<typeof spec>['flags'], 'sprint' | 'alternate'> & { tool?: boolean },
  feature: string,
  primary = (f: string) => primaryOf(f)?.slug,
): Kind {
  if ([flags.sprint, flags.alternate, flags.tool].filter(Boolean).length > 1)
    throw new CliError('Pick one of --sprint, --alternate and --tool.');
  const kind: Kind = flags.sprint
    ? 'sprint'
    : flags.alternate
      ? 'alternate'
      : flags.tool
        ? 'tool'
        : 'exploration';
  if (kind === 'exploration' || kind === 'tool') return kind;
  if (!feature)
    throw new CliError(`A ${kind} prototype names its feature.`, { fix: 'Add --feature <feature>.' });
  const existing = primary(feature);
  if (kind === 'sprint' && existing)
    throw new CliError(`${feature} already has its primary prototype, ${existing}/.`, {
      fix: 'Use --alternate for another take on it.',
    });
  if (kind === 'alternate' && !existing)
    throw new CliError(`${feature} has no primary prototype yet.`, {
      fix: 'Start it with --sprint, then add alternates.',
    });
  return kind;
}

/** The folder in templates/decks/ a deck starts from. Paper has its own blank one: its page is another size. */
function deckFolder({ deck, format, app, tool }: Args<typeof spec>['flags']): string {
  if (app || tool) throw new CliError('A deck stands on its own: --deck takes neither --app nor --tool.');
  if (format !== 'letter') return deck ?? '';
  if (deck === 'client')
    throw new CliError('The client presentation is drawn for a screen, not for paper.', {
      fix: 'Use --deck blank --format letter, or leave --format out.',
    });
  return 'letter';
}

/** What a prototype starts as: its README's `context`, and the template folders it is copied from, in order. */
function startOf(flags: Args<typeof spec>['flags'], track: ReturnType<typeof resolveTrack>) {
  const { deck, app } = flags;
  if (flags.composer) return { context: 'composer', from: ['composer'] };
  if (deck) return { context: 'deck', from: ['deck', join('decks', deckFolder(flags))] };
  if (flags.format !== 'slide') throw new CliError('--format is a deck’s: add --deck.');
  const context = track === 'brand' ? 'board' : app ? 'app' : 'space';
  return { context, from: [templateFor(track, app)] };
}

/** A composer's flags, settled: it is a tool, it stands on its own, and its website runs on this computer. */
export function composerFlags(flags: Args<typeof spec>['flags']): Args<typeof spec>['flags'] {
  if (!flags.composer) return flags;
  if (flags.app || flags.deck)
    throw new CliError('A composer stands on its own: --composer takes neither --app nor --deck.');
  const url = URL.parse(flags.canvas);
  if (!url || !LOCAL_HOSTS.includes(url.hostname) || !url.protocol.startsWith('http'))
    throw new CliError('--canvas is a page of the website’s dev server on this computer.', {
      got: flags.canvas,
      fix: 'Use an address such as http://localhost:3000/compose.',
    });
  return { ...flags, canvas: url.href, tool: true };
}

function prototype(slug: string, { flags: given }: Args<typeof spec>) {
  const flags = composerFlags(given);
  if (!SLUG.test(slug)) throw new CliError('The slug is kebab-case.', { got: slug });
  if (!isPrototypeSlug(slug))
    throw new CliError(`${slug}/ is the hub's own path (${RESERVED.join(', ')}); pick another slug.`, {
      got: slug,
    });
  const feature = flags.feature ?? '';
  if (feature && !SLUG.test(feature))
    throw new CliError('--feature takes a kebab-case slug.', { got: feature });
  const kind = kindFor(flags, feature);
  const track = resolveTrack(flags);
  const { context, from } = startOf(flags, track);
  scaffold(
    from.map((name) => join(TEMPLATES, name)),
    join(PROTOTYPES, slug),
    {
      title: flags.title ?? featureTitle(slug),
      slug,
      created: created(),
      kind,
      status: kind === 'tool' ? 'in-progress' : 'exploring',
      feature,
      track,
      format: flags.format,
      canvas: flags.canvas,
    },
  );
  return {
    created: `prototypes/${slug}/`,
    context,
    track,
    kind,
    feature,
    url: localUrl(`/${slug}/`),
    next: flags.composer
      ? `Add the compose page to the website with the miles-compose skill, start the website's dev server, then open ${localUrl(`/${slug}/`)}.`
      : `Write the Problem, Question and States in prototypes/${slug}/README.md before any code.`,
  };
}

export function main(args: Args<typeof spec>) {
  const [slug] = args.positionals;
  return args.flags.guide ? guide(slug) : prototype(slug, args);
}
