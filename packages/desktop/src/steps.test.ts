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
  sender: '',
  from: '',
  keyFile: null,
  test: '',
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

test('the app does every studio request but the name and logo; design work goes to Claude', () => {
  assert.ok(doable(WORK) && doable(NEW));
  assert.ok(doable({ do: 'create-project', studio: STUDIO, client: 'acme', request: 'a' }));
  assert.ok(
    doable({ do: 'new-client', studio: STUDIO }) &&
      !doable({ do: 'brand', studio: STUDIO }) &&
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
    says: 'The project is on this Mac, but it couldn’t be updated. On branch idea.',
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
  assert.match(end.says, /Jo’s sign-in link is copied/);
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
  assert.match(
    first.says,
    /^Acme & Co is added\. .*But their first project couldn’t be finished: No pnpm\.$/,
  );
  assert.equal((await doSteps(CLIENT, ACME, run, () => {})).end, 'told');
  assert.deepEqual(counts, { client: 1, setup: 2 });
});

const IN = { 'sign-in': { signedIn: true } };
const says = ({ end }: { end: { end: string; says?: string } }) => `${end.end}: ${end.says}`;

test('a waiting client is finished by its first person, and another try does not add it twice', async () => {
  const ask: Doable = { do: 'finish-client', studio: STUDIO, client: 'acme' };
  const { end, ran } = await done(ask, { ...IN, finish: { client: { name: 'Acme' }, copied: false } });
  assert.match(says({ end }), /^told: Acme is added\. To get .* a sign-in link, open People/);
  assert.equal(ran[1].step, 'finish');
  assert.ok(!ready(ask, GIVEN) && ready(ask, { ...GIVEN, person: 'Jo' }));
});

test('GitHub changes are named; an invite is not access yet, and a refusal says what was done', async () => {
  const ask: Doable = { do: 'github', studio: STUDIO };
  const made = [
    { change: 'jo gets a', state: 'added' },
    { change: 'sam gets b', state: 'invited' },
  ];
  assert.equal(
    says(await done(ask, { access: { done: made, failed: [] } })),
    'told: Done. jo gets a. sam gets b, once they accept GitHub’s invite.',
  );
  assert.match(says(await done(ask, { access: { done: [], failed: [] } })), /No GitHub access changes/);
  const refused = await done(ask, {
    access: { done: [made[0]], failed: [{ change: 'al gets c', fix: 'Ask.' }] },
  });
  assert.equal(
    says(refused),
    'stopped: GitHub didn’t allow this change: al gets c. These changes are done: jo gets a.',
  );
});

test('an updated studio says its version, and what it still waits on with the record to add', async () => {
  const ask: Doable = { do: 'update', studio: STUDIO };
  assert.match(
    says(await done(ask, { ...IN, update: { package: '1.2.3' } })),
    /^told: .* Design Hub 1\.2\.3/,
  );
  const { end } = await done(ask, {
    ...IN,
    update: {
      package: '1.2.3',
      studioHost: { state: 'waiting', error: 'No DNS.', fix: 'Add it.', record: 'CNAME a b' },
    },
  });
  assert.ok(end.end === 'stopped' && end.says.includes('One thing is left: No DNS.'));
  assert.deepEqual(end.end === 'stopped' && end.records, ['CNAME a b']);
});

test('Internal needs nothing said; email needs a sender and a test address, and names the key only by its file', async () => {
  assert.match(
    says(await done({ do: 'finish-internal', studio: STUDIO }, { ...IN, internal: {} })),
    /^told: The space for internal projects is ready/,
  );
  const ask: Doable = { do: 'email', studio: STUDIO };
  const given = { ...GIVEN, sender: 'North', test: 'jo@north.test', keyFile: '/a/key.txt' };
  assert.ok(ready(ask, given) && !ready(ask, { ...given, test: 'jo' }) && !ready(ask, GIVEN));
  const ran: Step[] = [];
  const run = async (step: Step) => {
    ran.push(step);
    return { signedIn: true };
  };
  const end = await doSteps(ask, given, run, () => {});
  assert.match(says({ end }), /delete the key file/);
  assert.deepEqual(ran[1], {
    step: 'email',
    from: 'North <signin@mail.north.test>',
    test: 'jo@north.test',
    key: '/a/key.txt',
  });
  assert.match(askWords(ask, given, null), /must not read: \/a\/key\.txt/);
});
