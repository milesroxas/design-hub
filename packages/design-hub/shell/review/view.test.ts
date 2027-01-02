import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterFailure,
  askFailure,
  askKey,
  askWords,
  CHECK_SETTLE_MS,
  checkSettled,
  type Draft,
  draftOf,
  filtered,
  filterNote,
  formFailure,
  GROUP_SHOWN,
  groupPeople,
  headActionOf,
  initialView,
  lensOf,
  macRemoves,
  macsAsked,
  managesStudio,
  menuActions,
  openAfterAdd,
  revokedOf,
  roundOf,
  samePage,
  sayOnce,
  scopeOf,
  shownOf,
  signedOutState,
  stateBadge,
  stepFrom,
  stepTarget,
  threadOf,
  usedText,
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

test('the People list: Client people first, then Studio, an empty group left out, each in the order given', () => {
  const p = (id: string, kind: 'client' | 'studio') => ({ id, kind, revokedAt: null });
  assert.deepEqual(
    groupPeople([p('s1', 'studio'), p('c1', 'client'), p('s2', 'studio'), p('c2', 'client')]),
    [
      { kind: 'client', people: [p('c1', 'client'), p('c2', 'client')] },
      { kind: 'studio', people: [p('s1', 'studio'), p('s2', 'studio')] },
    ],
  );
  assert.deepEqual(groupPeople([p('s1', 'studio')]), [{ kind: 'studio', people: [p('s1', 'studio')] }]);
  assert.deepEqual(groupPeople([p('c1', 'client')]), [{ kind: 'client', people: [p('c1', 'client')] }]);
  assert.deepEqual(groupPeople([]), []);
});

test('revoked people leave their group for the Revoked fold, in the order given', () => {
  const live = (id: string, kind: 'client' | 'studio') => ({ id, kind, revokedAt: null });
  const gone = (id: string, kind: 'client' | 'studio') => ({
    id,
    kind,
    revokedAt: '2026-12-01T00:00:00.000Z',
  });
  const people = [live('s1', 'studio'), gone('s2', 'studio'), gone('c1', 'client'), live('c2', 'client')];
  assert.deepEqual(groupPeople(people), [
    { kind: 'client', people: [live('c2', 'client')] },
    { kind: 'studio', people: [live('s1', 'studio')] },
  ]);
  assert.deepEqual(revokedOf(people), [gone('s2', 'studio'), gone('c1', 'client')]);
  // Everyone revoked: no group, only the fold.
  assert.deepEqual(groupPeople([gone('s2', 'studio')]), []);
  assert.deepEqual(revokedOf([live('s1', 'studio')]), []);
});

test('a group of more than 3 shows its first 3 until it is opened; a group of 3 or fewer shows all and has nothing more', () => {
  const five = ['a', 'b', 'c', 'd', 'e'];
  assert.equal(GROUP_SHOWN, 3);
  assert.deepEqual(shownOf(five, false), { shown: ['a', 'b', 'c'], more: 2 });
  assert.deepEqual(shownOf(five, true), { shown: five, more: 2 });
  assert.deepEqual(shownOf(['a', 'b', 'c'], false), { shown: ['a', 'b', 'c'], more: 0 });
  assert.deepEqual(shownOf(['a'], true), { shown: ['a'], more: 0 });
});

test('adding a person opens their group, so the new row shows even when the group was folded; the other group stays as it was', () => {
  assert.deepEqual(openAfterAdd({ client: false, studio: false }, 'client'), { client: true, studio: false });
  assert.deepEqual(openAfterAdd({ client: false, studio: true }, 'client'), { client: true, studio: true });
  assert.deepEqual(openAfterAdd({ client: true, studio: false }, 'studio'), { client: true, studio: true });
});

test('a row’s state: nothing while access is open and live, the end date as plain text while it runs, Ended and Revoked as badges', () => {
  const now = '2030-01-01T00:00:00.000Z';
  const at = (endsAt: string | null, revoked = false) => stateBadge({ endsAt, revoked, now }, '1 Mar 2030');
  assert.equal(at(null), null);
  // A running end date is a fact about the row, not something to act on: words, no chip (Miles).
  assert.deepEqual(at('2030-03-01T00:00:00.000Z'), { text: 'Until 1 Mar 2030', tone: null, chip: false });
  assert.deepEqual(at('2029-12-01T00:00:00.000Z'), { text: 'Ended', tone: 'warning', chip: true });
  assert.deepEqual(at(now), { text: 'Ended', tone: 'warning', chip: true });
  assert.deepEqual(at(null, true), { text: 'Revoked', tone: null, chip: true });
  assert.deepEqual(at('2030-03-01T00:00:00.000Z', true), { text: 'Revoked', tone: null, chip: true });
});

test('a row’s menu: a new link first, the address, access, sign out, Revoke last; ended access leads with its fix; your own row only your address', () => {
  assert.deepEqual(menuActions({ own: false, ended: false }), [
    'link',
    'email',
    'access',
    'signOut',
    'revoke',
  ]);
  // A link would open nothing once access has ended, and there is no session to end.
  assert.deepEqual(menuActions({ own: false, ended: true }), ['access', 'email', 'revoke']);
  assert.deepEqual(menuActions({ own: true, ended: false }), ['email']);
  assert.deepEqual(menuActions({ own: true, ended: true }), ['email']);
});

