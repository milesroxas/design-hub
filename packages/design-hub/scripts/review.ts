#!/usr/bin/env node
import type { WhoSees } from '../core/review/decks.ts';
/// <reference types="node" />
// One request of the review panel, for the Mac app: a project's pages run on
// this machine, where the panel has only this machine's comments, so in the
// app it asks the studio through here instead (vite/prototype.ts). It answers
// as the site's own review API does (server/api.ts), over the Mac door as the
// person this Mac works as. In a project linked to no studio it is this
// machine's store. People are not managed here: the studio's pages do that.
import type { Comment } from '../core/review/model.ts';
import { visibleTo } from '../core/review/policy.ts';
import { handleReview } from '../server/api.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { type ProjectDeps, realProjectDeps } from './lib/linked.ts';
import { type CliReview, cliReview } from './lib/review.ts';

export const spec = {
  name: 'review',
  summary:
    'One request of the review panel, for the Mac app. To work from comments yourself, use design-hub comments.',
  flags: {
    request: {
      type: 'string',
      required: true,
      description:
        'JSON: { op, ... }. op: me, comments (prototype, viewAs?), comment.add, comment.reply, comment.edit, comment.remove, comment.resolve or comment.triage, with the fields the review API takes.',
    },
  },
  output:
    '{ ok, ... } with what the review API answers for the op, or { ok: false, error, fix?, code? }. Codes: not_joined, mac_refused, client_unknown, project_unknown, studio_outdated, studio_down.',
} as const satisfies CommandSpec;

type Ask = Record<string, unknown> & { op: string };
type Studio = Extract<CliReview, { store: 'studio' }>;

const WRITES = [
  'comment.add',
  'comment.reply',
  'comment.edit',
  'comment.remove',
  'comment.resolve',
  'comment.triage',
];

function readAsk(json: string): Ask {
  let ask: unknown = null;
  try {
    ask = JSON.parse(json);
  } catch {
    // Said below, as for anything else that is no request.
  }
  const op = (ask as Ask | null)?.op;
  if (op === 'me' || op === 'comments' || WRITES.includes(op as string)) return ask as Ask;
  throw new CliError('That is not a request of the review panel.', { fix: 'design-hub review --help' });
}

/**
 * A comment's address is a path of the site it was left on, where a project
 * is below its own name; on this machine the project is the root.
 */
const fromSite = (project: string, c: Comment): Comment =>
  c.anchor?.url.startsWith(`/${project}/`)
    ? { ...c, anchor: { ...c.anchor, url: c.anchor.url.slice(project.length + 1) } }
    : c;

function toSite(project: string, anchor: unknown): unknown {
  const url = (anchor as { url?: unknown } | null)?.url;
  return typeof url === 'string' ? { ...(anchor as object), url: `/${project}${url}` } : anchor;
}

/** Who this Mac works as, with what the panel judges its own buttons by. Only a Studio person joins a Mac. */
async function me({ call, studio }: Studio) {
  const { person } = (await call('whoami')) as { person: { id: string; name: string } };
  return {
    person: { ...person, team: '', kind: 'studio', client: null, clients: 'all', revokedAt: null },
    client: studio.client,
  };
}

/** A prototype's comments; in Client view, those its client can open. */
async function comments({ review, scope, call, studio }: Studio, { prototype, viewAs }: Ask) {
  const all = await review.allComments(scope, null);
  const roots = new Set(all.filter((c) => c.anchor?.prototype === prototype).map((c) => c.id));
  const own = all.filter((c) => roots.has(c.thread)).map((c) => fromSite(studio.project, c));
  if (viewAs !== 'client') return { comments: own };
  const { who } = (await call('decks.see', { prototypes: [prototype] })) as { who: WhoSees[] };
  return { comments: who[0]?.for === 'internal' ? [] : visibleTo('client', own) };
}

async function inStudio(found: Studio, ask: Ask): Promise<Record<string, unknown>> {
  if (ask.op === 'me') return me(found);
  if (ask.op === 'comments') return comments(found, ask);
  const { op, ...fields } = ask;
  const { project } = found.studio;
  const sent = op === 'comment.add' ? { ...fields, anchor: toSite(project, fields.anchor) } : fields;
  const { comment, removed } = await found.call(op, sent);
  return comment ? { comment: fromSite(project, comment as Comment) } : { removed };
}

/** On this machine's store, by the same handler the dev server's own API runs. */
async function onThisMac(
  { review, actor, scope }: Extract<CliReview, { store: 'local' }>,
  { op, ...fields }: Ask,
): Promise<Record<string, unknown>> {
  const at = 'http://local/api/review';
  const request = WRITES.includes(op)
    ? new Request(at, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, ...fields }),
      })
    : new Request(`${at}?${new URLSearchParams({ op, ...(fields as Record<string, string>) })}`);
  const response = await handleReview(request, { review, actor, scope });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) throw new CliError(String(body.error));
  return body;
}

export async function run({ flags }: Args<typeof spec>, deps: ProjectDeps) {
  const ask = readAsk(flags.request);
  const found = await cliReview(false, deps);
  return found.store === 'studio' ? inStudio(found, ask) : onThisMac(found, ask);
}

export const main = (args: Args<typeof spec>) => run(args, realProjectDeps());
