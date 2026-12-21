/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type Found,
  homeOf,
  rowsOf,
  type SourceRule,
  specificity,
  splitSelectors,
  winners,
} from './cascade.ts';

const rule = (selector: string, more: Partial<SourceRule> = {}): SourceRule => ({
  file: 'prototypes/a/styles.css',
  line: 1,
  column: 1,
  selector,
  match: selector,
  conditions: [],
  own: true,
  decls: [],
  ...more,
});
let order = 0;
const found = (selector: string | null, prop: string, value: string, more: Partial<Found> = {}): Found => ({
  prop,
  value,
  important: false,
  rule: selector === null ? null : rule(selector),
  specificity: selector === null ? [0, 0, 0] : specificity(selector),
  order: order++,
  layer: null,
  ...more,
});
const said = (list: Found[]) => list.map((d) => `${d.prop}: ${d.value}`);

test('specificity counts ids, classes and tags, and reads the functional pseudo-classes', () => {
  const rows: [string, number[]][] = [
    ['h3.card__title', [0, 1, 1]],
    ['#a .b > c + d', [1, 1, 2]],
    ['*', [0, 0, 0]],
    [':where(.a, #b) .c', [0, 1, 0]],
    [':is(.a, #b) c', [1, 0, 1]],
    [':not(.a .b)', [0, 2, 0]],
    ['a:hover::before', [0, 1, 2]],
    ['a:after', [0, 0, 2]],
    ['.page[data-density="com.pact, x"] .row', [0, 3, 0]],
    ['li:nth-child(2n + 1 of .on, #x)', [1, 1, 1]],
    ['.sm\\:flex', [0, 1, 0]],
    ['.a:nth-child(2n+1)', [0, 2, 0]],
  ];
  for (const [selector, want] of rows) assert.deepEqual([...specificity(selector)], want, selector);
});

test('a selector list splits only at its own commas', () => {
  assert.deepEqual(splitSelectors('.a, :is(.b, .c) d, [x="1,2"]'), ['.a', ':is(.b, .c) d', '[x="1,2"]']);
});

test('the strongest declaration of each longhand counts, whatever shorthand set it', () => {
  const list = [
    found('.row', 'padding', '8px 16px'),
    found('.page[data-density] .row', 'padding-block', '4px'),
    found('.row', 'color', 'red'),
  ];
  assert.deepEqual(said(winners(list, 'padding')), ['padding: 8px 16px', 'padding-block: 4px']);
  // A later shorthand as strong hides the longhand before it.
  assert.deepEqual(
    said(winners([found('.a', 'padding-top', '1px'), found('.b', 'padding', '2px')], 'padding')),
    ['padding: 2px'],
  );
  assert.deepEqual(said(winners([found('.a', 'font', '500 12px/18px x')], 'font-size')), [
    'font: 500 12px/18px x',
  ]);
});

test('importance, the own style, layers, specificity and order decide in that order', () => {
  const one = (...list: Found[]) => said(winners(list, 'color'));
  assert.deepEqual(one(found('#a', 'color', 'id'), found('.a', 'color', 'class')), ['color: id']);
  assert.deepEqual(one(found('.a', 'color', 'first'), found('.b', 'color', 'last')), ['color: last']);
  assert.deepEqual(one(found(null, 'color', 'inline'), found('#a', 'color', 'id')), ['color: inline']);
  assert.deepEqual(one(found(null, 'color', 'inline'), found('a', 'color', 'forced', { important: true })), [
    'color: forced',
  ]);
  assert.deepEqual(one(found('a', 'color', 'plain'), found('#a', 'color', 'layered', { layer: 0 })), [
    'color: plain',
  ]);
  assert.deepEqual(
    one(
      found('a', 'color', 'first layer', { layer: 0, important: true }),
      found('#a', 'color', 'later layer', { layer: 1, important: true }),
    ),
    ['color: first layer'],
  );
});

test('a field no rule sets still has a row, and a gap shows only where it does something', () => {
  const rows = (display: string) =>
    rowsOf([found('.a', 'color', 'red')], (p) => (p === 'display' ? display : 'x'));
  const block = rows('block');
  assert.ok(!block.some((r) => r.field.prop === 'gap' || r.field.prop === 'flex-direction'));
  assert.ok(rows('inline-grid').some((r) => r.field.prop === 'gap'));
  assert.ok(rows('flex').some((r) => r.field.prop === 'flex-direction'));
  assert.deepEqual(
    block.filter((r) => r.field.prop === 'color').map((r) => [r.value, r.from, r.rule?.selector]),
    [['red', 'own', '.a']],
  );
  assert.deepEqual(
    block.filter((r) => r.field.prop === 'opacity').map((r) => [r.value, r.from, r.rule]),
    [[null, 'none', null]],
  );
});

test('a new declaration goes in the plainest rule of the prototype that always holds', () => {
  const at = (selector: string, more: Partial<SourceRule> = {}) => ({
    rule: rule(selector, more),
    specificity: specificity(selector),
  });
  const list = [
    at('*'),
    at('li'),
    at('.badge', { file: 'kit/badge.css' }),
    at('.row'),
    at('.row:last-child'),
    at('.page[data-density] .row'),
    at('.row', { conditions: [{ kind: 'media', params: '(max-width: 640px)' }], line: 9 }),
  ];
  assert.equal(homeOf(list)?.selector, '.row');
  assert.equal(homeOf(list)?.line, 1);
  assert.equal(homeOf(list.slice(0, 3))?.file, 'kit/badge.css');
  assert.equal(homeOf(list.slice(0, 2)), null);
  assert.equal(homeOf([at('.lib', { own: false })]), null);
});
