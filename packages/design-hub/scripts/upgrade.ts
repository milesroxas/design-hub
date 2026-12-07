#!/usr/bin/env node
/// <reference types="node" />
// Keeping a project on the newest Design Hub without anyone remembering to.
// The SessionStart hook (`design-hub hook update`) runs this when a Claude
// session opens in the project: it asks npm for `latest` (cached an hour),
// and when that is newer than node_modules it installs it and runs the new
// version's `design-hub skills`, so the session starts on current skills,
// scripts and hooks. It fails open: offline, a slow registry or a failed
// install leaves the session as it was and tells the agent.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readEnv } from '../server/env.ts';
import { ROOT } from '../server/paths.ts';
import { githubAsk } from './github.ts';
import type { Args, CommandSpec } from './lib/cli.ts';
import { securityWithin } from './lib/keychain.ts';
import { realProjectDeps } from './lib/linked.ts';
import { isStudioFolder } from './lib/studios.ts';
import {
  type Cached,
  cachedLatest,
  decide,
  type Facts,
  type Outcome,
  ownDeployment,
  PACKAGE_NAME,
  report,
} from './lib/update.ts';
import { notInStudioFolder, ownDeploymentIn } from './skills.ts';

export const spec = {
  name: 'upgrade',
  summary:
    'Upgrade this project to the newest Design Hub and refresh its skills, scripts and hooks. The SessionStart hook runs it on every new session.',
  flags: {
    check: { type: 'boolean', description: 'Only report whether a newer version exists.' },
  },
  output:
    '{ ok, installed, latest, decision, outcome?, error?, fix? }; ok is false, with error and fix, while the project still has its own deployment files. In a studio folder: { ok: false, code: studio_folder, error, fix }, with nothing changed.',
} as const satisfies CommandSpec;

const LOCK_STALE_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 150_000;

const configDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'design-hub');

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function facts(latest: string | null): Facts {
  const pkg = readJson<Record<string, Record<string, string> | undefined>>(join(ROOT, 'package.json'));
  const installed = readJson<{ version?: string }>(join(ROOT, 'node_modules', PACKAGE_NAME, 'package.json'));
  const flag = process.env.DESIGN_HUB_AUTO_UPDATE ?? readEnv(ROOT).DESIGN_HUB_AUTO_UPDATE;
  return {
    spec: pkg?.dependencies?.[PACKAGE_NAME] ?? pkg?.devDependencies?.[PACKAGE_NAME] ?? null,
    installed: installed?.version ?? null,
    latest,
    disabled: flag === '0' || flag === 'false',
  };
}

/** Asks npm for `latest`; null on any failure. */
async function fetchLatest(): Promise<string | null> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${PACKAGE_NAME}/latest`, {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? ((await res.json()) as { version: string }).version : null;
  } catch {
    return null;
  }
}

/** npm's `latest`, from a cache shared by every project on the machine unless `fresh`. Null when npm is unreachable. */
async function latestVersion(fresh: boolean): Promise<string | null> {
  const file = join(configDir(), 'latest.json');
  const cached = readJson<Cached>(file);
  const hit = fresh ? null : cachedLatest(cached, Date.now());
  if (hit) return hit;
  const version = await fetchLatest();
  if (!version) return cached?.version ?? null;
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version, at: Date.now() })}\n`);
  return version;
}

/** One upgrade per project at a time: two sessions opened together must not install over each other. */
function lock(): (() => void) | null {
  const dir = join(configDir(), 'locks');
  const file = join(dir, `${createHash('sha1').update(ROOT).digest('hex').slice(0, 16)}.lock`);
  mkdirSync(dir, { recursive: true });
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS) rmSync(file, { force: true });
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch {
    return null;
  }
  return () => rmSync(file, { force: true });
}

function dirtyPaths(): Set<string> {
  const out = spawnSync('git', ['-C', ROOT, 'status', '--porcelain'], { encoding: 'utf8' });
  if (out.status !== 0) return new Set();
  return new Set(
    out.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(3)),
  );
}

