#!/usr/bin/env node
/// <reference types="node" />
// Review comments on a project's prototypes, brought into the repo where
// Claude works from them. `pull` writes a generated file per feature; the
// panel or `resolve` is where a comment is closed, never the file. In a
// project linked to a studio they are that project's comments in the studio,
// reached through the Mac door as the person this Mac works as, whose name
// goes on what they resolve, reopen or sort; otherwise, and with --local, the
// dev server's, as the local actor.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { featureTitle } from '../core/feature.ts';
import {
  type Anchor,
  type Comment,
  KINDS,
  type Person,
  type Scope,
  threadLabel,
} from '../core/review/model.ts';
import { jevTriager } from '../core/review/triage.ts';
import { checks } from '../server/checks.ts';
import { readEnv } from '../server/env.ts';
import { DOCS, ROOT } from '../server/paths.ts';
import { prototypes } from './lib/catalog.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type ProjectDeps, realProjectDeps } from './lib/linked.ts';
import { type CliReview, cliReview, type ProjectReview } from './lib/review.ts';

export const spec = {
  name: 'comments',
  summary: 'Read review comments into the repo, resolve them, or sort the unsorted ones.',
  positionals: [
    {
      name: 'action',
      description:
        'summary (default): open, resolved, internal and client-facing counts per prototype. pull: docs/sprints/<feature>/comments.md, by state then kind, each thread with its number and audience. resolve or reopen <id>. list <prototype>: its threads as they are, each with its replies. triage: sort what Jev left unsorted, against the README states on disk.',
    },
    { name: 'id', description: 'The comment, for resolve and reopen; the prototype, for list' },
  ],
  flags: {
    all: { type: 'boolean', description: 'For pull: include resolved threads.' },
    local: {
      type: 'boolean',
      description: 'Use this machine’s dev store, even in a project linked to a studio.',
    },
  },
  output:
    '{ ok, store, studio?, ... } per action; store is studio in a linked project, with studio: { address, client, project } (address: the studio this Mac joined), and local otherwise. A linked project on a Mac that has not joined its studio: { ok: false, code: not_joined, join?, fix }.',
} as const satisfies CommandSpec;

const NO_STATE = 'No state';
const KIND_TITLE = { bug: 'Bugs', taste: 'Taste', copy: 'Copy' } as const;
const AUDIENCE_WORD = { internal: 'internal', client: 'client-facing' } as const;

const stateOf = (c: Comment) => c.triage?.state ?? NO_STATE;
const isRoot = (c: Comment) => c.thread === c.id;
// A body without closing punctuation gets a full stop, so the location after it reads apart from it.
const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
const line = (c: Comment) =>
  `${c.author.name} (${c.author.team}): ${sentence(c.body.replace(/\s*\n\s*/g, ' '))}`;

const element = (a: Anchor) => (a.target ? `, element \`${a.target}\`` : '');
// What the prototype kept for itself (a step, an open card), so an agent can set the page the same way.
const kept = (a: Anchor) =>
  a.state && Object.keys(a.state).length ? `, state \`${JSON.stringify(a.state)}\`` : '';

function threadLines(root: Comment, comments: Comment[]): string[] {
  const where = root.anchor ? ` On \`${root.anchor.url}\`${element(root.anchor)}${kept(root.anchor)}.` : '';
  const resolved = root.status === 'resolved' ? ' Resolved.' : '';
  const replies = comments.filter((c) => c.thread === root.id && !isRoot(c));
  // The label the panel shows (I2 internal, 2 client-facing, none before numbers), then who it is for.
  const label = threadLabel(root);
  const head = `${label ? `#${label} ` : ''}(${AUDIENCE_WORD[root.audience]})`;
  return [
    `- ${head} ${line(root)}${where}${resolved} id \`${root.id}\``,
    ...replies.map((r) => `  - ${line(r)}`),
  ];
}

function stateSection(state: string, roots: Comment[], comments: Comment[]): string[] {
  const out = ['', `## ${state}`];
  for (const kind of [...KINDS, null]) {
    const group = roots.filter((c) => stateOf(c) === state && (c.triage?.kind ?? null) === kind);
    if (group.length)
      out.push(
        '',
        `### ${kind ? KIND_TITLE[kind] : 'Unsorted'}`,
        '',
        ...group.flatMap((c) => threadLines(c, comments)),
      );
  }
  return out;
}

/**
 * One feature's comments as Markdown: by README state in table order, then
 * kind; each thread with its number and audience, replies under it.
 */
export function renderComments(feature: string, comments: Comment[], stateOrder: string[]): string {
  const roots = comments.filter(isRoot);
  const states = [...new Set([...stateOrder, ...roots.map(stateOf)])].filter((s) =>
    roots.some((c) => stateOf(c) === s),
  );
  const out = [
    `# Comments: ${featureTitle(feature)}`,
    '',
    'Generated by `pnpm comments pull`; a second pull replaces it. Resolve a comment in the review panel or with `pnpm comments resolve <id>`, never here. An internal thread is seen by Studio only; a client-facing one by everyone.',
    ...states.flatMap((state) => stateSection(state, roots, comments)),
  ];
  return `${out.join('\n')}\n`;
}

