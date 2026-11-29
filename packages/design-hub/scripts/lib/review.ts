/// <reference types="node" />
// The review service from the command line: the deployed store when its
// credentials are in .env (`design-hub bootstrap --review` puts them there), else
// the local one the dev server uses. The CLI acts as Studio, because
// whoever holds the store's credentials can already do anything to it. In a
// studio folder (one with a studio.json) the deployed store is that studio's
// database, so it is opened only once its mark says so (server/mark.ts), as
// the studio and client commands open it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createReview, type Review } from '../../core/review/service.ts';
import { jevTriager } from '../../core/review/triage.ts';
import { checks } from '../../server/checks.ts';
import { readEnv } from '../../server/env.ts';
import { fileKV } from '../../server/file-kv.ts';
import { LOCAL_STORE, localStudio } from '../../server/local.ts';
import { mustBeOwnDatabase } from '../../server/mark.ts';
import { ROOT } from '../../server/paths.ts';
import { SITE_SCOPE } from '../../server/session.ts';
import { storeConfig, upstashKV } from '../../server/upstash.ts';
import { readStudio, STUDIO_FILE } from './studios.ts';

export type CliReview = { review: Review; store: 'deployed' | 'local' };

export async function cliReview(local: boolean): Promise<CliReview> {
  const env = readEnv(ROOT);
  const config = local ? null : storeConfig(env);
  const triage = jevTriager(env.TYPESAFE_API_KEY ?? '', checks);
  if (!config) return { review: createReview(fileKV(LOCAL_STORE), { triage }), store: 'local' };
  const kv = upstashKV(config);
  if (existsSync(join(ROOT, STUDIO_FILE)))
    await mustBeOwnDatabase(kv, { dir: ROOT, config: readStudio(ROOT) });
  return { review: createReview(kv, { triage }), store: 'deployed' };
}

export const cliActor = () => localStudio('cli', 'CLI');

/** The CLI acts in the site's one scope, as the deployed API does, so both read and write the same records. */
export const cliScope = SITE_SCOPE;
