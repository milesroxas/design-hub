import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ControlMeta } from 'dialkit';
import { dialOf } from './dials.ts';

test('a slider keeps its range, and its hint is found by its label', () => {
  const gap = { type: 'slider', path: 'gap', label: 'Gap', min: 0, max: 40, step: 2 } as ControlMeta;
  assert.deepEqual(dialOf(gap, { Gap: 'Between cards' }), { ...gap, hint: 'Between cards' });
  assert.equal('hint' in dialOf(gap), false);
});

test('a select says every option as a value and a label', () => {
  const size = {
    type: 'select',
    path: 'size',
    label: 'Size',
    options: ['s', { value: 'l', label: 'Large' }],
  } as ControlMeta;
  assert.deepEqual(dialOf(size).options, [
    { value: 's', label: 's' },
    { value: 'l', label: 'Large' },
  ]);
});

test('a folder carries its controls, whose hints are kept under the labels down to them', () => {
  const blur = { type: 'toggle', path: 'card.blur', label: 'Blur' } as ControlMeta;
  const card = { type: 'folder', path: 'card', label: 'Card', children: [blur] } as ControlMeta;
  assert.deepEqual(dialOf(card, { Blur: 'not this one', 'Card / Blur': 'Behind the card' }).dials, [
    { ...blur, hint: 'Behind the card' },
  ]);
});

test('a pad has two axes, named and ranged when the prototype says nothing', () => {
  const pad = { type: 'pad', path: 'at', label: 'At' } as ControlMeta;
  assert.deepEqual(dialOf(pad).axes, {
    x: { label: 'X', min: -1, max: 1, step: 0.01 },
    y: { label: 'Y', min: -1, max: 1, step: 0.01 },
  });
  const own: ControlMeta = {
    ...pad,
    pad: { type: 'pad', x: [5, 0, 10, 1], y: [0, 0, 1], labels: { x: 'Left' } },
  };
  assert.deepEqual(dialOf(own).axes, {
    x: { label: 'Left', min: 0, max: 10, step: 1 },
    y: { label: 'Y', min: 0, max: 1, step: 0.01 },
  });
});
