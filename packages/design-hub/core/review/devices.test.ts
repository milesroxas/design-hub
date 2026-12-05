import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { EVERYONE } from './devices.ts';
import { KEY_HOLDER, MAC, macCodeOf, type Person, STUDIO_SITE } from './model.ts';
import { createReview, type Review, ReviewError } from './service.ts';
import { type KV, keyOf, memoryKV, type Snapshot } from './store.ts';

// Letting a Mac in (M3) through the review service: the code, Allow, the
// one collect, and the check every later Mac call makes.

const DAY = 86_400_000;
const HOUR = 3_600_000;
let clock = 0;
let snapshot: Snapshot = { hashes: {}, sets: {} };
let kv: KV;
let review: Review;
let owner: Person;
let max: Person;
let client: Person;

const cli = {
  id: KEY_HOLDER,
  name: 'CLI',
  team: 'Studio',
  kind: 'studio',
  client: null,
  clients: 'all',
  github: null,
  email: null,
  accessEndsAt: null,
  createdAt: '',
  revokedAt: null,
  epoch: 0,
} as Person;

const rejects = (p: Promise<unknown>, code: string, message?: RegExp) =>
  assert.rejects(
    p,
    (e: unknown) => e instanceof ReviewError && e.code === code && (!message || message.test(e.message)),
  );

/** A review service on its own store and the test's clock. */
function studioAt(store: KV): Review {
  return createReview(store, { now: () => new Date(clock), codeKey: 'k'.repeat(32) });
}

beforeEach(async () => {
  clock = Date.parse('2030-01-01T00:00:00Z');
  kv = memoryKV(undefined, (s) => {
    snapshot = s;
  });
  review = studioAt(kv);
  await kv.hset(
    keyOf('studio', 'clients'),
    'acme',
    JSON.stringify({
      slug: 'acme',
      host: 'acme.test',
      name: 'Acme',
      access: null,
      createdAt: '',
      archivedAt: null,
      provenAt: null,
    }),
  );
  owner = await review.addStudioPerson(cli, { name: 'Miles', team: 'Studio' });
  max = await review.addStudioPerson(cli, { name: 'Max', team: 'Studio' });
  client = (await review.addPerson({ client: 'acme' }, cli, { name: 'Rae', team: 'Acme' })).person;
  await review.setOwner(cli, owner.id);
});

/** A Mac that `who` let in: its token. */
async function joined(who: Person, name = 'Max’s MacBook Pro'): Promise<string> {
  const { code, secret } = await review.startDevice(name);
  await review.approveDevice(who, code);
  const done = await review.collectDevice(secret);
  assert.ok(done && done.state === 'done');
  return done.token;
}

test('a Mac starts with a code of 8 letters, is shown to a Studio person, allowed, and collects its token once', async () => {
  const { code, secret, expiresAt } = await review.startDevice('Max’s MacBook Pro');
  assert.equal(code.length, MAC.length);
  assert.ok(
    [...code].every((c) => MAC.letters.includes(c)),
    code,
  );
  assert.equal(macCodeOf(`${code.slice(0, 4)}-${code.slice(4).toLowerCase()}`), code);
  assert.equal(Date.parse(expiresAt) - clock, MAC.minutes * 60_000);
  // Before Allow, the Mac waits.
  assert.deepEqual(await review.collectDevice(secret), { state: 'waiting' });
  assert.deepEqual(await review.peekDevice(max, code), { name: 'Max’s MacBook Pro' });
  assert.deepEqual(await review.approveDevice(max, code), { name: 'Max’s MacBook Pro' });
  // The same person pressing Allow again gets the same answer.
  assert.deepEqual(await review.approveDevice(max, code), { name: 'Max’s MacBook Pro' });
  const done = await review.collectDevice(secret);
  assert.ok(done && done.state === 'done');
  assert.deepEqual(done.person, { id: max.id, name: 'Max' });
  assert.equal(done.owner, 'Miles');
  // Once only: the secret collects nothing again, and the code is gone.
  assert.equal(await review.collectDevice(secret), null);
  assert.equal(await review.peekDevice(max, code), null);
  await rejects(review.approveDevice(max, code), 'not_found', /no longer works/);
  const held = await review.deviceActor(done.token);
  assert.equal(held?.person.id, max.id);
  assert.equal(held?.device.name, 'Max’s MacBook Pro');
});

