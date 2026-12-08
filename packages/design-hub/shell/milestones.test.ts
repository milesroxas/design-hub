import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  byOrder,
  dateOf,
  fmtShort,
  type Item,
  milestonesOf,
  recentRows,
  startsFolded,
  statusLabel,
  waits,
  withRecent,
} from './milestones.ts';

const item = (slug: string, over: Partial<Item> = {}): Item => ({
  slug,
  title: slug,
  summary: '',
  track: 'product',
  status: 'exploring',
  kind: 'exploration',
  feature: 'billing',
  created: '2026-01-01',
  presented: '',
  question: '',
  ...over,
});

test('a milestone takes its name from the feature and its summary, question and status from its Main', () => {
  const { milestones } = milestonesOf([
    item('plan', { kind: 'sprint', status: 'ready', summary: 'Plans.', question: 'What does it cost?' }),
    item('meter'),
  ]);
  assert.equal(milestones.length, 1);
  const [m] = milestones;
  assert.deepEqual(
    {
      id: m.id,
      title: m.title,
      summary: m.summary,
      question: m.question,
      status: m.status,
      main: m.main?.slug,
    },
    {
      id: 'billing',
      title: 'Billing',
      summary: 'Plans.',
      question: 'What does it cost?',
      status: 'ready',
      main: 'plan',
    },
  );
});

test('quick links are live explorations only, the ones that wait on someone first', () => {
  const { milestones } = milestonesOf([
    item('main', { kind: 'sprint' }),
    item('old', { created: '2026-01-02' }),
    item('dev', { status: 'ready' }),
    item('show', { status: 'review', kind: 'alternate' }),
    item('done', { status: 'decided' }),
    item('seen', { status: 'presented', presented: '2026-02-01' }),
    item('gone', { status: 'archived' }),
  ]);
  const [m] = milestones;
  assert.deepEqual(
    m.live.map((e) => e.slug),
    ['show', 'dev', 'old'],
  );
  assert.deepEqual(m.explorations.map((e) => e.slug).sort(), ['dev', 'done', 'old', 'show']);
  assert.deepEqual(
    m.presented.map((e) => e.slug),
    ['seen'],
  );
  assert.deepEqual(
    m.archived.map((e) => e.slug),
    ['gone'],
  );
  assert.equal(m.updated, '2026-02-01');
});

test('a second sprint is an exploration, a presented sprint frees the Main, and no Main is still exploring', () => {
  const two = milestonesOf([item('a', { kind: 'sprint' }), item('b', { kind: 'sprint' })]).milestones[0];
  assert.equal(two.main?.slug, 'a');
  assert.deepEqual(
    two.explorations.map((e) => e.slug),
    ['b'],
  );
  const freed = milestonesOf([item('a', { kind: 'sprint', status: 'presented' }), item('b')]).milestones[0];
  assert.equal(freed.main, undefined);
  assert.equal(freed.status, 'exploring');
});

test('tools never list, prototypes with no feature are loose, and an all-archived milestone leaves', () => {
  const { milestones, loose } = milestonesOf([
    item('tool', { kind: 'tool', feature: '' }),
    item('one-off', { feature: '' }),
    item('old-one-off', { feature: '', status: 'archived' }),
    item('dead', { feature: 'search', status: 'archived' }),
  ]);
  assert.deepEqual(milestones, []);
  assert.deepEqual(
    loose.map((e) => e.slug),
    ['one-off'],
  );
});

test('milestones order by last updated or by name', () => {
  const { milestones } = milestonesOf([
    item('a', { feature: 'search', created: '2026-01-01' }),
    item('b', { feature: 'billing', created: '2026-03-01' }),
  ]);
  assert.deepEqual(
    [...milestones].sort(byOrder('updated')).map((m) => m.id),
    ['billing', 'search'],
  );
  assert.deepEqual(
    [...milestones].sort(byOrder('name')).map((m) => m.id),
    ['billing', 'search'],
  );
  assert.deepEqual(
    [...milestones]
      .reverse()
      .sort(byOrder('name'))
      .map((m) => m.title),
    ['Billing', 'Search'],
  );
});

test('review reads as the studio or the client would say it; other statuses have one word', () => {
  assert.equal(statusLabel('review', true), 'Ready to present');
  assert.equal(statusLabel('review', false), 'In review');
  assert.equal(statusLabel('ready', false), 'Ready for dev');
  assert.equal(statusLabel('custom', true), 'custom');
  assert.equal(waits('review') && waits('ready'), true);
  assert.equal(waits('exploring'), false);
});

test('a presented take is dated by the day it was shown; a settled milestone starts folded', () => {
  assert.equal(dateOf(item('a', { status: 'presented', presented: '2026-05-01' })), '2026-05-01');
  assert.equal(dateOf(item('a', { status: 'presented' })), '2026-01-01');
  assert.equal(startsFolded({ status: 'decided' }), true);
  assert.equal(startsFolded({ status: 'ready' }), false);
});

test('recent keeps the newest first, each once, five at most', () => {
  assert.deepEqual(withRecent(['a', 'b'], 'b'), ['b', 'a']);
  assert.equal(withRecent(['a', 'b', 'c', 'd', 'e'], 'f').length, 5);
});

test('recent names the milestone only where two rows share a title', () => {
  const rows = recentRows(
    [
      { title: 'Flows', feature: 'onboarding' },
      { title: 'Flows', feature: 'reports' },
      { title: 'Guide', feature: 'reports' },
    ],
    (id) => id.toUpperCase(),
  );
  assert.deepEqual(
    rows.map((r) => r.hint),
    ['ONBOARDING', 'REPORTS', undefined],
  );
});

test('a date reads short, with its year only when it is another year', () => {
  const now = new Date('2026-12-02T12:00:00');
  assert.equal(fmtShort('2026-10-02', now), '2 Oct');
  assert.equal(fmtShort('2025-10-02', now), '2 Oct 2025');
  assert.equal(fmtShort(''), '');
});
