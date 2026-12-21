import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due } from './updates.ts';

test('the app looks for an update at most once an hour', () => {
  const hour = 3_600_000;
  assert.equal(due(Number.NEGATIVE_INFINITY, 0), true, 'the first look always runs');
  assert.equal(due(1000, 1000 + hour - 1), false);
  assert.equal(due(1000, 1000 + hour), true);
});
