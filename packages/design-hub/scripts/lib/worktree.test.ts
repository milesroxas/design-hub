import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyFromMain, includedPaths, mainProjectOf } from './worktree.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  });

/** A repo with the project in `sub` (or at its top), one commit, and a linked worktree beside it. */
function repoWithWorktree(sub = '') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-')));
  const main = join(base, 'main');
  mkdirSync(join(main, sub), { recursive: true });
  git(main, 'init', '-q');
  writeFileSync(join(main, sub, 'package.json'), '{}\n');
  git(main, 'add', '.');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
  git(main, 'worktree', 'add', '-q', join(base, 'wt'));
  return { base, main: join(main, sub), wt: join(base, 'wt', sub) };
}

test('.worktreeinclude takes plain relative paths and skips comments, globs and escapes', () => {
  assert.deepEqual(includedPaths('# keys\n.env\n\n/.impeccable/config.local.json\n.env.*\n../x\n/abs/'), [
    '.env',
    '.impeccable/config.local.json',
    'abs',
  ]);
});

test('the main checkout itself is not a worktree', () => {
  const { base, main } = repoWithWorktree();
  assert.equal(mainProjectOf(main), null);
  assert.equal(copyFromMain(main), null);
  rmSync(base, { recursive: true, force: true });
});

test('a fresh worktree gets the main checkout’s .env without its port, and keeps what it has', () => {
  const { base, main, wt } = repoWithWorktree('project');
  writeFileSync(join(main, '.env'), 'PORT=3100\nTYPESAFE_API_KEY=abc\n');
  writeFileSync(join(main, '.worktreeinclude'), '.env\n.impeccable/config.local.json\nmissing.json\n');
  mkdirSync(join(main, '.impeccable'));
  writeFileSync(join(main, '.impeccable', 'config.local.json'), '{"a":1}');
  assert.equal(mainProjectOf(wt), main);
  assert.deepEqual(copyFromMain(wt), { from: main, copied: ['.env', '.impeccable/config.local.json'] });
  assert.equal(readFileSync(join(wt, '.env'), 'utf8'), 'TYPESAFE_API_KEY=abc\n');
  writeFileSync(join(wt, '.env'), 'PORT=3200\n');
  assert.deepEqual(copyFromMain(wt), { from: main, copied: [] });
  assert.equal(readFileSync(join(wt, '.env'), 'utf8'), 'PORT=3200\n');
  rmSync(base, { recursive: true, force: true });
});

test('a project without .worktreeinclude still gets .env', () => {
  const { base, main, wt } = repoWithWorktree();
  writeFileSync(join(main, '.env'), 'TYPESAFE_API_KEY=abc\n');
  assert.deepEqual(copyFromMain(wt)?.copied, ['.env']);
  rmSync(base, { recursive: true, force: true });
});