test('a join’s secret and a Mac’s token each start with a letter, never a `-`', async () => {
  for (let i = 0; i < 20; i++) {
    const { code, secret } = await review.startDevice('A Mac');
    assert.match(secret, /^s[\w-]{43}$/);
    await review.approveDevice(max, code);
    const done = await review.collectDevice(secret);
    assert.ok(done?.state === 'done');
    assert.match(done.token, /^t[\w-]{43}$/);
  }
});

test('a code allowed by one person is refused to another, and shown to nobody else', async () => {
  const { code, secret } = await review.startDevice('A Mac');
  await review.approveDevice(max, code);
  assert.equal(await review.peekDevice(owner, code), null);
  await rejects(review.approveDevice(owner, code), 'not_found');
  const done = await review.collectDevice(secret);
  assert.equal(done?.state === 'done' && done.person.id, max.id);
});

test('a late code is refused everywhere: shown, allowed, collected', async () => {
  const { code, secret } = await review.startDevice('A Mac');
  clock += MAC.minutes * 60_000;
  assert.equal(await review.peekDevice(max, code), null);
  await rejects(review.approveDevice(max, code), 'not_found');
  assert.equal(await review.collectDevice(secret), null);
});

test('allowed, then late before it is collected: no token', async () => {
  const { code, secret } = await review.startDevice('A Mac');
  await review.approveDevice(max, code);
  clock += MAC.minutes * 60_000;
  assert.equal(await review.collectDevice(secret), null);
});

test('a code from another studio is refused, and its token works for nothing here', async () => {
  const other = studioAt(memoryKV());
  const elsewhere = await other.addStudioPerson(cli, { name: 'Max', team: 'Other' });
  const { code } = await other.startDevice('A Mac');
  await rejects(review.approveDevice(max, code), 'not_found');
  const { code: c2, secret } = await other.startDevice('A Mac');
  await other.approveDevice(elsewhere, c2);
  const done = await other.collectDevice(secret);
  assert.ok(done && done.state === 'done');
  assert.equal(await review.deviceActor(done.token), null);
  assert.equal((await other.deviceActor(done.token))?.person.id, elsewhere.id);
});

test('a Client is refused Allow, and the Mac of someone revoked before it collects gets nothing', async () => {
  const { code, secret } = await review.startDevice('A Mac');
  await rejects(review.approveDevice(client, code), 'forbidden');
  await review.approveDevice(max, code);
  await review.revoke(STUDIO_SITE, owner, max.id);
  assert.equal(await review.collectDevice(secret), null);
});

test('a token works for nothing after its Mac is removed', async () => {
  const token = await joined(max);
  const [mac] = await review.listDevices(max);
  await review.revokeDevice(max, mac.id);
  assert.equal(await review.deviceActor(token), null);
  assert.deepEqual(await review.listDevices(max), []);
  await rejects(review.revokeDevice(max, mac.id), 'not_found');
});

test('revoking a person ends their Macs on the next call', async () => {
  const token = await joined(max);
  assert.ok(await review.deviceActor(token));
  await review.revoke(STUDIO_SITE, owner, max.id);
  assert.equal(await review.deviceActor(token), null);
});

test('a person whose access ended has Macs that work for nothing', async () => {
  const token = await joined(max);
  await review.setAccess(STUDIO_SITE, owner, max.id, '3m');
  clock += 100 * DAY;
  assert.equal(await review.deviceActor(token), null);
});

