import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACKAGE, PACKAGE_SKILLS } from '../server/paths.ts';
import { OWN_DEPLOYMENT_SECTION } from './lib/update.ts';
import { addScripts, installSkills, ownDeploymentIn, SCRIPTS } from './skills.ts';

test('every project-facing skill is copied, with its references; the global one stays out', () => {
  const into = mkdtempSync(join(tmpdir(), 'skills-'));
  const names = installSkills(PACKAGE_SKILLS, into);
  assert.ok(names.includes('miles-prototype'));
  assert.ok(!names.includes('miles-design-hub'));
  assert.deepEqual(readdirSync(into).sort(), names);
  assert.ok(existsSync(join(into, 'miles-prototype', 'references', 'motion.md')));
  assert.deepEqual(installSkills(PACKAGE_SKILLS, into), names);
});

test('a retired skill is removed from the project; a skill of its own is kept', () => {
  const into = mkdtempSync(join(tmpdir(), 'skills-'));
  for (const name of ['miles-conductor', 'team-notes']) {
    mkdirSync(join(into, name));
    writeFileSync(join(into, name, 'SKILL.md'), '---\nname: x\n---\n');
  }
  const names = installSkills(PACKAGE_SKILLS, into);
  assert.ok(names.includes('miles-worktrees'));
  assert.ok(!existsSync(join(into, 'miles-conductor')));
  assert.ok(existsSync(join(into, 'team-notes', 'SKILL.md')));
});

test('an upgraded project gains the scripts it lacks; its own are kept', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'scripts-')), 'package.json');
  writeFileSync(
    file,
    `${JSON.stringify({ name: 'p', scripts: { dev: 'design-hub dev --open', lint: 'x' } }, null, 2)}\n`,
  );
  const added = addScripts(file);
  assert.ok(added.includes('share') && added.includes('signin'));
  assert.ok(!added.includes('dev'));
  const { scripts } = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(scripts.dev, 'design-hub dev --open');
  assert.equal(scripts.lint, 'x');
  assert.equal(scripts.share, 'design-hub share');
  assert.deepEqual(addScripts(file), []);
  assert.deepEqual(addScripts(join(tmpdir(), 'no-such-dir', 'package.json')), []);
});

test("the template's scripts are the ones an upgrade adds", () => {
  const template = join(PACKAGE, '..', 'create-design-hub', 'template', 'package.json');
  assert.deepEqual(JSON.parse(readFileSync(template, 'utf8')).scripts, SCRIPTS);
});

test('a project that still has its own deployment gets everything installed, then a failure naming what to remove', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-deploy-'));
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'p', scripts: {} })}\n`);
  mkdirSync(join(dir, 'api'));
  for (const file of ['proxy.ts', 'api/review.ts', 'vercel.json']) writeFileSync(join(dir, file), '');
  assert.deepEqual(ownDeploymentIn(dir), ['proxy.ts', 'api/review.ts', 'vercel.json']);
  // The CLI as an older version's session hook runs it after the install: that hook passes on the last 400 characters.
  const skills = () =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), 'skills'], {
      env: { ...process.env, DESIGN_HUB_ROOT: dir },
      encoding: 'utf8',
    });
  const out = skills();
  assert.equal(out.status, 1);
  const printed = JSON.parse(out.stdout);
  assert.equal(printed.ok, false);
  assert.ok(printed.installed.includes('miles-deploy'));
  assert.ok(existsSync(join(dir, '.claude', 'skills', 'miles-deploy', 'SKILL.md')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.share, 'design-hub share');
  assert.match(printed.error, /proxy\.ts, api\/review\.ts, vercel\.json/);
  const tail = (out.stderr || out.stdout).trim().slice(-400);
  assert.ok(tail.includes(JSON.stringify(printed.fix).slice(1, -1)), tail);
  // The section the message sends the agent to is in the skill it installed.
  const deploy = readFileSync(join(dir, '.claude', 'skills', 'miles-deploy', 'SKILL.md'), 'utf8');
  assert.ok(deploy.includes(`\n## ${OWN_DEPLOYMENT_SECTION}\n`));
  // `upgrade` run by hand says the same, and fails the same way (npm is never asked here).
  const upgrade = spawnSync(
    process.execPath,
    [
      '--import',
      'data:text/javascript,globalThis.fetch=async()=>{throw new Error("offline")}',
      join(import.meta.dirname, 'cli.ts'),
      'upgrade',
      '--check',
    ],
    {
      env: { ...process.env, DESIGN_HUB_ROOT: dir, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'config-')) },
      encoding: 'utf8',
    },
  );
  assert.equal(upgrade.status, 1);
  const upgraded = JSON.parse(upgrade.stdout);
  assert.equal(upgraded.ok, false);
  assert.equal(upgraded.error, printed.error);
  assert.equal(upgraded.fix, printed.fix);
  // Once they are gone, the same command passes.
  for (const file of ['proxy.ts', 'api/review.ts', 'vercel.json']) rmSync(join(dir, file));
  assert.equal(skills().status, 0);
});

test('in a studio folder skills, upgrade and the session hook change nothing and never call its site a leftover deployment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-folder-'));
  cpSync(join(PACKAGE, 'templates', 'studio'), dir, { recursive: true });
  const files = () => readdirSync(dir, { recursive: true }).map(String).sort();
  const before = files();
  assert.ok(before.includes('proxy.ts') && before.includes('vercel.json'));
  assert.deepEqual(ownDeploymentIn(dir), []);
  const cli = (...argv: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), ...argv], {
      env: { ...process.env, DESIGN_HUB_ROOT: dir, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'config-')) },
      input: '{}',
      encoding: 'utf8',
    });
  for (const command of ['skills', 'upgrade']) {
    const out = cli(command);
    assert.equal(out.status, 1, command);
    const printed = JSON.parse(out.stdout);
    assert.equal(printed.ok, false);
    assert.equal(printed.code, 'studio_folder');
    assert.match(printed.fix, /pnpm add @milesroxas\/design-hub@<version>, then design-hub studio deploy/);
    assert.doesNotMatch(out.stdout, /own deployment|one thing is left/);
  }
  const hook = cli('hook', 'update');
  assert.equal(hook.status, 0);
  assert.equal(hook.stdout.trim(), '');
  assert.deepEqual(files(), before);
});
