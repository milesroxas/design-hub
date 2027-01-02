/// <reference types="node" />
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { DeckDone } from '../core/desktop.ts';
import { doPrototype, readPrototypeDo } from './prototype.ts';

const root = mkdtempSync(join(tmpdir(), 'hub-prototype-'));
after(() => rmSync(root, { recursive: true, force: true }));
const readme = join(root, 'prototypes', 'list', 'README.md');
mkdirSync(join(readme, '..'), { recursive: true });
writeFileSync(readme, '---\ntitle: List\nstatus: exploring\n---\n');

test('a status is written in the prototype’s README, and one with none says so', async () => {
  assert.deepEqual(await doPrototype(root, { prototype: 'list', do: 'status', status: 'decided' }), {
    ok: true,
  });
  assert.match(readFileSync(readme, 'utf8'), /^---\ntitle: List\nstatus: decided\n---\n$/);
  const none = await doPrototype(root, { prototype: 'gone', do: 'status', status: 'decided' });
  assert.equal(none.ok, false);
});

test('who sees it and its comments are the package’s own commands', async () => {
  const ran: string[][] = [];
  const run = async (_root: string, args: string[]): Promise<DeckDone> => {
    ran.push(args);
    return { ok: true };
  };
  await doPrototype(root, { prototype: 'list', do: 'audience' }, run);
  await doPrototype(root, { prototype: 'list', do: 'audience', for: 'client' }, run);
  await doPrototype(root, { prototype: 'list', do: 'review', request: { op: 'me' } }, run);
  assert.deepEqual(ran, [
    ['audience', 'list'],
    ['audience', 'list', '--for', 'client'],
    ['review', '--request={"op":"me"}'],
  ]);
});

test('only what the app asks is read as something to do', () => {
  const reads = (ask: object) => readPrototypeDo(JSON.stringify({ prototype: 'list', ...ask })) !== null;
  assert.ok(reads({ do: 'status', status: 'review' }));
  assert.ok(reads({ do: 'audience' }));
  assert.ok(reads({ do: 'review', request: { op: 'me' } }));
  for (const no of [
    { do: 'status', status: 'x\nkind: sprint' },
    { do: 'audience', for: 'public' },
    { do: 'review' },
    { do: 'toString' },
    { do: 'audience', prototype: '../x' },
  ])
    assert.equal(reads(no), false, JSON.stringify(no));
  assert.equal(readPrototypeDo('{'), null);
});
