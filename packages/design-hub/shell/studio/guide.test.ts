import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DAY,
  hostsOf,
  PHRASES,
  PLACES,
  ROLES,
  SECTIONS,
  SHARE_RULES,
  STARTS,
  slotsOf,
  UPDATE_PROMPT,
  UPDATE_RULES,
} from './guide.ts';

test('the Guide names the studio by its own host, and a client under the same apex', () => {
  assert.deepEqual(hostsOf('studio.north.test'), { studio: 'studio.north.test', client: 'acme.north.test' });
});

test('anywhere else, such as the dev server, the Guide writes an example address', () => {
  assert.deepEqual(hostsOf('localhost:3105'), { studio: 'studio.example.com', client: 'acme.example.com' });
});

test('each section has its own id, so every jump lands on one heading', () => {
  const ids = SECTIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('only the owner adds studio people, adds a client and runs the studio; a client never builds or shares', () => {
  const row = (what: string) => ROLES.find((r) => r.what.startsWith(what));
  for (const what of ['Add and remove studio people', 'Add a client', 'Run the studio']) {
    assert.equal(row(what)?.owner, true, what);
    assert.equal(row(what)?.member, false, what);
    assert.equal(row(what)?.client, false, what);
  }
  assert.equal(row('Build prototypes')?.client, false);
  assert.equal(row('See internal comments')?.client, false);
});

/** The hub's house style: no em dash anywhere a person reads. */
test('no line of the Guide has an em dash', () => {
  const lines = [
    ...DAY.flatMap((s) => [s.title, s.body, s.say ?? '']),
    ...ROLES.map((r) => r.what),
    ...STARTS.flatMap((s) => [s.title, s.who, ...s.steps]),
    ...SHARE_RULES,
    ...PLACES.flatMap((p) => [p.title, p.where, p.holds]),
    UPDATE_PROMPT,
    ...UPDATE_RULES,
    ...PHRASES.flatMap((p) => [p.group, ...p.lines]),
  ];
  for (const line of lines) assert.doesNotMatch(line, /—/, line);
});

test('a prompt marks the parts to fill in, and copies as written', () => {
  const parts = slotsOf('Add [name] from [client] as a client.');
  assert.deepEqual(
    parts.filter((p) => p.slot).map((p) => p.text),
    ['[name]', '[client]'],
  );
  assert.equal(parts.map((p) => p.text).join(''), 'Add [name] from [client] as a client.');
  assert.deepEqual(slotsOf('Share this with the client.'), [
    { text: 'Share this with the client.', slot: false },
  ]);
});
