import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACKAGE } from '../server/paths.ts';
import { buildInfo, buildSource, packageVersion } from './build-info.ts';

test('the version is the package’s own', () => {
  assert.equal(packageVersion(), JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')).version);
});

test('the module says the version, and when a build ran or null in dev', () => {
  assert.equal(
    buildSource('1.2.3', '2026-12-08T10:00:00.000Z'),
    'export const version = "1.2.3";\nexport const builtAt = "2026-12-08T10:00:00.000Z";\nexport const devOfLinked = false;\n',
  );
  assert.equal(
    buildSource('1.2.3', null, true),
    'export const version = "1.2.3";\nexport const builtAt = null;\nexport const devOfLinked = true;\n',
  );
});

test('a build stamps its time; dev stamps none', () => {
  const run = (command: 'build' | 'serve') => {
    const plugin = buildInfo();
    (plugin.configResolved as (c: { command: string }) => void)({ command });
    const id = (plugin.resolveId as (id: string) => string | null)('virtual:design-hub/build');
    assert.equal(id, '\0virtual:design-hub/build');
    return (plugin.load as (id: string) => string | null)(id as string) ?? '';
  };
  assert.match(run('build'), /builtAt = "\d{4}-\d\d-\d\dT/);
  assert.match(run('serve'), /builtAt = null;/);
  const plugin = buildInfo();
  assert.equal((plugin.resolveId as (id: string) => string | null)('other'), null);
});
