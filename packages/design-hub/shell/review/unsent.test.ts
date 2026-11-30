import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { keepUnsent, keptOn, takeUnsent } from './unsent.ts';
import { draftOf, initialView, replyOf, view } from './view.ts';

// A tab's sessionStorage, as the browser gives it.
const store = new Map<string, string>();
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  },
});
beforeEach(() => store.clear());

const PAGE = '/rebrand/open-plan/';
const kept = { person: 'ed', path: PAGE, thread: null, body: 'Internal: the grid is off' };

test('a kept comment comes back only to the person who wrote it, on the page it was written on', () => {
  keepUnsent(kept);
  assert.deepEqual(takeUnsent('ed', PAGE), kept);
  // Once: it is taken out as it comes back.
  assert.equal(takeUnsent('ed', PAGE), null);
});

test('another person signing in in the tab, or another page, gets nothing, and the comment is dropped', () => {
  keepUnsent(kept);
  assert.equal(takeUnsent('rae', PAGE), null);
  assert.equal(takeUnsent('ed', PAGE), null, 'dropped for its writer too');
  // A same-named prototype of another project is another page.
  keepUnsent(kept);
  assert.equal(takeUnsent('ed', '/launch/open-plan/'), null);
  assert.equal(takeUnsent('ed', PAGE), null);
});

test('the signed-out card reads whether a comment or a reply is kept for this page, without taking it', () => {
  assert.equal(keptOn(PAGE), null);
  keepUnsent(kept);
  assert.deepEqual(keptOn(PAGE), { reply: false });
  assert.equal(keptOn('/launch/open-plan/'), null);
  keepUnsent({ ...kept, thread: 't1' });
  assert.deepEqual(keptOn(PAGE), { reply: true });
  assert.equal(takeUnsent('ed', PAGE)?.thread, 't1');
});

test('a value this page did not write, or no storage at all, keeps nothing and throws nothing', () => {
  store.set('proto:unsent', '{"prototype":"open-plan","thread":null,"body":"x"}');
  assert.equal(keptOn(PAGE), null);
  assert.equal(takeUnsent('ed', PAGE), null);
  store.set('proto:unsent', 'not json');
  assert.equal(takeUnsent('ed', PAGE), null);
});

test('words given back fill one box once: the card that opens with them, and no card after it', () => {
  const draft = view(initialView(false), { type: 'draft', draft: { target: null, offset: null, body: 'x' } });
  assert.equal(draftOf(draft.card)?.body, 'x');
  const next = view(view(draft, { type: 'close' }), { type: 'draft', draft: { target: null, offset: null } });
  assert.equal(draftOf(next.card)?.body, undefined);
  const reply = view(initialView(false), { type: 'open', id: 't1', body: 'y' });
  assert.equal(replyOf(reply.card), 'y');
  assert.equal(replyOf(view(view(reply, { type: 'escape' }), { type: 'open', id: 't1' }).card), undefined);
});
