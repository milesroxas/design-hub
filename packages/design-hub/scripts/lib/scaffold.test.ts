import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mustBeMade } from './scaffold.ts';

test('a folder that was not made says why and what to do, in create-design-hub’s own words when it has any', () => {
  mustBeMade('{"ok":true,"path":"/a"}');
  assert.throws(() => mustBeMade('{"ok":false,"error":"pnpm is not installed.","fix":"corepack enable"}'), {
    message: 'The project’s folder could not be made. pnpm is not installed.',
    detail: {
      code: 'scaffold_failed',
      stderr: '',
      fix: 'corepack enable. Then run the same command again.',
    },
  });
  assert.throws(() => mustBeMade(''), {
    message: 'The project’s folder could not be made.',
    detail: {
      code: 'scaffold_failed',
      stderr: '',
      fix: 'Check this Mac is online. Then run the same command again.',
    },
  });
});
