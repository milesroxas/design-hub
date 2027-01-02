import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Picked, Row, Token } from '../contract.ts';
import { keepPlan, previewsFor, saidOf, styleDraft, tokenDraft, withDraft, wordsDraft } from './drafts.ts';

const place = { file: 'prototypes/a/styles.css', line: 14, column: 1, selector: '.card' };
const field = { prop: 'padding', label: 'Padding', group: 'Layout', kind: 'space' } as const;
const row = (more: Partial<Row> = {}): Row => ({
  field,
  prop: 'padding',
  value: '16px',
  important: false,
  computed: '16px',
  from: 'own',
  rule: { ...place, match: ':is(.list) .card', conditions: [{ kind: 'media', params: 'print' }] },
  ...more,
});
const picked = (more: Partial<Picked> = {}): Picked => ({
  ref: 7,
  tag: 'li',
  label: 'li.card',
  words: 'Spring',
  src: 'prototypes/a/index.tsx:42:7',
  chain: ['prototypes/a/index.tsx:40:5'],
  selector: 'body > li',
  box: { x: 0, y: 0, width: 1, height: 1 },
  rules: [place],
  rows: [],
  home: { ...place, line: 9, selector: '.home' },
  text: { value: 'Spring', fixture: { file: 'prototypes/a/fixtures.json', path: ['real', 0, 'name'] } },
  ...more,
});
const on = (more?: Partial<Picked>) => ({ board: 'b1', picked: picked(more) });
const none = row({ from: 'none', value: null, rule: null });

test('a change to a rule of the project is one exact edit, shown on every artboard', () => {
  const draft = styleDraft(on(), row(), 'var(--space-5)');
  assert.deepEqual(keepPlan([draft]), {
    edits: [{ kind: 'css', ...place, prop: 'padding', from: '16px', to: 'var(--space-5)' }],
    said: ['Padding 16px to var(--space-5) in prototypes/a/styles.css:14 .card'],
    ask: null,
  });
  assert.deepEqual(previewsFor('b2', [draft]), [
    {
      kind: 'rule',
      match: ':is(.list) .card',
      conditions: [{ kind: 'media', params: 'print' }],
      prop: 'padding',
      value: 'var(--space-5)',
      important: false,
    },
  ]);
});

test("a style no rule sets goes in the element's own rule, or to Claude when it has none", () => {
  const added = styleDraft(on(), none, '4px');
  assert.deepEqual(keepPlan([added]).edits, [
    { kind: 'css', ...place, line: 9, selector: '.home', prop: 'padding', from: null, to: '4px' },
  ]);
  // It shows on all the rule styles, on every artboard, as it will once kept.
  const shown = { match: '.home', conditions: [], prop: 'padding', value: '4px', important: false };
  assert.deepEqual(previewsFor('b2', [added]), [{ kind: 'rule', ...shown }]);
  const alone = styleDraft(on({ home: null }), none, '4px');
  assert.deepEqual(previewsFor('b1', [alone]), [{ kind: 'element', ref: 7, prop: 'padding', value: '4px' }]);
  assert.deepEqual(previewsFor('b2', [alone]), [], 'only on its own artboard');
  const homeless = keepPlan([alone]);
  assert.deepEqual(homeless.edits, []);
  assert.match(
    homeless.ask ?? '',
    /^In `prototypes\/a\/index\.tsx:42:7`, on `li\.card`, set `padding` to `4px`\./,
  );
});

test("what the project does not own, and a style in the markup, are Claude's to change", () => {
  const kit = styleDraft(on(), row({ from: 'kit' }), '4px');
  const inline = styleDraft(on(), row({ from: 'inline', rule: null, prop: 'margin' }), '4px');
  const plan = keepPlan([kit, inline]);
  assert.deepEqual(plan.edits, []);
  assert.deepEqual(plan.said, []);
  assert.equal(plan.ask?.split('\n').length, 2);
  assert.match(plan.ask ?? '', /does not own that file/);
  assert.equal(saidOf(kit).where, null);
});

test('words in a fixture are one edit, and any others are an instruction', () => {
  const plan = keepPlan([wordsDraft(on(), 'Spring', 'Autumn')]);
  assert.deepEqual(plan.edits, [
    {
      kind: 'fixture',
      file: 'prototypes/a/fixtures.json',
      path: ['real', 0, 'name'],
      from: 'Spring',
      to: 'Autumn',
    },
  ]);
  const typed = keepPlan([
    wordsDraft(on({ text: { value: 'Spring', fixture: null }, src: null }), 'Spring', 'Autumn'),
  ]);
  assert.match(
    typed.ask ?? '',
    /^In `prototypes\/a\/index\.tsx:40:5`, on `li\.card`, change the words “Spring” to “Autumn”/,
  );
});

test('a token changes where it is defined', () => {
  const token: Token = {
    ...place,
    file: 'kit/tokens.css',
    selector: ':root',
    name: '--space-5',
    value: '20px',
    resolved: '20px',
  };
  const plan = keepPlan([tokenDraft(on(), token, '24px')]);
  assert.equal(plan.said[0], '--space-5 20px to 24px in kit/tokens.css:14 :root');
  assert.deepEqual(plan.edits[0], {
    kind: 'css',
    ...place,
    file: 'kit/tokens.css',
    selector: ':root',
    prop: '--space-5',
    from: '20px',
    to: '24px',
  });
});

test('a second change of one place replaces the first, and the old value back is no change', () => {
  const once = withDraft([], styleDraft(on(), row(), '17px'));
  // The same rule, through another element it styles.
  const twice = withDraft(once, styleDraft({ board: 'b2', picked: picked({ ref: 9 }) }, row(), '18px'));
  assert.equal(twice.length, 1);
  assert.equal(withDraft(twice, styleDraft(on(), none, '2px')).length, 2);
  assert.deepEqual(withDraft(twice, styleDraft(on(), row(), '16px')), []);
});

test('a change in a concept is its own, and never one of a file it shares', () => {
  const theirs = { file: 'concepts/a--quiet/styles.css', line: 14, column: 1, selector: '.card' };
  const ruled = (at: typeof place) => row({ rule: { ...at, match: '.card', conditions: [] } });
  const inside = styleDraft({ ...on(), concept: 'quiet' }, ruled(theirs), '4px');
  assert.equal(keepPlan([inside]).edits.length, 1);
  assert.deepEqual(previewsFor('b2', [inside]), [], 'the prototype shows none of it');
  assert.equal(previewsFor('b2', [inside], 'quiet').length, 1);

  const kit = ruled({ ...theirs, file: 'kit/tokens.css' });
  const shared = styleDraft({ ...on(), concept: 'quiet' }, kit, '4px');
  const { edits, ask } = keepPlan([shared]);
  assert.deepEqual(edits, []);
  assert.match(ask ?? '', /Only in the concept `quiet`/);
  assert.notEqual(shared.key, styleDraft(on(), kit, '4px').key);

  // What the project shares reaches every concept; what the prototype alone has does not.
  assert.equal(previewsFor('b2', [styleDraft(on(), kit, '4px')], 'quiet').length, 1);
  assert.equal(previewsFor('b2', [styleDraft(on(), ruled(place), '4px')], 'quiet').length, 0);
});
