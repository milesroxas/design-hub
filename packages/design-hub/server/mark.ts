/// <reference types="node" />
// Which studio a review store serves. A database serves one studio only (S1,
// S8), and no store key names a studio, so two studios on one database would
// be one set of clients, people and links, each studio's commands acting on
// the other's. So the database says whose it is: `studio create` marks it
// with the studio's id (studio.json `id`), once and atomically, before it
// writes anything else to it, and only when it holds no studio's data; and
// every other way into a studio's store from its folder checks the mark
// before it acts: the studio, client and project commands, and share,
// people and comments in a linked project (openReview in
// scripts/lib/studio-deps.ts).
import { join } from 'node:path';
import type { Files } from '../core/files.ts';
import { type KV, keyOf } from '../core/review/store.ts';

const MARK = keyOf('studio', 'mark');
const FIELD = 'id';

/** A client's records outside its own keys: any of them means a client was added at some time. */
const CLIENT_RECORDS = ['clients', 'hosts', 'claims', 'held'] as const;
/** The studio's records beside its people. */
const STUDIO_RECORDS = ['revoked', 'epochs', 'links', 'settings'] as const;

/** What the mark is checked against: a studio folder and the settings its studio.json holds. */
export type MarkedStudio = {
  dir: string;
  config: { id?: string; slug: string; owner: string | null; vercel: { team: string; project: string } };
};

/**
 * A refusal: why, and its detail (`code`, `studio`, `fix`), which the CLI
 * prints as it prints a CliError's (scripts/lib/cli.ts, which this layer
 * cannot import).
 */
export class MarkError extends Error {
  detail: { code: string; studio: string; fix: string };
  constructor(message: string, detail: MarkError['detail']) {
    super(message);
    this.detail = detail;
  }
}

/** What every refusal says: whose database this must be, and how to give the studio one of its own. */
function ownDatabase({ dir, config }: MarkedStudio): string {
  return `A database serves one studio only; never connect one another studio uses. On team ${config.vercel.team}'s Storage page on Vercel, disconnect this one from project ${config.vercel.project}, take its names (KV_REST_API_URL and KV_REST_API_TOKEN, or DATABASE_URL and POSTGRES_URL) out of ${join(dir, '.env')}, then run design-hub studio create again in ${dir} with the same flags, without --database (a new free one) or with --database <a database no studio uses>.`;
}

/**
 * Whether a database marked as no studio's is free for this one: it holds no
 * studio's data at all; or, for a studio made before studios had ids, it holds
 * only this folder's own: its owner is the only Studio person and no client
 * was ever added. Any other studio data is another studio's, and is never
 * taken over.
 *
 * Only the studio-level keys are read, on purpose. An unmarked database that
 * holds only records under the fixed `site` client, or an older published
 * hub's keys, holds no studio record, so it reads as free and is claimed. That is meant:
 * studios start clean, with no migration (S11); and `site` is a reserved
 * client slug (LOCAL_CLIENT), so no studio's client ever reads those records
 * as its own.
 */
async function freeFor(kv: KV, owner: string | null): Promise<boolean> {
  const fields = async (name: 'people' | (typeof CLIENT_RECORDS)[number] | (typeof STUDIO_RECORDS)[number]) =>
    Object.keys(await kv.hgetall(keyOf('studio', name)));
  if ((await Promise.all(CLIENT_RECORDS.map(fields))).some((f) => f.length)) return false;
  const people = await fields('people');
  if (!people.length) return (await Promise.all(STUDIO_RECORDS.map(fields))).every((f) => !f.length);
  return owner !== null && people.length === 1 && people[0] === owner;
}

/**
 * Marks the database as this studio's, for `studio create`, before anything
 * else is written to it: 'claimed' the first time, 'kept' when it is already
 * this studio's. One marked for another studio, or holding data it is not
 * free for, is refused with nothing written. The mark is set by HSETNX, so of
 * two creates at once on one empty database only one wins.
 */
