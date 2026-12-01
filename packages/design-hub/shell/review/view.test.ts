import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterFailure,
  type Draft,
  draftOf,
  filtered,
  filterNote,
  formFailure,
  initialView,
  lensOf,
  metaLine,
  roundOf,
  rowActions,
  scopeOf,
  signedOutState,
  stepFrom,
  stepTarget,
  threadOf,
  type View,
  type ViewAction,
  view,
} from './view.ts';

const run = (start: View, ...actions: ViewAction[]) => actions.reduce(view, start);
const wholePage: Draft = { target: null, offset: null };

test('the layer starts with comment mode off, hidden or not as it was left', () => {
  assert.deepEqual(initialView(false), {
    hidden: false,
    commenting: false,
    card: null,
    resolved: false,
    filter: 'all',
    clientView: false,
  });
  assert.equal(initialView(true).hidden, true);
  assert.equal(initialView(false, true).clientView, true);
});

test('start turns comment mode on with no card; stop turns it off and drops the card', () => {
  const on = view(initialView(false), { type: 'start' });
  assert.deepEqual([on.commenting, on.card], [true, null]);
  const off = run(on, { type: 'open', id: 'c1' }, { type: 'stop' });
  assert.deepEqual([off.commenting, off.card], [false, null]);
});

test('opening a thread turns comment mode on and shows the layer even when it was hidden', () => {
  const opened = view(initialView(true), { type: 'open', id: 'c7' });
  assert.deepEqual(
    [opened.hidden, opened.commenting, opened.card],
    [false, true, { type: 'thread', id: 'c7' }],
  );
});

test('one card at a time: a draft replaces a thread, a thread replaces a draft', () => {
  const draft = run(
    initialView(false),
    { type: 'start' },
    { type: 'open', id: 'c1' },
    { type: 'draft', draft: wholePage },
  );
  assert.deepEqual(draft.card, { type: 'draft', draft: wholePage });
  const thread = view(draft, { type: 'open', id: 'c2' });
  assert.deepEqual(thread.card, { type: 'thread', id: 'c2' });
});

test('people toggles its card and turns comment mode on', () => {
  const shown = view(initialView(false), { type: 'people' });
  assert.deepEqual([shown.commenting, shown.card], [true, { type: 'people' }]);
  assert.equal(view(shown, { type: 'people' }).card, null);
});

test('escape steps back one level: the card, then comment mode', () => {
  const start = run(initialView(false), { type: 'start' }, { type: 'open', id: 'c1' });
  const once = view(start, { type: 'escape' });
  assert.deepEqual([once.commenting, once.card], [true, null]);
  const twice = view(once, { type: 'escape' });
  assert.equal(twice.commenting, false);
});

test('close drops the card and keeps comment mode', () => {
  const state = run(
    initialView(false),
    { type: 'start' },
    { type: 'draft', draft: wholePage },
    { type: 'close' },
  );
  assert.deepEqual([state.commenting, state.card], [true, null]);
});

test('hide turns everything off; show brings back the button only', () => {
  const hidden = run(initialView(false), { type: 'open', id: 'c1' }, { type: 'hide' });
  assert.deepEqual([hidden.hidden, hidden.commenting, hidden.card], [true, false, null]);
  const shown = view(hidden, { type: 'show' });
  assert.deepEqual([shown.hidden, shown.commenting], [false, false]);
});

test('resolved toggles and survives the mode turning off and on', () => {
  const state = run(
    initialView(false),
    { type: 'resolved' },
    { type: 'start' },
    { type: 'stop' },
    { type: 'start' },
  );
  assert.equal(state.resolved, true);
  assert.equal(view(state, { type: 'resolved' }).resolved, false);
});

test('every action returns a new value and leaves the old one alone', () => {
  const start = initialView(false);
  const frozen = Object.freeze({ ...start });
  const next = view(frozen, { type: 'hide' });
  assert.notEqual(next, frozen);
  assert.deepEqual(frozen, start);
});

const t = (id: string, status: 'open' | 'resolved') => ({ id, status });
const roots = [t('a', 'open'), t('b', 'resolved'), t('c', 'open')];

