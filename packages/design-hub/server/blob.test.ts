import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type BlobSdk, blobFiles } from './blob.ts';

/** Records every SDK call and answers like a private store with two pages of listing. */
function fakeSdk() {
  const calls: [string, ...unknown[]][] = [];
  const sdk = {
    put: async (...args: unknown[]) => {
      calls.push(['put', ...args]);
      return {};
    },
    get: async (path: string, options: unknown) => {
      calls.push(['get', path, options]);
      if (path === 'missing') return null;
      const range = new Headers((options as { headers?: HeadersInit }).headers).get('range');
      if (range === 'bytes=99-') throw new Error('Failed to fetch blob: 416');
      const stream = new Response(range ? 'yt' : 'bytes').body;
      const headers = new Headers(
        range ? { 'content-length': '2', 'content-range': 'bytes 1-2/5' } : { 'content-length': '5' },
      );
      return path === 'stale'
        ? { statusCode: 304, stream: null, headers, blob: { contentType: null } }
        : { statusCode: 200, stream, headers, blob: { contentType: 'text/javascript' } };
    },
    list: async (options: { cursor?: string }) => {
      calls.push(['list', options]);
      return options.cursor
        ? { blobs: [{ pathname: 'c/acme/b' }], hasMore: false }
        : { blobs: [{ pathname: 'c/acme/a' }], hasMore: true, cursor: 'next' };
    },
    del: async (...args: unknown[]) => {
      calls.push(['del', ...args]);
    },
  };
  return { calls, sdk: sdk as unknown as BlobSdk };
}

test('the Blob adapter keeps every file private and passes a token only when given one', async () => {
  const { calls, sdk } = fakeSdk();
  const files = blobFiles(undefined, sdk);
  await files.put('c/acme/x.js', new TextEncoder().encode('x'), 'text/javascript');
  const [, path, body, options] = calls[0];
  assert.equal(path, 'c/acme/x.js');
  assert.ok(body instanceof Blob);
  assert.deepEqual(options, { access: 'private', contentType: 'text/javascript' });
  const found = await files.get('c/acme/x.js');
  assert.equal(found?.type, 'text/javascript');
  assert.equal(await new Response(found?.body).text(), 'bytes');
  assert.deepEqual(calls[1], ['get', 'c/acme/x.js', { access: 'private' }]);
  assert.equal(await files.get('missing'), null);
  assert.equal(await files.get('stale'), null);
  const withToken = fakeSdk();
  await blobFiles('vercel_blob_rw_x', withToken.sdk).get('c/acme/x.js');
  assert.deepEqual(withToken.calls[0][2], { access: 'private', token: 'vercel_blob_rw_x' });
});

test('the Blob adapter answers the part of a file that is asked for, or the whole of one without it', async () => {
  const { calls, sdk } = fakeSdk();
  const files = blobFiles(undefined, sdk);
  const part = await files.get('tour.mp4', 'bytes=1-2');
  assert.deepEqual([part?.size, part?.part], [2, 'bytes 1-2/5']);
  assert.deepEqual(calls[0][2], { access: 'private', headers: { range: 'bytes=1-2' } });
  const whole = await files.get('tour.mp4', 'bytes=99-');
  assert.deepEqual([whole?.size, whole?.part], [5, undefined]);
});

test('the Blob adapter lists every page and removes nothing when given nothing', async () => {
  const { calls, sdk } = fakeSdk();
  const files = blobFiles(undefined, sdk);
  assert.deepEqual(await files.list('c/acme/'), ['c/acme/a', 'c/acme/b']);
  assert.deepEqual(
    calls.map(([op, o]) => [op, (o as { cursor?: string }).cursor]),
    [
      ['list', undefined],
      ['list', 'next'],
    ],
  );
  await files.remove([]);
  assert.equal(calls.length, 2);
  await files.remove(['c/acme/a']);
  assert.deepEqual(calls[2], ['del', ['c/acme/a'], {}]);
});

test('the Blob adapter never asks the store for a path its URL would rewrite', async () => {
  const { calls, sdk } = fakeSdk();
  const files = blobFiles(undefined, sdk);
  for (const path of [
    'c/acme/r/b/.\t./x.js',
    'c/acme/r/b/.\n./x.js',
    'c/acme/r/b/../x.js',
    'c/acme/r/b/%2e%2e/x.js',
    'c/acme/r/b/x.js?y',
    'c/acme/r/b/x.js#y',
    'c/a\\b',
    '/c/acme/x.js',
  ]) {
    assert.equal(await files.get(path), null, path);
    await assert.rejects(files.put(path, new Uint8Array(), 'text/plain'), /Not a file path/, path);
  }
  assert.equal(calls.length, 0);
  // A space or a letter of any script is carried as it is.
  await files.get('c/acme/r/b/caf é@2x.png');
  assert.deepEqual(calls[0].slice(0, 2), ['get', 'c/acme/r/b/caf é@2x.png']);
});