export async function claimDatabase(kv: KV, studio: MarkedStudio): Promise<'claimed' | 'kept'> {
  const { id, slug, owner } = studio.config;
  if (!id) throw new Error('A studio is given its id before its database is claimed.');
  const mark = await kv.hget(MARK, FIELD);
  if (mark === id) return 'kept';
  if (mark === null && (await freeFor(kv, owner)) && (await kv.hsetnx(MARK, FIELD, id))) return 'claimed';
  const now = await kv.hget(MARK, FIELD);
  // The same studio's create, run twice at once: the other run marked it.
  if (now === id) return 'kept';
  throw new MarkError(
    now === null
      ? `The database connected to studio ${slug} already holds studio data and no mark says whose; nothing was written to it.`
      : `The database connected to studio ${slug} is another studio's; nothing was written to it.`,
    { code: 'database_not_this_studios', studio: slug, fix: ownDatabase(studio) },
  );
}

/**
 * Stops a command before it acts on a database that is not marked as this
 * studio's, so no command of one studio ever reads or changes another's
 * clients, people or links.
 */
export async function mustBeOwnDatabase(kv: KV, studio: MarkedStudio): Promise<void> {
  const { id, slug } = studio.config;
  const again = `Run design-hub studio create again in ${studio.dir} with the flags it was made with: it marks the studio's database as its own, or says why it cannot.`;
  if (!id)
    throw new MarkError(`Studio ${slug} has no id in its studio.json; nothing was changed.`, {
      code: 'studio_without_id',
      studio: slug,
      fix: again,
    });
  const mark = await kv.hget(MARK, FIELD);
  if (mark === id) return;
  if (mark === null)
    throw new MarkError(
      `The database in studio ${slug}'s .env is not marked as its own; nothing was changed.`,
      {
        code: 'database_not_marked',
        studio: slug,
        fix: again,
      },
    );
  throw new MarkError(`The database in studio ${slug}'s .env is another studio's; nothing was changed.`, {
    code: 'database_not_this_studios',
    studio: slug,
    fix: ownDatabase(studio),
  });
}

/**
 * The file store's mark: one file at a fixed path, outside every client's
 * `c/` folder, holding the id of the studio the store serves. No request
 * reaches it: the studio site serves only paths under a build.
 */
export const FILES_MARK = 'studio/id.txt';

/**
 * Marks the file store as this studio's, or finds it is: 'claimed' when it
 * held no mark, 'kept' when the mark is this studio's id. A store marked by
 * another studio is refused with nothing written. `studio create` runs this,
 * and so does every command that writes or removes files (openFiles in
 * scripts/lib/studio-deps.ts), so a store from before the mark gets it on
 * its first use. Two at once: the store never overwrites a file, so the
 * second write fails and the mark is read again.
 */
export async function claimFiles(files: Files, studio: MarkedStudio): Promise<'claimed' | 'kept'> {
  const { id, slug } = studio.config;
  if (!id) throw new Error('A studio is given its id before its file store is claimed.');
  const read = async () => {
    const found = await files.get(FILES_MARK);
    return found ? (await new Response(found.body).text()).trim() : null;
  };
  const mark = await read();
  if (mark === id) return 'kept';
  if (mark === null) {
    try {
      await files.put(FILES_MARK, new TextEncoder().encode(id), 'text/plain; charset=utf-8');
      return 'claimed';
    } catch (error) {
      const now = await read();
      if (now === id) return 'kept';
      if (now === null) throw error;
    }
  }
  throw new MarkError(`The file store in studio ${slug}'s .env is another studio's; nothing was changed.`, {
    code: 'files_not_this_studios',
    studio: slug,
    fix: `A file store serves one studio only. Put this studio's own BLOB_READ_WRITE_TOKEN in ${join(studio.dir, '.env')} (design-hub studio link --dir ${studio.dir} reads it back from the site's Production env), then run this again.`,
  });
}
