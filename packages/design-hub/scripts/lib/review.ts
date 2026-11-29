/// <reference types="node" />
// The review service from the command line. In a project linked to a studio
// (`.design-hub/studio.json`) it is that studio's store, in the project's
// client and project scope, once the studio agrees with the link
// (scripts/lib/linked.ts). Otherwise it is the deployed store when its
// credentials are in .env (`design-hub bootstrap --review` puts them there),
// else the local one the dev server uses, in the single site's scope. The
// CLI acts as Studio, because whoever holds the store's credentials can
// already do anything to it. In a studio folder (one with a studio.json) the
// deployed store is that studio's database, so it is opened only once its
// mark says so (server/mark.ts), as the studio and client commands open it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Scope } from '../../core/review/model.ts';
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
import { openLinked, type ProjectDeps, readLink, realProjectDeps } from './linked.ts';
import { readStudio, STUDIO_FILE } from './studios.ts';

type SiteReview = { review: Review; store: 'deployed' | 'local' };

/** Where a linked project's command acts: the studio, the client and its host, and the project. */
type Where = { studio: string; client: string; host: string; project: string };

export type CliReview =
  | (SiteReview & { scope: Scope; studio?: undefined })
  | { review: Review; store: 'studio'; scope: Scope; studio: Where };

/** The single site's store, as before studios: the deployed one when .env names it, else the local one. */
export async function siteReview(local: boolean, root = ROOT): Promise<SiteReview> {
  const env = readEnv(root);
  const config = local ? null : storeConfig(env);
  const triage = jevTriager(env.TYPESAFE_API_KEY ?? '', checks);
  if (!config) return { review: createReview(fileKV(LOCAL_STORE), { triage }), store: 'local' };
  const kv = upstashKV(config);
  if (existsSync(join(root, STUDIO_FILE)))
    await mustBeOwnDatabase(kv, { dir: root, config: readStudio(root) });
  return { review: createReview(kv, { triage }), store: 'deployed' };
}

/**
 * The store a review command acts on, and the scope it acts in: a linked
 * project's studio (never with --local, which is the dev server's store),
 * else the single site's.
 */
export async function cliReview(local: boolean, deps: ProjectDeps = realProjectDeps()): Promise<CliReview> {
  const link = local ? null : readLink(deps.root);
  if (!link) return { ...(await siteReview(local, deps.root)), scope: cliScope };
  const { review, scope, client } = await openLinked(deps, link);
  return {
    review,
    store: 'studio',
    scope,
    studio: { studio: link.studio, client: client.slug, host: client.host, project: link.project },
  };
}

export const cliActor = () => localStudio('cli', 'CLI');

/** The single site's one scope, as the deployed API uses it, so both read and write the same records. */
export const cliScope = SITE_SCOPE;
