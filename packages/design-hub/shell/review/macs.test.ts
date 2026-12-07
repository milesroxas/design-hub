import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Device } from '../../core/review/model.ts';
import { macOps } from './macs.ts';

const mac = (id: string): Device => ({ id, person: 'p', name: id, createdAt: '', lastUsedAt: '' });

/** The Macs ops over a fake site: what each call answers, and every call it got. */
function world(answers: Record<string, (params?: Record<string, string>) => unknown>) {
  let devices: Device[] | null = null;
  let waiting: Record<string, number> | null = null;
  let changes: string[] | null = null;
  const calls: [string, Record<string, string> | undefined][] = [];
  let signedOut = false;
  const ops = macOps({
    call: (async (op: string, _body?: unknown, params?: Record<string, string>) => {
      calls.push([op, params]);
      return answers[op](params);
    }) as never,
    devices: () => devices,
    setDevices: (d) => {
      devices = d;
    },
    setWaiting: (w, c) => {
      waiting = w;
      changes = c;
    },
    onSignedOut: () => {
      signedOut = true;
    },
  });
  return {
    ops,
    calls,
    list: () => devices,
    waiting: () => waiting,
    changes: () => changes,
    signedOut: () => signedOut,
  };
}
const fails = (status: number) => () => {
  throw Object.assign(new Error('x'), { status });
};

test('a Remove the site answers 404 loads the Macs again, as last asked, instead of only dropping the row', async () => {
  let listed = [mac('a'), mac('b')];
  const w = world({ 'devices.list': () => ({ devices: listed }), 'devices.revoke': fails(404) });
  await w.ops.load(true);
  // Removed elsewhere meanwhile, and another Mac joined: the list shows what is true.
  listed = [mac('c')];
  await w.ops.remove('a');
  assert.deepEqual(
    w.list()?.map((d) => d.id),
    ['c'],
  );
  assert.deepEqual(w.calls.at(-1), ['devices.list', { person: '*' }]);
});

test('a Remove that works drops that row; any other failure is thrown and the list stays', async () => {
  const w = world({
    'devices.list': () => ({ devices: [mac('a'), mac('b')] }),
    'devices.revoke': () => ({}),
  });
  await w.ops.load(false);
  await w.ops.remove('a');
  assert.deepEqual(
    w.list()?.map((d) => d.id),
    ['b'],
  );
  const down = world({ 'devices.list': () => ({ devices: [mac('a')] }), 'devices.revoke': fails(503) });
  await down.ops.load(false);
  await assert.rejects(down.ops.remove('a'));
  assert.deepEqual(
    down.list()?.map((d) => d.id),
    ['a'],
  );
});

test('a load with no argument (Try again) asks for whose Macs were asked last', async () => {
  const w = world({ 'devices.list': () => ({ devices: [] }) });
  await w.ops.load(true);
  await w.ops.load();
  assert.deepEqual(
    w.calls.map((c) => c[1]),
    [{ person: '*' }, { person: '*' }],
  );
});

test('a failed load shows none; a 401 signs out', async () => {
  const w = world({ 'devices.list': fails(500) });
  await w.ops.load(false);
  assert.deepEqual(w.list(), []);
  const out = world({ 'devices.list': fails(401) });
  await out.ops.load(false);
  assert.equal(out.signedOut(), true);
});

test('the owner’s GitHub waits load by person; a failure shows none, and a 401 signs out', async () => {
  const w = world({
    'github.waiting': () => ({ waiting: { max: 2 }, changes: ['max-example gets write access to a/b'] }),
  });
  await w.ops.loadWaiting();
  assert.deepEqual(w.waiting(), { max: 2 });
  assert.deepEqual(w.changes(), ['max-example gets write access to a/b']);
  const down = world({ 'github.waiting': fails(403) });
  await down.ops.loadWaiting();
  assert.deepEqual(down.waiting(), {});
  const out = world({ 'github.waiting': fails(401) });
  await out.ops.loadWaiting();
  assert.equal(out.signedOut(), true);
});
