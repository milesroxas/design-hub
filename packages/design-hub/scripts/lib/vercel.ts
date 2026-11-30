/// <reference types="node" />
// The Vercel CLI, called the one way the scripts call it: `vercel` returns
// null when the CLI is missing, so a caller decides whether that is a
// failure, and `whoami` names the signed-in account. The studio's host
// adapter (host.ts) and `design-hub signin` are its callers.
import { spawnSync } from 'node:child_process';

export type Run = { status: number; stdout: string; stderr: string };

export function vercel(
  cwd: string,
  args: string[],
  input?: string,
  env: NodeJS.ProcessEnv = process.env,
): Run | null {
  const out = spawnSync('vercel', args, { cwd, encoding: 'utf8', input, env });
  if (out.error) return null;
  return { status: out.status ?? 1, stdout: out.stdout ?? '', stderr: out.stderr ?? '' };
}

/** The signed-in account, or null when the CLI is missing or signed out. */
export function whoami(cwd: string): string | null {
  const out = vercel(cwd, ['whoami']);
  if (out?.status !== 0) return null;
  return out.stdout.trim().split('\n').pop()?.trim() || null;
}
