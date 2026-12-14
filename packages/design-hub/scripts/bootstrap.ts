#!/usr/bin/env node
/// <reference types="node" />
// The mechanical setup of a project on this machine: what a prose step would
// skip or improvise on some runs, where the failure is silent (a port another
// project owns, a .env that is not ignored). Judgment stays in the skills. A
// project has no deployment of its own: it is shared into a studio
// (`design-hub project link`, `design-hub share`).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { harnessPort, readEnv, writeEnv } from '../server/env.ts';
import { ROOT } from '../server/paths.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { holderOf, pickPort, readClaims, writeClaim } from './lib/ports.ts';
import { copyFromMain } from './lib/worktree.ts';

export const spec = {
  name: 'bootstrap',
  summary:
    'Set the project up on this machine: Node, its own port, the install and TypeSafe. In a git worktree it first copies what .worktreeinclude names (.env) from the main checkout. Safe to run again.',
  flags: {
    port: {
      type: 'number',
      description: 'Use this port. Refused when another process holds it or another project claims it.',
    },
    'no-install': { type: 'boolean', description: 'Skip pnpm install.' },
    'typesafe-key': { type: 'string', description: "Turn TypeSafe's Jev checks on with this API key." },
    'typesafe-key-file': {
      type: 'string',
      description:
        "Turn TypeSafe's Jev checks on with the API key this file holds, so the key never shows in a command line, a transcript or a shell's history. The file may be deleted after.",
    },
    'typesafe-key-dialog': {
      type: 'boolean',
      description:
        'macOS: open a password box for the user to paste the TypeSafe API key into. The key goes straight into .env, never through a command line or a transcript. Waits up to 5 minutes; closed without a key, nothing changes. The one flag that waits on a person: pass it only when the user is at this Mac.',
    },
  },
  output: '{ ok, node, port, install, typesafe, worktree?, warnings }',
} as const satisfies CommandSpec;

const MIN_NODE = [22, 18] as const;

function run(cmd: string, argv: string[], cwd = ROOT): string {
  const out = spawnSync(cmd, argv, { cwd, encoding: 'utf8', env: process.env });
  if (out.error) throw new CliError(`${cmd} is not installed.`, { command: [cmd, ...argv].join(' ') });
  if (out.status !== 0)
    throw new CliError(`${cmd} ${argv[0]} failed.`, {
      command: [cmd, ...argv].join(' '),
      stderr: out.stderr.trim(),
    });
  return out.stdout;
}

function checkNode(): string {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]))
    throw new CliError(`Node ${MIN_NODE.join('.')} or newer is needed.`, {
      found: process.versions.node,
      fix: 'Install the current LTS from https://nodejs.org or `brew install node`.',
    });
  return process.versions.node;
}

function choosePort(wanted: number | undefined, current: number | undefined, warnings: string[]): number {
  const harness = harnessPort();
  if (harness) {
    // The harness owns its worktree ports; they never go in the machine registry.
    const held = holderOf(harness.port);
    if (held && held.cwd !== ROOT)
      throw new CliError(`Port ${harness.port} from $${harness.from} is taken.`, {
        holder: held,
        fix: 'Stop that server; never use another port.',
      });
    return harness.port;
  }
  const choice = pickPort({ dir: ROOT, wanted, current, claims: readClaims(), holder: holderOf });
  if (!choice.ok) throw new CliError(choice.error, choice.detail);
  warnings.push(...choice.warnings);
  writeClaim(ROOT, choice.port);
  return choice.port;
}

/** Settles the port and records it where the dev server and the preview tools read it. */
function settlePort(wanted: number | undefined, current: number | undefined, warnings: string[]): number {
  const port = choosePort(wanted, current, warnings);
  // A harness port belongs to that run; .env keeps the folder's own claim.
  if (!harnessPort()) writeEnv(ROOT, { PORT: String(port) });
  writeLaunch(port);
  return port;
}

function envPort(env: Record<string, string>): number | undefined {
  return env.PORT ? Number(env.PORT) : undefined;
}

/**
 * What `design-hub dev`, `open` and `preview` run first, so a fresh clone or
 * worktree starts in any harness without a bootstrap: the harness's port when
 * it gave one, else this folder's claim, else a free port claimed now. A .env
 * copied from another checkout carries that checkout's claim, so this folder
 * gets its own. `claimed` is true when the port is new.
 */
export function ensurePort(): { port: number; claimed: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const harness = harnessPort();
  if (harness) return { port: harness.port, claimed: false, warnings };
  const current = envPort(readEnv(ROOT));
  if (current !== undefined && readClaims()[ROOT] === current)
    return { port: current, claimed: false, warnings };
  const port = settlePort(undefined, current, warnings);
  return { port, claimed: port !== current, warnings };
}

type Launch = {
  version: string;
  configurations: {
    name: string;
    runtimeExecutable?: string;
    runtimeArgs?: string[];
    port?: number;
    url?: string;
  }[];
};

