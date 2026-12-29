import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Row } from '../contract.ts';
import { isTooTall, partsOf, slotsOf, stepped, tokenIn, tokensFor, withUnit } from './values.ts';

const TOKENS = [
  { name: '--bg-primary', resolved: '#ffffff' },
  { name: '--text-primary', resolved: '#101828' },
  { name: '--radius-sm', resolved: '6px' },
  { name: '--space-5', resolved: '20px' },
  { name: '--shadow-sm', resolved: '0 1px 3px 0 rgb(0 0 0 / 0.1)' },
  { name: '--ease-out', resolved: 'cubic-bezier(0, 0, 1, 1)' },
  { name: '--text-lg', resolved: '1.125rem' },
];

test('tokens are offered by kind, the ones named for the property first', () => {
  const names = (prop: string, kind: Parameters<typeof tokensFor>[0]['kind']) =>
    tokensFor({ prop, kind }, TOKENS).map((t) => t.name);
  assert.deepEqual(names('color', 'color'), ['--text-primary', '--bg-primary']);
  assert.deepEqual(names('background', 'color'), ['--bg-primary', '--text-primary']);
  assert.deepEqual(names('border-radius', 'radius'), ['--radius-sm']);
  assert.deepEqual(names('padding', 'space'), ['--space-5']);
  assert.deepEqual(names('font-size', 'type-size'), ['--text-lg']);
  assert.deepEqual(names('box-shadow', 'shadow'), ['--shadow-sm']);
  assert.deepEqual(names('opacity', 'number'), []);
});

test('a single number steps with its unit, a token from what it stands for, and nothing else steps', () => {
  assert.equal(stepped('padding', '16px', '16px', 1), '17px');
  assert.equal(stepped('padding', '16px', '16px', -10), '6px');
  assert.equal(stepped('padding', '4px', '4px', -10), '0px');
  assert.equal(stepped('margin', '4px', '4px', -10), '-6px');
  assert.equal(stepped('padding', 'var(--space-5)', '20px', 1), '21px');
  assert.equal(stepped('opacity', '0.98', '0.98', 1), '1');
  assert.equal(stepped('font-weight', '500', '500', 1), '600');
  assert.equal(stepped('font-size', '1.25rem', '20px', -1), '1.2rem');
  assert.equal(stepped('padding', '8px 16px', '8px 16px', 1), null);
  assert.equal(stepped('width', 'auto', 'auto', 1), null);
});

test('a value that is one token names it', () => {
  assert.equal(tokenIn('var(--space-5)'), '--space-5');
  assert.equal(tokenIn('var(--space-5, 4px)'), null);
  assert.equal(tokenIn('0 var(--space-5)'), null);
});

test('a bare number takes the unit of what it replaces', () => {
  assert.equal(withUnit('16', '1rem', '16px'), '16rem');
  assert.equal(withUnit(' 900 ', 'var(--w)', '1280px'), '900px');
  assert.equal(withUnit('8', '0', 'normal'), '8px');
  assert.equal(withUnit('auto', '1px'), null);
  assert.equal(isTooTall('line-height', '24'), true);
  assert.equal(isTooTall('line-height', '1.5'), false);
});

test('a token is offered for the property it is named for, and one that is the value already comes first', () => {
  const kit = [
    { name: '--font-size-body', resolved: '14px' },
    { name: '--font-size-headline', resolved: '18px' },
    { name: '--line-height-body', resolved: '20px' },
    { name: '--leading-tight', resolved: '1.2' },
    { name: '--letter-spacing-tight', resolved: '-0.02em' },
    { name: '--weight-medium', resolved: '500' },
    { name: '--space-xs', resolved: '8px' },
    { name: '--space-sm', resolved: '12px' },
  ];
  const names = (prop: string, kind: Parameters<typeof tokensFor>[0]['kind'], value?: string) =>
    tokensFor({ prop, kind }, kit, value).map((t) => t.name);
  assert.deepEqual(names('font-size', 'type-size'), ['--font-size-body', '--font-size-headline']);
  assert.deepEqual(names('line-height', 'type-size'), ['--line-height-body', '--leading-tight']);
  assert.deepEqual(names('letter-spacing', 'type-size'), ['--letter-spacing-tight']);
  assert.deepEqual(names('font-weight', 'number'), ['--weight-medium']);
  assert.deepEqual(names('gap', 'space', '12px'), ['--space-sm', '--space-xs']);
});

const row = (prop: string, kind: Row['field']['kind'], value: string, computed = value): Row => ({
  field: { prop, label: prop, group: 'Layout', kind },
  prop,
  value,
  computed,
  important: false,
  from: 'own',
  rule: null,
});

test('a value of several parts is one field for each, and setting one keeps the others', () => {
  assert.deepEqual(partsOf('calc(4px + var(--a)) var(--b)  8px'), [
    'calc(4px + var(--a))',
    'var(--b)',
    '8px',
  ]);
  const two = row('padding', 'space', 'var(--space-xs) 16px', '8px 16px');
  const slots = slotsOf(two, 'var(--space-xs) 16px', []);
  assert.deepEqual(
    slots.map((s) => [s.suffix, s.value, s.computed]),
    [
      [' Y', 'var(--space-xs)', '8px'],
      [' X', '16px', '16px'],
    ],
  );
  assert.equal(slots[1].whole('var(--space-md)'), 'var(--space-xs) var(--space-md)');
  // The browser drops sides that say the same.
  const four = row('padding', 'space', '8px 16px 8px 8px', '8px 16px 8px 8px');
  assert.equal(slotsOf(four, '8px 16px 8px 8px', [])[3].suffix, ' left');
  // Typing a second value in one field does not take the field away.
  assert.equal(slotsOf(row('padding', 'space', '8px'), '8px 16px', []).length, 1);
});

test('a border’s color is a field of its own', () => {
  const line = [
    { name: '--line', resolved: '#eaecf0', value: '#eaecf0', file: '', line: 1, column: 1, selector: '' },
  ];
  const border = row('border', 'border', '1px solid var(--line)', '1px solid rgb(234, 236, 240)');
  const [rest, color] = slotsOf(border, '1px solid var(--line)', line);
  assert.deepEqual(
    [rest.value, color.value, color.computed],
    ['1px solid', 'var(--line)', 'rgb(234, 236, 240)'],
  );
  assert.equal(color.whole('#fff'), '1px solid #fff');
  assert.equal(rest.whole('2px dashed'), '2px dashed var(--line)');
  assert.equal(slotsOf(row('border', 'border', 'none'), 'none', line).length, 1);
});
