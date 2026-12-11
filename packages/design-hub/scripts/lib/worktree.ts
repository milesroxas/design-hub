/// <reference types="node" />
// A new git worktree of a project (T3 Code, Claude Code, `git worktree add`)
// starts without the main checkout's gitignored files: .env with the TypeSafe
// key and the CMS tokens, a local Impeccable config. The project's
// .worktreeinclude lists them; Claude Code copies them itself when it makes a
// worktree, and bootstrap copies them for every other tool. A file already in
// the worktree is never replaced.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

/** What a project without its own .worktreeinclude copies: projects made before it existed. */
const DEFAULT_INCLUDE = ['.env'];

/** The paths a .worktreeinclude names: one plain relative path a line, `#` for comments. Globs are skipped. */
export function includedPaths(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !/[*?[\]!]/.test(line))
    .map((line) => line.replace(/^\/+|\/+$/g, ''))
    .filter((line) => line && !isAbsolute(line) && !line.split('/').includes('..'));
}

function git(dir: string, args: string[]): string | null {
  const out = spawnSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return out.status === 0 ? out.stdout.trim() : null;
}

/** The same project folder in the main checkout, when `root` is in a linked worktree; else null. */
export function mainProjectOf(root: string): string | null {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const list = git(root, ['worktree', 'list', '--porcelain']);
  const main = list?.match(/^worktree (.+)$/m)?.[1];
  if (!top || !main || !existsSync(main)) return null;
  if (realpathSync(top) === realpathSync(main)) return null;
  return join(main, relative(realpathSync(top), realpathSync(root)));
}

/** A .env copied from the main checkout loses its PORT: that is the main checkout's claim, and this folder claims its own. */
function withoutPort(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*PORT\s*=/.test(line))
    .join('\n');
}

/**
 * Copies what .worktreeinclude names from the main checkout into this
 * worktree, skipping files already here. Null when `root` is not a linked
 * worktree; else the main checkout's folder and the paths copied.
 */
export function copyFromMain(root: string): { from: string; copied: string[] } | null {
  const main = mainProjectOf(root);
  if (!main) return null;
  const listFile = [join(root, '.worktreeinclude'), join(main, '.worktreeinclude')].find(existsSync);
  const paths = listFile ? includedPaths(readFileSync(listFile, 'utf8')) : DEFAULT_INCLUDE;
  const copied: string[] = [];
  for (const path of paths) {
    const source = join(main, path);
    const target = join(root, path);
    if (existsSync(target) || !existsSync(source)) continue;
    mkdirSync(dirname(target), { recursive: true });
    if (path === '.env') writeFileSync(target, withoutPort(readFileSync(source, 'utf8')), { mode: 0o600 });
    else copyFileSync(source, target);
    copied.push(path);
  }
  return { from: main, copied };
}
