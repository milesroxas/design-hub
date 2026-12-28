import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBehind } from './release.ts';

test('a version is behind only when an older major, minor or patch', () => {
  assert.equal(isBehind('0.18.8', '0.18.9'), true);
  assert.equal(isBehind('0.18.8', '0.19.0'), true);
  assert.equal(isBehind('0.18.8', '1.0.0'), true);
  assert.equal(isBehind('0.18.8', '0.18.8'), false);
  assert.equal(isBehind('0.18.10', '0.18.9'), false);
  assert.equal(isBehind('0.19.0', '0.18.9'), false);
  assert.equal(isBehind('0.18.9-rc.1', '0.18.9'), false);
});
