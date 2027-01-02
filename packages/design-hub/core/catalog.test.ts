import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  byIndexOrder,
  isLive,
  isOpen,
  placeLabel,
  readMeta,
  restated,
  retitled,
  titleProblem,
} from './catalog.ts';
import { frontmatter } from './frontmatter.ts';

const readme = (fm: string, body = '') => `---\n${fm}\n---\n\n# X\n${body}`;

test('frontmatter reads flat pairs, strips quotes, and keeps colons in values', () => {
  const { data, body } = frontmatter(readme('title: "A: B"\nsummary: \'One line\'\nempty:'));
  assert.deepEqual(data, { title: 'A: B', summary: 'One line', empty: '' });
  assert.equal(body.trim(), '# X');
  assert.deepEqual(frontmatter('# no frontmatter').data, {});
});

test('readMeta fills defaults and keeps only the known kinds', () => {
  const m = readMeta('my-slug', readme('kind: sprint'));
  assert.deepEqual(
    { title: m.title, context: m.context, status: m.status, kind: m.kind, states: m.states },
    { title: 'my-slug', context: 'space', status: 'exploring', kind: 'sprint', states: null },
  );
  assert.equal(readMeta('x', readme('kind: final')).kind, 'exploration');
  assert.equal(
    readMeta(
      'x',
      readme('kind: alternate', '\n## States\n\n| State | How |\n| --- | --- |\n| Open | click |\n'),
    ).states?.length,
    1,
  );
});

test('readMeta reads the question: the first paragraph under its heading, on one line', () => {
  const q = (body: string) => readMeta('x', readme('kind: sprint', body)).question;
  assert.equal(q('\n## Question\n\nDoes the row hold\nup?\n\nMore.\n\n## Flows\n'), 'Does the row hold up?');
  assert.equal(q('\n## Problem\n\nA list.\n'), '');
  assert.equal(q('\n## Question\n\n## Flows\n\nNone.\n'), '');
});

test('open questions sort above answered ones, newest first, then by title', () => {
  const m = (slug: string, status: string, created: string) =>
    readMeta(slug, readme(`title: ${slug}\nstatus: ${status}\ncreated: ${created}`));
  const sorted = [
    m('b', 'decided', '2026-01-02'),
    m('c', 'exploring', '2026-01-01'),
    m('a', 'exploring', '2026-01-03'),
  ].sort(byIndexOrder);
  assert.deepEqual(
    sorted.map((x) => x.slug),
    ['a', 'c', 'b'],
  );
  assert.equal(isLive({ status: 'archived' }), false);
});

test('a tool is a kind of its own, and a tool being built sorts with open questions', () => {
  assert.equal(readMeta('x', readme('kind: tool')).kind, 'tool');
  const m = (slug: string, status: string) =>
    readMeta(slug, readme(`title: ${slug}\nstatus: ${status}\ncreated: 2026-01-01`));
  assert.deepEqual(
    [m('b', 'decided'), m('a', 'in-progress')].sort(byIndexOrder).map((x) => x.slug),
    ['a', 'b'],
  );
});

test('a presented take keeps the day the client saw it, and is no longer open work', () => {
  const m = readMeta('x', readme('status: presented\npresented: 2026-11-24'));
  assert.equal(m.presented, '2026-11-24');
  assert.equal(readMeta('x', readme('status: exploring')).presented, '');
  assert.equal(isLive(m), true);
  assert.equal(isOpen(m), false);
  assert.equal(isOpen({ status: 'archived' }), false);
  assert.equal(isOpen({ status: 'decided' }), true);
});

test('the track is read when known, and names the shell a prototype stands in', () => {
  assert.equal(readMeta('x', readme('track: website')).track, 'website');
  assert.equal(readMeta('x', readme('track: app')).track, '');
  assert.equal(placeLabel({ context: 'app', track: 'website' }), 'Site shell');
  assert.equal(placeLabel({ context: 'app', track: '' }), 'App shell');
  assert.equal(placeLabel({ context: 'space', track: 'website' }), 'Space');
  assert.equal(placeLabel({ context: 'board', track: 'brand' }), 'Artboards');
  assert.equal(placeLabel({ context: 'deck', track: 'product' }), 'Deck');
  assert.equal(placeLabel({ context: 'composer', track: 'website' }), 'Composer');
});

test('retitled changes the title line and the heading that repeats it, and nothing else', () => {
  const before =
    '---\ntitle: Old one\nsummary: A: b\nkind: sprint\n---\n\n# Old one\n\n## Question\n\nWhy?\n';
  const after = retitled(before, 'New: one') ?? '';
  assert.equal(after, before.replace('title: Old one', 'title: New: one').replace('# Old one', '# New: one'));
  assert.equal(readMeta('x', after).title, 'New: one');
  // A heading the author changed stays; a README without a title line gets one; quotes at the edges survive the reader.
  assert.match(retitled(before.replace('# Old one', '# Mine'), 'New') ?? '', /\n# Mine\n/);
  assert.equal(readMeta('x', retitled('---\nkind: sprint\n---\n# X\n', 'Added') ?? '').title, 'Added');
  for (const edge of ['"Quoted" title', "It's 'this'", '"a\''])
    assert.equal(readMeta('x', retitled(before, edge) ?? '').title, edge);
  assert.equal(
    readMeta('x', retitled('---\n title: A\nkind: sprint\ntitle: B\n---\n# B\n', 'One') ?? '').title,
    'One',
  );
  assert.equal(retitled('# No frontmatter', 'New'), null);
});

test('titleProblem refuses an empty title, a long one and control characters', () => {
  assert.equal(titleProblem('Checkout flow'), null);
  for (const bad of ['', 'x'.repeat(81), 'a\nb', 'a\u202eb']) assert.ok(titleProblem(bad), bad);
});

test('restated changes the status line alone, and keeps the day the client saw it only while presented', () => {
  const was = '---\ntitle: A\nstatus: exploring\nkind: sprint\n---\n\n# A\n\nstatus: of the body\n';
  const shown = restated(was, 'presented', '2027-01-02') ?? '';
  assert.equal(
    shown,
    was
      .replace('status: exploring', 'status: presented')
      .replace('kind: sprint', 'kind: sprint\npresented: 2027-01-02'),
  );
  assert.equal(restated(shown, 'presented', '2027-03-01'), shown);
  assert.equal(restated(shown, 'exploring', '2027-03-01'), was);
  assert.match(restated('---\ntitle: A\n---\n', 'ready', '') ?? '', /\nstatus: ready\n/);
  assert.equal(restated('# A\n', 'ready', ''), null);
});
