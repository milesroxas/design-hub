import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Draft, withRequest } from './useDrafts.ts';

const draft = (text: string, asked?: string): Draft => ({
  text,
  images: [],
  waits: false,
  asked: asked === undefined ? undefined : { text: asked },
});
const textOf = (had: Draft, request: string) => withRequest(had, request).text;

test('a message holds one request: the next one takes its place', () => {
  assert.equal(textOf(draft(''), 'A'), 'A');
  assert.equal(textOf(draft('A', 'A'), 'B $& B'), 'B $& B');
  assert.equal(textOf(draft('A', 'A'), 'A'), 'A');
});

test('a request keeps the person’s own words, a request they changed too', () => {
  assert.equal(textOf(draft('mine\n'), 'A'), 'mine\n\nA');
  assert.equal(textOf(draft('mine\n\nask a\n\nmore', 'ask a'), 'ask b'), 'mine\n\nask b\n\nmore');
  assert.equal(textOf(draft('ask a, changed', 'ask a?'), 'ask b'), 'ask a, changed\n\nask b');
});
