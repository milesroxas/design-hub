/// <reference types="node" />
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MADE_ENV } from '../../core/desktop.ts';
import { SHOWN, tellApp } from './made.ts';

test('a command tells the app of its files, and says nothing outside it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-made-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = join(dir, 'made.jsonl');
  const post = { file: '/p/exports/a b.png', width: 1080, height: 1350 };
  const deck = { file: '/p/exports/deck.pdf', pages: 12 };
  assert.deepEqual(tellApp([post, deck], { [MADE_ENV]: list }), { shown: SHOWN });
  assert.deepEqual(tellApp([deck], { [MADE_ENV]: list }), { shown: SHOWN });
  const lines = readFileSync(list, 'utf8').trimEnd().split('\n');
  assert.deepEqual(
    lines.map((l) => JSON.parse(l)),
    [post, deck, deck],
  );
  assert.deepEqual(tellApp([post], {}), {});
  assert.deepEqual(tellApp([], { [MADE_ENV]: list }), {});
  // An app that is gone does not fail the command, and no card is claimed.
  assert.deepEqual(tellApp([post], { [MADE_ENV]: join(dir, 'none', 'made.jsonl') }), {});
});
