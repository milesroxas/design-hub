import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changeOf,
  curveIn,
  fitted,
  isTransition,
  nameOf,
  numberIn,
  partsOf,
  shortOf,
  TRANSITIONS,
} from './dials.ts';

test('a number is held inside its control and on its step', () => {
  assert.equal(fitted(130, { min: 3, max: 120, step: 1 }), 120);
  assert.equal(fitted(-4, { min: 3, max: 120, step: 1 }), 3);
  assert.equal(fitted(0.3000001, { min: 0, max: 1, step: 0.05 }), 0.3);
  assert.equal(fitted(6, { min: 1, max: 10, step: 4 }), 5);
  // The far end counts even when the steps miss it.
  assert.equal(fitted(10, { min: 0, max: 10, step: 4 }), 10);
  assert.equal(fitted(7.25, {}), 7.25);
});

test('typed words that are no number are none', () => {
  assert.equal(numberIn(' 1,5 '), 1.5);
  assert.equal(numberIn(''), null);
  assert.equal(numberIn('12px'), null);
});

test('a curve is read as CSS writes it or as four numbers', () => {
  assert.deepEqual(curveIn('cubic-bezier(0.2, 0, 0, 1)'), [0.2, 0, 0, 1]);
  assert.deepEqual(curveIn('.2,-1,.3,2'), [0.2, -1, 0.3, 2]);
  assert.equal(curveIn('0.2, 0, 0'), null);
  assert.equal(curveIn('2, 0, 0, 1'), null);
});

test('a transition shows only the numbers it has', () => {
  assert.ok(isTransition(TRANSITIONS.spring));
  assert.deepEqual(
    partsOf(TRANSITIONS.spring).map((p) => p.key),
    ['visualDuration', 'bounce'],
  );
  assert.deepEqual(
    partsOf(TRANSITIONS.easing).map((p) => p.key),
    ['duration'],
  );
});

test('a value reads as words, never as code', () => {
  assert.equal(shortOf(false), 'off');
  assert.equal(shortOf({ x: 4, y: -2 }), '4, -2');
  assert.equal(shortOf(TRANSITIONS.spring), 'spring, duration 0.3 s, bounce 0.2');
  assert.equal(shortOf(TRANSITIONS.easing), 'easing, duration 0.3 s, curve 0.25, 0.1, 0.25, 1');
  assert.equal(shortOf('compact'), 'compact');
});

test('a changed transition says only the parts that changed, unless its kind did', () => {
  assert.deepEqual(changeOf(TRANSITIONS.easing, { ...TRANSITIONS.easing, duration: 0.5 }), {
    from: 'duration 0.3 s',
    to: 'duration 0.5 s',
  });
  assert.match(changeOf(TRANSITIONS.easing, TRANSITIONS.spring).from, /^easing, /);
  assert.deepEqual(changeOf(8, 30), { from: '8', to: '30' });
});

test('a control in a folder is named with its folder', () => {
  const radius = { path: 'card.radius', label: 'Radius', type: 'slider' as const };
  const card = { path: 'card', label: 'Card', type: 'folder' as const, dials: [radius] };
  assert.equal(nameOf([card], 'card.radius'), 'Card, Radius');
  assert.equal(nameOf([card], 'gone'), undefined);
});
