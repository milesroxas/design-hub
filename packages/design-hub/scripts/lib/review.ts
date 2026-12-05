/// <reference types="node" />
// The review service from the command line. In a project linked to a studio
// (`.design-hub/studio.json`) it is that studio's store, in the project's
// client and project scope, once the studio agrees with the link
// (scripts/lib/linked.ts). Otherwise, and with --local, it is this machine's
// store, the one `design-hub dev` uses, in its one scope. Credentials a
// project's .env may still hold for a store of its own are never read. In a
// studio folder there is no project to act in, so the review commands stop
// before any store is opened. The CLI acts as Studio, and as the studio's
// owner (KEY_HOLDER), because whoever holds the store's credentials can
// already do anything to it.
import { KEY_HOLDER, type Person, type Scope } from '../../core/review/model.ts';
import { createReview, type Review } from '../../core/review/service.ts';
import { jevTriager } from '../../core/review/triage.ts';
import { checks } from '../../server/checks.ts';
import { readEnv } from '../../server/env.ts';
import { fileKV } from '../../server/file-kv.ts';
import { LOCAL_SCOPE, LOCAL_STORE, localStudio } from '../../server/local.ts';
import { CliError } from './cli.ts';
import { openLinked, type ProjectDeps, readLink, realProjectDeps } from './linked.ts';
import { isStudioFolder } from './studios.ts';

/** Where a linked project's command acts: the studio, the client and its host, and the project. */
type Where = { studio: string; client: string; host: string; project: string };

/** `actor` is who the CLI acts as: Studio, on the studio's team in a linked project, so the people it adds are too. */
export type CliReview =
  | { review: Review; store: 'local'; scope: Scope; actor: Person; studio?: undefined }
  | { review: Review; store: 'studio'; scope: Scope; actor: Person; studio: Where };

/** This machine's store, the dev server's, in its one scope. */
function localReview(root: string): CliReview {
  const triage = jevTriager(readEnv(root).TYPESAFE_API_KEY ?? '', checks);
  return {
    review: createReview(fileKV(LOCAL_STORE), { triage }),
    store: 'local',
    scope: LOCAL_SCOPE,
    actor: cliActor(),
  };
}

/**
 * The store a review command acts on, and the scope it acts in: a linked
 * project's studio, else this machine's. --local is always this machine's.
 */
export async function cliReview(local: boolean, deps: ProjectDeps = realProjectDeps()): Promise<CliReview> {
  if (local) return localReview(deps.root);
  const link = readLink(deps.root);
  if (!link) {
    if (isStudioFolder(deps.root))
      throw new CliError('This is a studio folder: people and comments belong to a project linked to it.', {
        code: 'studio_folder',
        fix: 'Run this in the project, once it is linked: design-hub project link --studio <slug> --client <slug> --project <slug>. A client’s first person comes from design-hub client add.',
      });
    return localReview(deps.root);
  }
  const { review, scope, client, studio } = await openLinked(deps, link);
  return {
    review,
    store: 'studio',
    scope,
    actor: localStudio(KEY_HOLDER, studio.config.name),
    studio: { studio: link.studio, client: client.slug, host: client.host, project: link.project },
  };
}

export const cliActor = () => localStudio(KEY_HOLDER, 'CLI');