type Context = {
  review: ProjectReview;
  store: CliReview['store'];
  scope: Scope;
  /** Who acts: the local actor on this machine's store; null over the door, where the token's person does. */
  actor: Person | null;
  all: Comment[];
  roots: Comment[];
};

/** Threads per prototype: open and resolved, and internal and client-facing. */
export function summary({ store, roots }: Pick<Context, 'store' | 'roots'>) {
  const by: Record<string, { open: number; resolved: number; internal: number; client: number }> = {};
  for (const c of roots) {
    const key = c.anchor?.prototype ?? 'unknown';
    by[key] ??= { open: 0, resolved: 0, internal: 0, client: 0 };
    by[key][c.status]++;
    by[key][c.audience]++;
  }
  return { store, prototypes: by };
}

function pull({ store, all, roots }: Context, includeResolved: boolean) {
  const keep = new Map(roots.filter((c) => includeResolved || c.status === 'open').map((c) => [c.id, c]));
  const byFeature = new Map<string, Comment[]>();
  for (const c of all) {
    const root = keep.get(c.thread);
    if (!root) continue;
    const feature = root.anchor?.feature || root.anchor?.prototype || 'unsorted';
    byFeature.set(feature, [...(byFeature.get(feature) ?? []), c]);
  }
  const disk = prototypes();
  const written = [...byFeature].map(([feature, comments]) => {
    const order = disk
      .filter((p) => p.feature === feature)
      .flatMap((p) => (p.states ?? []).map((s) => s.name));
    const dir = join(DOCS, 'sprints', feature);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'comments.md'), renderComments(feature, comments, order));
    return relative(ROOT, join(dir, 'comments.md'));
  });
  return { store, threads: keep.size, written };
}

/** One prototype's threads for a page to draw: where each is, what it says, and its replies. */
export function list(
  { store, all, roots }: Pick<Context, 'store' | 'all' | 'roots'>,
  prototype: string | undefined,
) {
  if (!prototype) throw new CliError('Name the prototype: pnpm comments list <prototype>.');
  const said = (c: Comment) => ({
    id: c.id,
    author: c.author.name,
    team: c.author.team,
    body: c.body,
    at: c.createdAt,
  });
  return {
    store,
    threads: roots
      .filter((c) => c.anchor?.prototype === prototype)
      .map((c) => ({
        ...said(c),
        label: threadLabel(c),
        audience: c.audience,
        status: c.status,
        url: c.anchor?.url ?? null,
        target: c.anchor?.target ?? null,
        replies: all.filter((r) => r.thread === c.id && !isRoot(r)).map(said),
      })),
  };
}

async function setStatus(
  { review, store, scope, actor }: Context,
  id: string | undefined,
  resolved: boolean,
) {
  const action = resolved ? 'resolve' : 'reopen';
  if (!id)
    throw new CliError(`Name the comment: pnpm comments ${action} <id>.`, {
      fix: 'pnpm comments pull lists ids.',
    });
  const found = await review.locate(scope, actor, id);
  if (!found) throw new CliError('No comment has that id.', { id });
  const comment = await review.resolve(scope, actor, { prototype: found.prototype, id, resolved });
  return { store, comment: { id: comment.id, status: comment.status } };
}

async function triage({ review, store, scope, actor, roots }: Context) {
  const triager = jevTriager(readEnv(ROOT).TYPESAFE_API_KEY ?? '', checks);
  if (!triager)
    throw new CliError('TypeSafe is off.', {
      fix: 'pnpm bootstrap --typesafe-key-file <file holding the key>, or sort them in the panel.',
    });
  const statesOf = new Map(prototypes().map((p) => [p.slug, (p.states ?? []).map((s) => s.name)]));
  const sorted: string[] = [];
  for (const c of roots) {
    if (c.triage || !c.anchor) continue;
    const states = statesOf.get(c.anchor.prototype) ?? [];
    const t = await triager({ body: c.body, prototype: c.anchor.prototype, url: c.anchor.url, states });
    if (!t) continue;
    await review.retriage(scope, actor, {
      prototype: c.anchor.prototype,
      id: c.id,
      triage: t,
      states,
    });
    sorted.push(c.id);
  }
  return { store, sorted };
}

function act(ctx: Context, action: string, id: string | undefined, all: boolean) {
  switch (action) {
    case 'summary':
      return summary(ctx);
    case 'pull':
      return pull(ctx, all);
    case 'list':
      return list(ctx, id);
    case 'resolve':
    case 'reopen':
      return setStatus(ctx, id, action === 'resolve');
    case 'triage':
      return triage(ctx);
    default:
      throw new CliError(`Unknown action ${action}.`, {
        fix: 'summary, pull, list, resolve, reopen or triage',
      });
  }
}

export async function run(
  { positionals: [action = 'summary', id], flags }: Args<typeof spec>,
  deps: ProjectDeps,
): Promise<Record<string, unknown>> {
  const found = await cliReview(flags.local, deps);
  const { review, store, scope, actor } = found;
  const all = await review.allComments(scope, actor);
  const done = await act(
    { review, store, scope, actor, all, roots: all.filter(isRoot) },
    action,
    id,
    flags.all,
  );
  return found.studio ? { ...done, studio: found.studio } : done;
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
