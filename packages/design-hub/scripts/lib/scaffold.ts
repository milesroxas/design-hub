/// <reference types="node" />
// A new project's folder, made by create-design-hub at this package's own
// version (the two publish in lockstep): what `project setup` runs on a Mac
// that has nothing of the project yet. Its arguments are an array and no
// shell reads them; its one JSON object is its answer.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACKAGE } from '../../server/paths.ts';
import { CliError } from './cli.ts';

/** Makes the project in `folder` with these tracks, or throws. Tests give one that needs no network. */
export type Scaffold = (folder: string, tracks: string[]) => void;

/** How long it may take: it installs the project's packages. */
const WITHIN = 9 * 60_000;

export const realScaffold: Scaffold = (folder, tracks) => {
  const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { version: string };
  const ran = spawnSync(
    'npx',
    [
      '-y',
      `@milesroxas/create-design-hub@${version}`,
      '--path',
      folder,
      '--visibility',
      'none',
      ...tracks.flatMap((t) => ['--track', t]),
      ...(tracks.length ? ['--blank'] : []),
    ],
    { cwd: tmpdir(), encoding: 'utf8', timeout: WITHIN, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  mustBeMade(ran.stdout ?? '');
};

/** Throws unless create-design-hub answered that the project is there, with its own reason and fix. */
export function mustBeMade(stdout: string): void {
  const said = answerOf(stdout);
  if (said.ok === true) return;
  const text = (key: string) => (typeof said[key] === 'string' ? said[key] : '');
  throw new CliError(`The project’s folder could not be made. ${text('error')}`.trim(), {
    code: 'scaffold_failed',
    stderr: text('stderr'),
    fix: `${text('fix') || 'Check this Mac is online'}. Then run the same command again.`,
  });
}

function answerOf(stdout: string): Record<string, unknown> {
  try {
    return JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    return {};
  }
}