test('the round is the open threads, plus resolved when shown, plus the open card always', () => {
  assert.deepEqual(
    roundOf(roots, false, null).map((c) => c.id),
    ['a', 'c'],
  );
  assert.deepEqual(
    roundOf(roots, true, null).map((c) => c.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    roundOf(roots, false, 'b').map((c) => c.id),
    ['a', 'b', 'c'],
  );
});

test('stepping wraps at both ends', () => {
  const round = roundOf(roots, false, null);
  assert.equal(stepFrom(round, 'c', 1)?.id, 'a');
  assert.equal(stepFrom(round, 'a', -1)?.id, 'c');
  assert.equal(stepFrom(round, 'a', 1)?.id, 'c');
  assert.equal(stepFrom([], 'a', 1), undefined);
});

test('the card names a thread only when it shows one', () => {
  assert.equal(threadOf({ type: 'thread', id: 'x' }), 'x');
  assert.equal(threadOf({ type: 'people' }), null);
  assert.equal(threadOf(null), null);
});

test('the card holds a draft only when it is one', () => {
  assert.deepEqual(draftOf({ type: 'draft', draft: wholePage }), wholePage);
  assert.equal(draftOf({ type: 'thread', id: 'x' }), null);
  assert.equal(draftOf(null), null);
});

test('the bar steps on from the open thread, or in from an end with none open', () => {
  const round = roundOf(roots, false, null);
  assert.equal(stepTarget(round, null, 1)?.id, 'a');
  assert.equal(stepTarget(round, null, -1)?.id, 'c');
  assert.equal(stepTarget(round, 'a', 1)?.id, 'c');
  assert.equal(stepTarget(round, 'gone', 1)?.id, 'a');
  assert.equal(stepTarget([], null, 1), undefined);
});

test('the toggle reads Page only while a page comment is being written', () => {
  assert.equal(scopeOf(null), 'pin');
  assert.equal(scopeOf({ type: 'draft', draft: wholePage }), 'page');
  assert.equal(scopeOf({ type: 'draft', draft: { target: {} as Element, offset: { x: 0, y: 0 } } }), 'pin');
  assert.equal(scopeOf({ type: 'thread', id: 'x' }), 'pin');
});

test('the filter narrows by audience and survives the mode turning off and on', () => {
  const state = run(
    initialView(false),
    { type: 'filter', filter: 'internal' },
    { type: 'start' },
    { type: 'open', id: 'c1' },
    { type: 'stop' },
  );
  assert.equal(state.filter, 'internal');
  assert.equal(view(state, { type: 'filter', filter: 'all' }).filter, 'all');
});

test('Client view turns on and off, closes the card and sets the filter back to all', () => {
  const on = run(
    initialView(false),
    { type: 'start' },
    { type: 'filter', filter: 'client' },
    { type: 'open', id: 'c1' },
    { type: 'clientView', on: true },
  );
  assert.deepEqual([on.clientView, on.card, on.filter, on.commenting], [true, null, 'all', true]);
  const off = view(on, { type: 'clientView', on: false });
  assert.deepEqual([off.clientView, off.card], [false, null]);
  // Hiding comments leaves Client view as it was.
  assert.equal(run(on, { type: 'hide' }, { type: 'show' }).clientView, true);
});

test('the lens: Studio sees as Studio until Client view; a Client never does, whatever was stored', () => {
  assert.deepEqual(lensOf(true, { clientView: false }), { asStudio: true, clientView: false });
  assert.deepEqual(lensOf(true, { clientView: true }), { asStudio: false, clientView: true });
  assert.deepEqual(lensOf(false, { clientView: true }), { asStudio: false, clientView: false });
  assert.deepEqual(lensOf(false, { clientView: false }), { asStudio: false, clientView: false });
});

test('filtered lets through all, one audience, or everything the server sent in Client view', () => {
  const threads = [
    { id: 'i', audience: 'internal' },
    { id: 'k', audience: 'client' },
  ];
  const ids = (cs: { id: string }[]) => cs.map((c) => c.id);
  assert.deepEqual(ids(filtered(threads, { filter: 'all', clientView: false })), ['i', 'k']);
  assert.deepEqual(ids(filtered(threads, { filter: 'internal', clientView: false })), ['i']);
  assert.deepEqual(ids(filtered(threads, { filter: 'client', clientView: false })), ['k']);
  assert.deepEqual(ids(filtered(threads, { filter: 'internal', clientView: true })), ['i', 'k']);
});

test('the bar names a narrowing filter, and says nothing with All or in Client view', () => {
  assert.equal(filterNote({ filter: 'all', clientView: false }), null);
  assert.equal(filterNote({ filter: 'internal', clientView: false }), 'Internal only');
  assert.equal(filterNote({ filter: 'client', clientView: false }), 'Client-facing only');
  assert.equal(filterNote({ filter: 'internal', clientView: true }), null);
  // Turning Client view on sets the filter back to All, so leaving it shows no stale note.
  const left = run(
    initialView(false),
    { type: 'filter', filter: 'client' },
    { type: 'clientView', on: true },
    { type: 'clientView', on: false },
  );
  assert.equal(filterNote(left), null);
});

test('an action that meets the end of the session signs the panel out, as a load does; any other failure is shown', () => {
  // The gate's plain-text 401, which call() reads as an answer that is not JSON, and the API's own.
  for (const message of ['The review API did not answer with JSON (401).', 'Sign in first.'])
    assert.deepEqual(afterFailure({ status: 401, message, problems: [] }), signedOutState());
  assert.equal(signedOutState().status, 'guest');
  assert.deepEqual(
    afterFailure({
      status: 422,
      message: 'Some fields are not valid.',
      problems: ['body: empty', 'too long'],
    }),
    {
      error: 'body: empty. too long',
    },
  );
  // A refusal with words of its own says them, not the field it names.
  assert.deepEqual(
    afterFailure({
      status: 422,
      message: 'Someone here already signs in with that address.',
      problems: ['email: another person’s here'],
    }),
    { error: 'Someone here already signs in with that address.' },
  );
  assert.deepEqual(afterFailure({ status: 403, message: 'Not yours.', problems: [] }), {
    error: 'Not yours.',
  });
  assert.deepEqual(afterFailure({ message: 'Failed to fetch' }), { error: 'Failed to fetch' });
});

test('a form’s failure is shown beside it: the words the panel would show, and the field the server named first', () => {
  assert.deepEqual(
    formFailure({
      status: 422,
      message: 'Someone here already signs in with that address.',
      problems: ['email: another person’s here'],
    }),
    { text: 'Someone here already signs in with that address.', field: 'email' },
  );
  assert.deepEqual(
    formFailure({
      status: 422,
      message: 'Some fields are not valid.',
      problems: ['name: required', 'email: x'],
    }),
    { text: 'name: required. email: x', field: 'name' },
  );
  // No field named, or no answer at all: the words alone.
  assert.deepEqual(formFailure({ status: 503, message: 'The review store did not answer.' }), {
    text: 'The review store did not answer.',
    field: null,
  });
  assert.deepEqual(formFailure({ message: 'Failed to fetch' }), { text: 'Failed to fetch', field: null });
  // A 401 is the session that ended: the panel signs out, and no form shows it.
  assert.equal(formFailure({ status: 401, message: 'Sign in first.', problems: [] }), null);
});

test('a person’s line says team and kind once when they are the same word, then where their access stands', () => {
  assert.equal(metaLine('Acme', 'Client', 'until 1 Mar 2027'), 'Acme · Client · until 1 Mar 2027');
  assert.equal(metaLine('Client', 'Client', 'until 1 Mar 2027'), 'Client · until 1 Mar 2027');
  assert.equal(metaLine('studio', 'Studio', 'open-ended'), 'Studio · open-ended');
  assert.equal(metaLine('Studio Co', 'Studio', 'revoked'), 'Studio Co · Studio · revoked');
});

test('a row shows its common actions and keeps the rest behind More, Revoke last; your own row only your address', () => {
  const at = (own: boolean, ended: boolean, email: boolean) => rowActions({ own, ended, email });
  // Someone with no address: a new link, and the nudge to add one; the rest wait in More.
  assert.deepEqual(at(false, false, false), {
    shown: ['link', 'email'],
    more: ['access', 'signOut', 'revoke'],
  });
  // With an address, changing it is rare: it joins More.
  assert.deepEqual(at(false, false, true), {
    shown: ['link'],
    more: ['email', 'access', 'signOut', 'revoke'],
  });
  // Access ended: a link would open nothing, so the fix is the visible action.
  assert.deepEqual(at(false, true, true), { shown: ['access'], more: ['email', 'revoke'] });
  assert.deepEqual(at(false, true, false), { shown: ['access', 'email'], more: ['revoke'] });
  // Your own row: only your address, never a menu.
  assert.deepEqual(at(true, false, false), { shown: ['email'], more: [] });
  assert.deepEqual(at(true, true, true), { shown: ['email'], more: [] });
});