test('a studio member sees none of the owner-only actions on any Studio person row, their own included', () => {
  for (const own of [true, false])
    for (const ended of [true, false])
      assert.deepEqual(menuActions({ own, ended, manages: false }), [], `own ${own}, ended ${ended}`);
  // The owner, and anyone on a site that sends no role (older, or no owner set), sees every action as before.
  assert.deepEqual(
    menuActions({ own: false, ended: false, manages: true }),
    menuActions({ own: false, ended: false }),
  );
  assert.equal(managesStudio('member'), false);
  for (const role of ['owner', null, undefined] as const)
    assert.equal(managesStudio(role), true, String(role));
});

test('the owner asks for every person’s Macs; a member, or a site with no role, asks for their own only', () => {
  assert.equal(macsAsked('owner'), true);
  for (const role of ['member', null, undefined] as const) assert.equal(macsAsked(role), false, String(role));
});

test('a row’s Remove lines: "Remove Mac" for one Mac, each Mac by name when there are several', () => {
  const mac = (id: string, name: string) => ({ id, person: 'p', name });
  assert.deepEqual(
    macRemoves([mac('a', 'Studio iMac')]).map((r) => r.label),
    ['Remove Mac'],
  );
  assert.deepEqual(
    macRemoves([mac('a', 'Studio iMac'), mac('b', 'MacBook Air')]).map((r) => [r.mac.id, r.label]),
    [
      ['a', 'Remove Studio iMac'],
      ['b', 'Remove MacBook Air'],
    ],
  );
  assert.deepEqual(macRemoves([]), []);
});

test('when a Mac was last used reads in calendar days where the page is', () => {
  const now = new Date(2026, 11, 5, 9, 30);
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();
  assert.equal(usedText(at(2026, 11, 5, 1), now), 'Used today');
  // Late last night is yesterday, though fewer than 24 hours ago.
  assert.equal(usedText(at(2026, 11, 4, 23), now), 'Used yesterday');
  assert.equal(usedText(at(2026, 11, 2), now), 'Used 3 days ago');
  assert.equal(usedText(at(2026, 8, 7), now), 'Used 89 days ago');
  // A clock a little ahead on the server never reads as the future.
  assert.equal(usedText(new Date(now.getTime() + 60_000).toISOString(), now), 'Used today');
});

test("each row question's dialog words: the title asks, the body says what happens, the confirm is the outcome, Cancel keeps things as they are", () => {
  assert.deepEqual(askWords({ kind: 'mac', name: 'Studio iMac' }), {
    title: 'Remove Studio iMac?',
    body: 'It will stop working with the studio. Project files already on it stay there.',
    confirm: 'Remove',
    dismiss: 'Cancel',
    fallback: 'The Mac was not removed. Try again in a minute.',
  });
  assert.deepEqual(askWords({ kind: 'revoke', name: 'Dana Lee' }), {
    title: 'Remove Dana Lee’s access everywhere?',
    body: 'They won’t be able to open anything you’ve shared. You can add them again later.',
    confirm: 'Remove access',
    dismiss: 'Cancel',
    fallback: 'Their access was not removed. Try again in a minute.',
  });
  assert.deepEqual(askWords({ kind: 'signOut', name: 'Dana Lee' }), {
    title: 'Sign Dana Lee out of every device?',
    body: 'You’ll get a new sign-in link to send them.',
    confirm: 'Sign out',
    dismiss: 'Cancel',
    fallback: 'They were not signed out. Try again in a minute.',
  });
  for (const kind of ['mac', 'revoke', 'signOut'] as const)
    assert.doesNotMatch(Object.values(askWords({ kind, name: 'X' })).join(' '), /—/);
});

test('Remove from studio lists what ends, GitHub only when a removal will wait, and on an org the rest of it too', () => {
  const remove = (studio: { macs: number; github: boolean; org?: string | null }) =>
    askWords({ kind: 'revoke', name: 'Max', studio });
  const head = { title: 'Remove Max from the studio?', confirm: 'Remove', dismiss: 'Cancel' };
  const fallback = 'They were not removed. Try again in a minute.';
  // Never given GitHub access: nothing about GitHub.
  assert.deepEqual(remove({ macs: 1, github: false, org: 'north-studio' }), {
    ...head,
    body: [
      'They’ll be signed out in every browser.',
      'Their Mac will stop working with the studio.',
      'Project files already on their Mac stay there.',
    ],
    fallback,
  });
  // A personal home: the studio's repos.
  assert.deepEqual(remove({ macs: 2, github: true, org: null }).body, [
    'They’ll be signed out in every browser.',
    'Their 2 Macs will stop working with the studio.',
    'The next time you open Claude, they’ll lose access to the studio’s GitHub repositories.',
    'Project files already on their Macs stay there.',
  ]);
  // An org home: out of the org, with everything else in it (answer 7).
  assert.deepEqual(remove({ macs: 0, github: true, org: 'north-studio' }).body, [
    'They’ll be signed out in every browser.',
    'The next time you open Claude, they’ll be removed from north-studio on GitHub and lose access to all its repositories.',
    'Project files already on their Macs stay there.',
  ]);
  for (const org of [null, 'north-studio'])
    assert.doesNotMatch(String(remove({ macs: 1, github: true, org }).body), /—/);
});

