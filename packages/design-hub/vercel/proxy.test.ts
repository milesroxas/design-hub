// The Vercel adapter alone: the gate's decisions in Vercel's middleware
// words. What the gate decides is tested in gate.test.ts.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { testStore } from '../server/stores/backends.ts';
import { createStudioProxy, onVercel } from './proxy.ts';

test('a gate Response goes out as it is; a pass is next(), with its headers; a rewrite names its URL', () => {
  const own = new Response('Not found.', { status: 404 });
  assert.equal(onVercel(own), own);
  const bare = onVercel({ pass: 'next' });
  assert.equal(bare.headers.get('x-middleware-next'), '1');
  const headers = { 'cache-control': 'private, no-store', 'set-cookie': '__Host-hub_person=p5.x; Path=/' };
  const passed = onVercel({ pass: 'next', headers });
  assert.equal(passed.headers.get('x-middleware-next'), '1');
  assert.equal(passed.headers.get('cache-control'), 'private, no-store');
  assert.match(passed.headers.get('set-cookie') ?? '', /^__Host-hub_person=p5\.x/);
  const to = new URL('https://acme.example.com/api/files?path=%2Frebrand%2Findex.html');
  const rewritten = onVercel({ pass: 'rewrite', to, headers });
  assert.equal(rewritten.headers.get('x-middleware-rewrite'), to.href);
  assert.equal(rewritten.headers.get('cache-control'), 'private, no-store');
});

const store = testStore();
beforeEach(() => store.start());
afterEach(() => {
  for (const k of ['GATE_SECRET', ...Object.keys(store.env)]) delete process.env[k];
  store.stop();
});

test('the middleware a studio site exports is the gate: not set up, then a host no client has, each its own answer', async () => {
  const proxy = createStudioProxy();
  const quiet = console.error;
  console.error = () => {};
  try {
    const unset = await proxy(new Request('https://acme.example.com/'));
    assert.equal(unset.status, 503);
    assert.equal(await unset.text(), 'This site is not set up yet.');
  } finally {
    console.error = quiet;
  }
  Object.assign(process.env, { GATE_SECRET: 's'.repeat(32), ...store.env });
  const unknown = await proxy(new Request('https://nobody.example.com/'));
  assert.equal(unknown.status, 404);
  assert.equal(await unknown.text(), 'Not found.');
});
