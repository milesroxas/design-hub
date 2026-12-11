import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWide, svgSize } from './brand.ts';

test('an SVG’s size is its width and height, else its viewBox; neither is no size', () => {
  assert.deepEqual(svgSize('<svg width="120px" height="40" viewBox="0 0 1 1">'), { width: 120, height: 40 });
  assert.deepEqual(svgSize('<?xml version="1.0"?><svg viewBox="0, 0, 300 100">'), {
    width: 300,
    height: 100,
  });
  assert.deepEqual(svgSize('<svg width="100%" height="100%" viewBox="0 0 24 24">'), {
    width: 24,
    height: 24,
  });
  assert.equal(svgSize('<svg width="10">'), null);
  assert.equal(svgSize('<png/>'), null);
});

test('a logo at least twice as wide as tall is a wordmark', () => {
  assert.equal(isWide({ width: 200, height: 100 }), true);
  assert.equal(isWide({ width: 199, height: 100 }), false);
});
