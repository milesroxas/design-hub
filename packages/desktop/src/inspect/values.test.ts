import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTooTall, stepped, tokenIn, tokensFor, withUnit } from './values.ts';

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