test("a failed answer says the site's refusal when it named who to ask, else the question's sentence, with no status in it", () => {
  const ask = 'Only Dana Lee can remove another person’s Macs. Ask Dana Lee.';
  const fallback = askWords({ kind: 'mac', name: 'X' }).fallback;
  assert.equal(askFailure({ status: 403, message: ask }, fallback), ask);
  // Access ended or revoked meanwhile: trying again will not help, so the site's reason is said.
  for (const why of [
    'Their access has ended; change their access first.',
    'That person is revoked; add them again.',
  ])
    assert.equal(askFailure({ status: 422, message: why }, fallback), why);
  for (const f of [
    { status: 503, message: 'The review store did not answer. Reload in a minute.' },
    { status: 500, message: 'Request failed (500).' },
    { message: 'Failed to fetch' },
    { status: 403 },
  ])
    assert.equal(askFailure(f, fallback), fallback, JSON.stringify(f));
});

test("a key while a row's question is open: Escape closes it and Tab stays in it wherever focus is, and nothing else reaches the page behind", () => {
  for (const inside of [true, false]) {
    assert.equal(askKey('Escape', inside), 'close');
    assert.equal(askKey('Tab', inside), 'trap');
  }
  assert.equal(askKey('/', false), 'hold');
  assert.equal(askKey('j', false), 'hold');
  assert.equal(askKey('Enter', true), 'pass');
  assert.equal(askKey(' ', true), 'pass');
});

test("a failed Revoke or Sign out is said once, in its dialog: the store's banner is cleared, except for a 401, and the failure still reaches the dialog", async () => {
  const is401 = (e: unknown) => (e as { status?: number }).status === 401;
  for (const [status, cleared] of [
    [500, 1],
    [422, 1],
    [403, 1],
    [401, 0],
  ] as const) {
    let clears = 0;
    const error = { status, message: 'x' };
    await assert.rejects(
      sayOnce(Promise.reject(error), () => clears++, is401),
      (e) => e === error,
    );
    assert.equal(clears, cleared, String(status));
  }
  let clears = 0;
  assert.equal(await sayOnce(Promise.resolve('href'), () => clears++, is401), 'href');
  assert.equal(clears, 0);
});

test("the head's Turn on email sign-in and New client are the owner's: a member sees neither, a site with no role sees both", () => {
  const at = (manages: boolean) => ({ loading: false, clients: 2, mail: 'off' as const, manages });
  assert.equal(headActionOf('people', at(true)), 'mail');
  assert.equal(headActionOf('clients', at(true)), 'newClient');
  assert.equal(headActionOf('people', at(false)), null);
  assert.equal(headActionOf('clients', at(false)), null);
  assert.equal(headActionOf('people', { ...at(true), mail: 'on' }), null);
  // Held while the list loads, so it does not move when it lands; with no client yet the empty list holds it.
  assert.equal(headActionOf('clients', { ...at(true), loading: true, clients: 0 }), 'newClient');
  assert.equal(headActionOf('clients', { ...at(true), clients: 0 }), null);
});

test('the address check ignores a press that lands within the settle time, so a double press on Create link never sends', () => {
  const opened = 10_000;
  // The second press of a double click: a few hundred milliseconds after the check opened under it.
  for (const after of [0, 120, 300, 500])
    assert.equal(checkSettled(opened, opened + after), false, String(after));
  assert.ok(CHECK_SETTLE_MS > 500, 'longer than a slow double click');
  assert.equal(checkSettled(opened, opened + CHECK_SETTLE_MS), true);
  assert.equal(checkSettled(opened, opened + 2_000), true);
});

test('a comment is on this page when path and query match and the hashes match or one is empty', () => {
  assert.equal(samePage('/list/#/items', '/list/#/items'), true);
  assert.equal(samePage('/list/#/items', '/list/'), true);
  assert.equal(samePage('/list/', '/list/#/items'), true);
  assert.equal(samePage('/list/#/items', '/list/#'), true);
  assert.equal(samePage('/list/#/items', '/list/#/items/42'), false);
  assert.equal(samePage('/list/?v=2#/items', '/list/#/items'), false);
  assert.equal(samePage('/list/#/items', '/page/#/items'), false);
  // The first variant is the page with no `v`, which is how the Mac app opens it.
  assert.equal(samePage('/list/', '/list/?v=1'), true);
  assert.equal(samePage('/list/?v=1&q=a', '/list/?q=a'), true);
  assert.equal(samePage('/list/?v=12', '/list/'), false);
});