/** Claude Code's preview servers for this folder: start the hub, or attach to one already running. */
function defaultLaunch(port: number): Launch {
  return {
    version: '0.0.1',
    configurations: [
      { name: 'prototypes', runtimeExecutable: 'pnpm', runtimeArgs: ['dev'], port },
      { name: 'prototypes-attach', url: `http://localhost:${port}`, port },
    ],
  };
}

/**
 * Keeps .claude/launch.json on this folder's port, writing it when missing.
 * It is per folder like .env, and gitignored, so worktrees never conflict on it.
 */
function writeLaunch(port: number): void {
  const file = join(ROOT, '.claude', 'launch.json');
  if (!existsSync(file)) {
    mkdirSync(join(ROOT, '.claude'), { recursive: true });
    writeFileSync(file, `${JSON.stringify(defaultLaunch(port), null, 2)}\n`);
    return;
  }
  const launch = JSON.parse(readFileSync(file, 'utf8')) as Launch;
  for (const c of launch.configurations) {
    if ('port' in c) c.port = port;
    if (c.url) c.url = c.url.replace(/localhost:\d+/, `localhost:${port}`);
  }
  writeFileSync(file, `${JSON.stringify(launch, null, 2)}\n`);
}

function install(skip: boolean): 'ran' | 'skipped' {
  if (skip) return 'skipped';
  run('pnpm', existsSync(join(ROOT, 'pnpm-lock.yaml')) ? ['install', '--frozen-lockfile'] : ['install']);
  return 'ran';
}

/** The key a --typesafe-key-file holds, read here so it never passes through a command line. */
export function keyFromFile(file: string | undefined): string | undefined {
  if (file === undefined) return undefined;
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    throw new CliError('--typesafe-key-file could not be read.', {
      fix: 'Pass the path of a file that holds the key, never the key itself.',
    });
  }
}

const DIALOG = [
  'set r to display dialog "Paste your TypeSafe API key. It goes straight into this project\'s .env file." default answer "" with hidden answer with title "Design Hub" buttons {"Cancel", "Save"} default button "Save" giving up after 300',
  'if gave up of r then error number -128',
  'return text returned of r',
];

/** The key pasted into a native password box, or null when it was closed without one. */
function askHidden(): string | null {
  if (process.platform !== 'darwin')
    throw new CliError('--typesafe-key-dialog needs macOS.', {
      fix: 'Ask the user to save the key in a text file, then pass --typesafe-key-file <file>.',
    });
  const r = spawnSync(
    'osascript',
    DIALOG.flatMap((line) => ['-e', line]),
    { encoding: 'utf8' },
  );
  return r.status === 0 ? r.stdout.trim() : null;
}

/** With --typesafe-key-dialog, the key the user pasted, so it never passes through Claude. */
export function keyFromDialog(
  open: boolean | undefined,
  ask: () => string | null = askHidden,
): string | undefined {
  if (!open) return undefined;
  const key = ask();
  if (!key)
    throw new CliError('The key box was closed without a key. Nothing was changed.', {
      fix: 'Run it again when the user has the key, or pass --typesafe-key-file <file>.',
    });
  return key;
}

/** The key in use after this run: the one given, else the one already in .env. */
function typesafe(given: string | undefined, current: string | undefined): string {
  if (given === undefined) return current ?? '';
  if (!/^[\w.-]{16,}$/.test(given)) throw new CliError('The TypeSafe key does not look like an API key.');
  writeEnv(ROOT, { TYPESAFE_API_KEY: given });
  return given;
}

function envIgnored(warnings: string[]): void {
  try {
    execFileSync('git', ['-C', ROOT, 'check-ignore', '-q', '.env']);
  } catch {
    warnings.push('.env is not gitignored; it holds secrets. Add `.env` to .gitignore before committing.');
  }
  // Projects made before 0.2.0 committed it; each worktree then rewrites a tracked file.
  const tracked = spawnSync('git', ['-C', ROOT, 'ls-files', '--error-unmatch', '.claude/launch.json'], {
    stdio: 'ignore',
  });
  if (tracked.status === 0)
    warnings.push(
      '.claude/launch.json is committed but holds this folder’s port. Run `git rm --cached .claude/launch.json` and add it to .gitignore.',
    );
}

export function main({ flags }: Args<typeof spec>) {
  const warnings: string[] = [];
  const node = checkNode();
  // Before .env is read: a fresh worktree takes the main checkout's keys, never its port.
  const worktree = copyFromMain(ROOT);
  const env = readEnv(ROOT);
  const port = settlePort(flags.port, envPort(env), warnings);
  const installed = install(flags['no-install']);
  const typesafeKey = typesafe(
    flags['typesafe-key'] ??
      keyFromFile(flags['typesafe-key-file']) ??
      keyFromDialog(flags['typesafe-key-dialog']),
    env.TYPESAFE_API_KEY,
  );
  const result: Record<string, unknown> = {
    node,
    port,
    install: installed,
    typesafe: typesafeKey ? 'on' : 'off',
  };
  if (worktree) result.worktree = worktree;
  envIgnored(warnings);
  return { ...result, warnings };
}