test('a Mac unused for 90 days must join again; one used inside it keeps working', async () => {
  const token = await joined(max);
  clock += 89 * DAY;
  assert.ok(await review.deviceActor(token));
  clock += 89 * DAY;
  assert.ok(await review.deviceActor(token), 'used 89 days ago');
  clock += 90 * DAY;
  assert.equal(await review.deviceActor(token), null);
  assert.deepEqual(await review.listDevices(max), []);
});

test('last used is written at most once an hour', async () => {
  const token = await joined(max);
  const seen = () => snapshot.hashes[keyOf('studio', 'seen')] ?? {};
  clock += HOUR;
  await review.deviceActor(token);
  const first = JSON.stringify(seen());
  clock += HOUR / 2;
  await review.deviceActor(token);
  assert.equal(JSON.stringify(seen()), first);
  clock += HOUR / 2;
  await review.deviceActor(token);
  assert.notEqual(JSON.stringify(seen()), first);
  assert.equal((await review.listDevices(max))[0].lastUsedAt, new Date(clock).toISOString());
});

test('a token works only as its own person, and a made-up one as nobody', async () => {
  const forMax = await joined(max);
  const forMiles = await joined(owner, 'Miles’s Mac');
  assert.equal((await review.deviceActor(forMax))?.person.id, max.id);
  assert.equal((await review.deviceActor(forMiles))?.person.id, owner.id);
  for (const made of ['', 'x', 'a'.repeat(43), `${forMax}x`, null, 42])
    assert.equal(await review.deviceActor(made), null, String(made));
});

test('no token or secret is ever in the store', async () => {
  const { code, secret } = await review.startDevice('A Mac');
  await review.approveDevice(max, code);
  const done = await review.collectDevice(secret);
  assert.ok(done && done.state === 'done');
  await review.deviceActor(done.token);
  const stored = JSON.stringify(snapshot);
  assert.equal(stored.includes(secret), false);
  assert.equal(stored.includes(done.token), false);
});

test('a member manages their own Macs, and is refused another person’s; the owner manages anyone’s', async () => {
  await joined(max);
  await joined(owner, 'Miles’s Mac');
  const [maxMac] = await review.listDevices(max);
  const [ownerMac] = await review.listDevices(owner);
  await rejects(
    review.listDevices(max, owner.id),
    'forbidden',
    /^Only Miles can see another person’s Macs\. Ask Miles\.$/,
  );
  await rejects(
    review.revokeDevice(max, ownerMac.id),
    'forbidden',
    /^Only Miles can remove another person’s Macs/,
  );
  assert.equal((await review.listDevices(owner, max.id))[0].id, maxMac.id);
  await review.revokeDevice(owner, maxMac.id);
  assert.deepEqual(await review.listDevices(max), []);
  // The owner's Mac is still there.
  assert.equal((await review.listDevices(owner)).length, 1);
});

test('the list leaves out a Mac removed or unused for 90 days, with no call from it; the owner may list every person’s, a member only their own', async () => {
  await joined(max, 'Old Mac');
  clock += 60 * DAY;
  const kept = await joined(max, 'Max’s MacBook Pro');
  await joined(owner, 'Miles’s Mac');
  const removed = await joined(max, 'Lent Mac');
  const lent = (await review.listDevices(max)).find((d) => d.name === 'Lent Mac');
  assert.ok(lent);
  await review.revokeDevice(max, lent.id);
  assert.equal(await review.deviceActor(removed), null);
  // Thirty more days: the old Mac is 90 days unused and leaves the list before it ever calls again.
  clock += 30 * DAY;
  assert.deepEqual(
    (await review.listDevices(max)).map((d) => d.name),
    ['Max’s MacBook Pro'],
  );
  assert.ok(await review.deviceActor(kept));
  const everyone = await review.listDevices(owner, EVERYONE);
  assert.deepEqual(
    everyone.map((d) => [d.person, d.name]).sort((a, b) => a[1].localeCompare(b[1])),
    [
      [max.id, 'Max’s MacBook Pro'],
      [owner.id, 'Miles’s Mac'],
    ],
  );
  await rejects(review.listDevices(max, EVERYONE), 'forbidden', /^Only Miles can see another person’s Macs/);
  assert.ok((await review.listDevices(max)).every((d) => d.person === max.id));
});

