import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment } from '../core/review/model.ts';
import { list, renderComments } from './comments.ts';

const author = { id: 'a', name: 'Rae', team: 'Acme' };
const base = { author, createdAt: '', editedAt: null, status: 'open', resolvedBy: null } as const;
const anchor = {
  prototype: 'sample-list',
  feature: 'sample',
  url: '/sample-list/',
  dials: {},
  target: 'main',
  offset: null,
  viewport: { width: 1, height: 1 },
};
const root = (id: string, body: string, triage: Comment['triage']): Comment => ({
  ...base,
  id,
  thread: id,
  body,
  anchor,
  triage,
  audience: 'client',
  number: Number(id),
});

test('groups by README state in table order, then by kind, with replies under their thread', () => {
  const md = renderComments(
    'sample',
    [
      root('1', 'Typo\nin title', { kind: 'copy', state: 'Empty', by: 'jev', confidence: 0.9 }),
      root('2', 'Row jumps', { kind: 'bug', state: 'Real list', by: 'person', confidence: null }),
      root('3', 'Feels heavy', null),
      {
        ...base,
        id: '4',
        thread: '2',
        body: 'Fixed',
        anchor: null,
        triage: null,
        author: { ...author, name: 'Ed' },
        audience: 'client',
        number: 2,
      },
    ],
    ['Real list', 'Empty'],
  );
  const headings = md.split('\n').filter((l) => l.startsWith('#'));
  assert.deepEqual(headings, [
    '# Comments: Sample',
    '## Real list',
    '### Bugs',
    '## Empty',
    '### Copy',
    '## No state',
    '### Unsorted',
  ]);
  assert.match(
    md,
    /- #1 \(client-facing\) Rae \(Acme\): Typo in title\. On `\/sample-list\/`, element `main`\. id `1`/,
  );
  assert.match(md, /\n {2}- Ed \(Acme\): Fixed\.\n/);
});

test('a thread line carries the state the prototype kept for itself', () => {
  const kept = { ...root('5', 'Wrong step', null), anchor: { ...anchor, state: { step: 2 } } };
  assert.match(renderComments('sample', [kept], []), /element `main`, state `\{"step":2\}`\. id `5`/);
});

test('each thread line carries its label and audience: I7 internal, 8 client-facing, none before numbers', () => {
  const md = renderComments(
    'sample',
    [
      { ...root('7', 'Token is off', null), audience: 'internal' },
      root('8', 'Header heavy', null),
      { ...root('9', 'Old one', null), number: 0, audience: 'internal' },
    ],
    [],
  );
  assert.match(md, /\n- #I7 \(internal\) Rae \(Acme\): Token is off\./);
  assert.match(md, /\n- #8 \(client-facing\) Rae \(Acme\): Header heavy\./);
  assert.match(md, /\n- \(internal\) Rae \(Acme\): Old one\./);
});

test('summary counts open and resolved, internal and client-facing threads per prototype', async () => {
  const { summary } = await import('./comments.ts');
  const roots = [
    root('1', 'a', null),
    { ...root('2', 'b', null), status: 'resolved' as const, audience: 'internal' as const },
    { ...root('3', 'c', null), anchor: { ...anchor, prototype: 'other' } },
  ];
  assert.deepEqual(summary({ store: 'local', roots }), {
    store: 'local',
    prototypes: {
      'sample-list': { open: 1, resolved: 1, internal: 1, client: 1 },
      other: { open: 1, resolved: 0, internal: 0, client: 1 },
    },
  });
});

test('a list holds one prototype’s threads, each with where it is and its replies', () => {
  const reply: Comment = { ...root('9', 'Done', null), thread: '1', anchor: null };
  const other = { ...root('5', 'Elsewhere', null), anchor: { ...anchor, prototype: 'other' } };
  const all = [root('1', 'Too small', null), reply, other];
  const { threads } = list({ store: 'local', all, roots: [all[0], other] }, 'sample-list');
  assert.equal(threads.length, 1);
  assert.deepEqual([threads[0].url, threads[0].target], ['/sample-list/', 'main']);
  assert.deepEqual(
    threads[0].replies.map((r) => r.body),
    ['Done'],
  );
  assert.throws(() => list({ store: 'local', all, roots: all }, undefined), /Name the prototype/);
});
