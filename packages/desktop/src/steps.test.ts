import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type Answer,
  askWords,
  type Doable,
  doable,
  doSteps,
  type Given,
  ready,
  remembering,
  type Step,
} from './steps.ts';

const STUDIO = 'studio.north.test';
const WORK: Doable = { do: 'work', studio: STUDIO, client: 'acme', project: 'site' };
const NEW: Doable = { do: 'new-project', studio: STUDIO, client: 'acme' };
const GIVEN: Given = {
  name: ' Spring ',
  tracks: ['product'],
  into: null,
  client: '',
  person: '',
  address: '',
};
const MADE = { state: 'created', project: { slug: 'spring', name: 'Spring' }, waiting: [] };

/** Does `ask` with these answers, one a step; an answer that is a function throws what it gives. */
async function done(ask: Doable, answers: Record<string, Answer | (() => unknown)>) {
  const ran: Step[] = [];
  const end = await doSteps(
    ask,
    GIVEN,
    async (step) => {
      ran.push(step);
      const answer = answers[step.step];
      if (typeof answer === 'function') throw answer();
      return answer;
    },
    () => {},
  );
  return { end, ran };
}

test('the app does work, new project and create it; the rest go to Claude', () => {
  assert.ok(doable(WORK) && doable(NEW));
  assert.ok(doable({ do: 'create-project', studio: STUDIO, client: 'acme', request: 'a' }));
  assert.ok(
    doable({ do: 'new-client', studio: STUDIO }) &&
      !doable({ do: 'github', studio: STUDIO }) &&
      !doable({ do: 'first', kind: 'tool' }),
  );
});

test('work opens the folder; one left as it was, or not linked, says so and can still be opened', async () => {
  assert.deepEqual((await done(WORK, { work: { state: 'found', folder: '/a' } })).end, {
    end: 'open',
    folder: '/a',
  });
  const old = await done(WORK, {
    work: { state: 'not_updated', folder: '/a', why: 'On branch idea.', next: 'Offer.' },
  });
  assert.deepEqual(old.end, {
    end: 'stopped',
    says: 'It is on this Mac, but not the latest. On branch idea.',
    fix: 'Offer.',
    folder: '/a',
    records: [],
  });
  const bare = await done(WORK, { work: { state: 'cloned', linked: false, folder: '/a', next: 'Link it.' } });
  assert.equal(bare.end.end === 'stopped' && bare.end.fix, 'Link it.');
});

test('a new project is made, then its folder, then access only when some waits', async () => {
  const plain = await done(NEW, { new: MADE, setup: { folder: '/a/spring' } });
  assert.deepEqual(plain.end, { end: 'open', folder: '/a/spring' });
  assert.deepEqual(plain.ran, [
    { step: 'new', client: 'acme', name: 'Spring', request: null },
    { step: 'setup', client: 'acme', project: 'spring', tracks: ['product'], into: null },
  ]);
  const waits = { new: { ...MADE, waiting: ['jo gets write'] }, setup: { folder: '/a/spring' } };
  assert.equal((await done(NEW, { ...waits, access: { failed: [] } })).end.end, 'open');
  const refused = await done(NEW, {
    ...waits,
    access: { failed: [{ change: 'jo gets write', fix: 'Ask.' }] },
  });
  assert.ok(refused.end.end === 'stopped' && refused.end.folder === '/a/spring');
});

test('asked of the owner: nothing more runs', async () => {
  const { end, ran } = await done(NEW, { new: { ...MADE, state: 'requested' } });
  assert.equal(end.end, 'told');
  assert.equal(ran.length, 1);
});

test('a stop goes to Claude whole: the ask, what was said, why it stopped and the fix', async () => {
  const { end } = await done(NEW, { new: () => ({ error: 'No home.', fix: 'Set it.' }) });
  const words = askWords(NEW, GIVEN, end);
  for (const part of [
    'project new --studio',
    'The project’s name: Spring',
    'What it is: product',
    'No home.',
    'Set it.',
  ])
    assert.ok(words.includes(part), part);
  assert.ok(!askWords(WORK, { ...GIVEN, name: '', tracks: [] }, null).includes('stopped:'));
});

const CLIENT: Doable = { do: 'new-client', studio: STUDIO };
const ACME: Given = { ...GIVEN, client: 'Acme & Co', person: 'Jo', address: 'Atlas' };

test('a new client: signed in, added with its link on the clipboard, then its project', async () => {
  const ran: Step[] = [];
  const answers: Record<string, Answer> = {
    client: { copied: true },
    new: MADE,
    setup: { folder: '/a/spring' },
  };
  const run = async (step: Step) => {
    ran.push(step);
    return step.step === 'sign-in' ? { signedIn: step.wait } : answers[step.step];
  };
  const end = await doSteps(CLIENT, ACME, run, () => {});
  assert.ok(end.end === 'told' && end.folder === '/a/spring');
  assert.match(end.says, /Jo’s sign-in link is on your clipboard/);
  assert.deepEqual(ran.slice(0, 4), [
    { step: 'sign-in', wait: false },
    { step: 'sign-in', wait: true },
    { step: 'client', client: 'acme-co', name: 'Acme & Co', person: 'Jo', host: 'atlas' },
    { step: 'new', client: 'acme-co', name: 'Spring', request: null },
  ]);
  assert.ok(ready(CLIENT, ACME) && !ready(CLIENT, GIVEN) && !ready(CLIENT, { ...ACME, client: 'Studio' }));
});

test('another try goes on from the client a try before it added, and says it is added', async () => {
  const counts = { client: 0, setup: 0 };
  const run = remembering(async (step) => {
    if (step.step === 'sign-in') return { signedIn: true };
    if (step.step === 'new') return MADE;
    if (step.step === 'client') {
      counts.client += 1;
      return { copied: true };
    }
    counts.setup += 1;
    if (counts.setup === 1) throw { error: 'No pnpm.', fix: null };
    return { folder: '/a/spring' };
  });
  const first = await doSteps(CLIENT, ACME, run, () => {});
  assert.ok(first.end === 'stopped');
  assert.match(first.says, /^Acme & Co is added\. .*Then the project stopped: No pnpm\.$/);
  assert.equal((await doSteps(CLIENT, ACME, run, () => {})).end, 'told');
  assert.deepEqual(counts, { client: 1, setup: 2 });
});