function run(cmd: string, argv: string[]): string | null {
  const out = spawnSync(cmd, argv, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: INSTALL_TIMEOUT_MS,
    env: process.env,
  });
  if (out.error) return out.error.message;
  if (out.status !== 0)
    return `${cmd} ${argv[0]} exited ${out.status}: ${(out.stderr || out.stdout).trim().slice(-400)}`;
  return null;
}

/**
 * Installs `to` and runs that version's own `skills`, so the newest skills,
 * scripts and hooks land. A `skills` that installed everything and stopped
 * only on the project's own deployment files is no failed upgrade: the
 * caller says what is left (ownDeployment).
 */
function install(from: string, to: string): Outcome {
  const before = dirtyPaths();
  const added = run('pnpm', ['add', `${PACKAGE_NAME}@^${to}`]);
  if (added) return { kind: 'failed', from, to, error: added };
  const skills = run(join(ROOT, 'node_modules', '.bin', 'design-hub'), ['skills']);
  if (skills && !ownDeploymentIn().length) return { kind: 'failed', from, to, error: skills };
  const now = facts(to).installed;
  if (now !== to)
    return { kind: 'failed', from, to, error: `node_modules has ${now ?? 'nothing'} after the install` };
  const changed = [...dirtyPaths()].filter((p) => !before.has(p)).sort();
  return { kind: 'upgraded', from, to, changed };
}

async function attempt(fresh: boolean, checkOnly: boolean) {
  const latest = await latestVersion(fresh);
  const f = facts(latest);
  const decision = decide(f);
  if (checkOnly) return { f, decision, outcome: null };
  if ('skip' in decision) {
    const outcome: Outcome | null =
      decision.available && f.installed
        ? { kind: 'available', from: f.installed, to: decision.available }
        : null;
    return { f, decision, outcome };
  }
  const release = lock();
  if (!release) return { f, decision: { skip: 'another session is upgrading this project' }, outcome: null };
  try {
    return { f, decision, outcome: install(f.installed as string, decision.upgrade) };
  } finally {
    release();
  }
}

/** The version the project is on after an attempt. */
const nowOn = (f: Facts, outcome: Outcome | null) =>
  (outcome?.kind === 'upgraded' ? outcome.to : f.installed) ?? undefined;

/**
 * SessionStart: says nothing unless something changed or is waiting, or the
 * project still has its own deployment files, which it says every session
 * until they are gone. On the owner's Mac, in a project linked to their
 * studio, it also names the GitHub changes waiting (githubAsk). In a studio
 * folder it does nothing and says nothing: a studio upgrades by `studio
 * deploy`, never by this hook.
 */
/** How long the session hook waits for the Keychain. */
const KEYCHAIN_WITHIN = 2000;

export async function upgradeHook(): Promise<void> {
  if (isStudioFolder(ROOT)) return;
  // Asked beside the upgrade, never after it, with a short wait of its own: it can never slow a session.
  // Its Keychain read stops after KEYCHAIN_WITHIN too: a locked keychain never holds a session start.
  const github = (async () => {
    const deps = realProjectDeps();
    return githubAsk({ ...deps, mac: { ...deps.mac, security: securityWithin(KEYCHAIN_WITHIN) } });
  })().catch(() => null);
  const { f, outcome } = await attempt(false, false);
  const left = ownDeploymentIn();
  const said = [
    outcome ? report(outcome) : null,
    left.length ? ownDeployment(left, nowOn(f, outcome)) : null,
    await github,
  ].filter((r) => r !== null);
  if (!said.length) return;
  console.log(
    JSON.stringify({
      systemMessage: said.map((r) => r.systemMessage).join(' '),
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: said.map((r) => r.additionalContext).join('\n\n'),
      },
    }),
  );
}

/** Says what `skills` and the session hook say while the project still has its own deployment files, and fails the same way. */
export async function main({ flags }: Args<typeof spec>) {
  notInStudioFolder();
  const { f, decision, outcome } = await attempt(true, flags.check);
  const left = ownDeploymentIn();
  const own = left.length ? ownDeployment(left, nowOn(f, outcome)) : null;
  return {
    ok: outcome?.kind !== 'failed' && !own,
    installed: f.installed,
    latest: f.latest,
    decision,
    ...(outcome ? { outcome, ...report(outcome) } : {}),
    ...(own ? { error: own.error, fix: own.fix } : {}),
  };
}
