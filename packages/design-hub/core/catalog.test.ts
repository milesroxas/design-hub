import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byIndexOrder, isLive, isOpen, placeLabel, readMeta } from './catalog.ts';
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
});