/** A Mac that `who` let in, sending `earlier` with its collect: its token. */
async function joinedAgain(who: Person, earlier: string, name = 'Max’s MacBook Pro'): Promise<string> {
  const { code, secret } = await review.startDevice(name);
  await review.approveDevice(who, code);
  const done = await review.collectDevice(secret, earlier);
  assert.ok(done && done.state === 'done', 'the join succeeds');
  return done.token;
}
const rows = () => Object.keys(snapshot.hashes[keyOf('studio', 'devices')] ?? {}).length;

test('two Macs of one person with the same name both stay: the name decides nothing', async () => {
  const one = await joined(max);
  const two = await joined(max);
  assert.ok(await review.deviceActor(one));
  assert.ok(await review.deviceActor(two));
  assert.deepEqual(
    (await review.listDevices(max)).map((d) => d.name),
    ['Max’s MacBook Pro', 'Max’s MacBook Pro'],
  );
});

test('the same Mac joining again with the token it holds leaves one row, the new one', async () => {
  const first = await joined(max);
  const again = await joinedAgain(max, first);
  assert.equal(await review.deviceActor(first), null, 'the earlier grant is gone');
  assert.equal((await review.deviceActor(again))?.person.id, max.id);
  assert.equal(rows(), 1);
});

test('a token of another person sent with collect removes nothing', async () => {
  const owners = await joined(owner);
  await joinedAgain(max, owners);
  assert.ok(await review.deviceActor(owners), 'the owner’s Mac still works');
  assert.equal(rows(), 2);
});

test('an unknown or already removed token removes nothing, and the join still succeeds', async () => {
  const kept = await joined(max, 'Max’s iMac');
  const gone = await joined(max);
  await review.revokeDevice(max, (await review.deviceActor(gone))?.device.id ?? '');
  await joinedAgain(max, gone);
  await joinedAgain(max, `t${'x'.repeat(42)}`);
  await joinedAgain(max, 'not a token at all');
  assert.ok(await review.deviceActor(kept));
  assert.equal(rows(), 4);
});

test('start sweeps requests that ended', async () => {
  await review.startDevice('Old');
  clock += MAC.minutes * 60_000;
  await review.startDevice('New');
  const left = Object.values(snapshot.hashes[keyOf('studio', 'connect')] ?? {}).map(
    (j) => JSON.parse(j).name,
  );
  assert.deepEqual(left, ['New']);
});

test('a Mac’s name is kept printable and short', async () => {
  const long = `${'M'.repeat(200)}\nrm -rf`;
  const { code } = await review.startDevice(long);
  const shown = await review.peekDevice(max, code);
  assert.equal(shown?.name.length, MAC.nameLength);
  assert.doesNotMatch(shown?.name ?? '', /\n/);
  const { code: none } = await review.startDevice(42);
  assert.equal((await review.peekDevice(max, none))?.name, 'A Mac');
});

test('one Mac call (whoami with a valid token) makes six store reads', async () => {
  const token = await joined(max);
  let reads = 0;
  const counted: KV = {
    ...kv,
    hget: (key, field) => {
      reads++;
      return kv.hget(key, field);
    },
    hgetall: (key) => {
      reads++;
      return kv.hgetall(key);
    },
    smembers: (key) => {
      reads++;
      return kv.smembers(key);
    },
  };
  const counting = studioAt(counted);
  const held = await counting.deviceActor(token);
  assert.ok(held);
  await counting.role(held.person);
  assert.equal(reads, 6);
});
