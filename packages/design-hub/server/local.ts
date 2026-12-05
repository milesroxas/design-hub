/// <reference types="node" />
// The review store and identity on this machine, shared by the dev server
// and the CLI's --local commands: .design-hub/review.json, one fixed scope
// in it, and a local Studio person named from git.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { LOCAL_CLIENT, type Person, type Scope } from '../core/review/model.ts';
import { STATE_DIR } from './paths.ts';

export const LOCAL_STORE = join(STATE_DIR, 'review.json');

/**
 * The one scope of the local store: `design-hub dev` has no host to name a
 * client, so every op there runs in this fixed client and project, and the
 * CLI's --local commands read and write the same records.
 */
export const LOCAL_SCOPE: Scope = { client: LOCAL_CLIENT, project: 'site' };

function gitName(): string {
  try {
    return execFileSync('git', ['config', 'user.name'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** Whoever runs this machine's dev server or CLI: Studio, because they hold the store itself. */
export const localStudio = (id = 'local', team = 'Local'): Person => ({
  id,
  name: gitName() || 'You',
  team,
  kind: 'studio',
  client: null,
  email: null,
  clients: 'all',
  github: null,
  accessEndsAt: null,
  createdAt: new Date(0).toISOString(),
  revokedAt: null,
  epoch: 0,
});
