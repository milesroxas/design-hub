// The service suite (core/review/service.test.ts), every test of it, on the
// Upstash adapter: each test's store a fake Upstash of its own, reached
// through the adapter's own REST calls. Redis keeps no empty hash, so the
// keys a test wrote are tracked to give the memory store's Snapshot.

import type { KV, Snapshot } from '../../core/review/store.ts';
import { runSuiteOn } from '../../core/review/suite-kv.ts';
import { fakeUpstash } from './fake-upstash.ts';
import { deferredKV } from './pglite.ts';
import { upstashKV } from './upstash.ts';

const CHANGES = new Set(['hset', 'hdel', 'hsetnx', 'hincrby', 'sadd', 'del', 'delPrefix']);

function upstashSuiteKV(initial?: Snapshot, onChange?: (s: Snapshot) => void): KV {
  const kv = upstashKV({ url: 'https://kv.test', token: 't' }, fakeUpstash());
  const hashKeys = new Set(Object.keys(initial?.hashes ?? {}));
  const setKeys = new Set(Object.keys(initial?.sets ?? {}));
  const ready = (async () => {
    for (const [key, fields] of Object.entries(initial?.hashes ?? {}))
      for (const [field, value] of Object.entries(fields)) await kv.hset(key, field, value);
    for (const [key, members] of Object.entries(initial?.sets ?? {}))
      for (const member of members) await kv.sadd(key, member);
    return kv;
  })();
  const snapshot = async (): Promise<Snapshot> => ({
    hashes: Object.fromEntries(await Promise.all([...hashKeys].map(async (k) => [k, await kv.hgetall(k)]))),
    sets: Object.fromEntries(
      (await Promise.all([...setKeys].map(async (k) => [k, await kv.smembers(k)] as const))).filter(
        ([, members]) => members.length,
      ),
    ),
  });
  return deferredKV(ready, async (op, [key]) => {
    if (op === 'sadd') setKeys.add(key);
    if (op === 'hset' || op === 'hsetnx' || op === 'hincrby') hashKeys.add(key);
    if (op === 'del') hashKeys.delete(key);
    if (op === 'delPrefix') for (const k of hashKeys) if (k.startsWith(key)) hashKeys.delete(k);
    if (onChange && CHANGES.has(op)) onChange(await snapshot());
  });
}

runSuiteOn(upstashSuiteKV);
await import('../../core/review/service.test.ts');
