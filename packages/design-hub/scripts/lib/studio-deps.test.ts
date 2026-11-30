import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { studioStore } from './studio-deps.ts';
import type { StudioConfig } from './studios.ts';

const PG = 'postgres://u:pw@db.test/hub?sslmode=require';

/** A studio folder of this database kind whose .env holds these lines. */
function studio(kv: 'upstash' | 'postgres', env: string) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-store-'));
  writeFileSync(join(dir, '.env'), env);
  const config = { slug: 'north', providers: { kv, files: 'vercel-blob', host: 'vercel' } } as StudioConfig;
  return { dir, config };
}

test('a command opens the database the studio’s .env names, only when it is the kind studio.json says', () => {
  assert.equal(studioStore(studio('postgres', `DATABASE_URL=${PG}\n`)).kind, 'postgres');
  assert.equal(studioStore(studio('postgres', `POSTGRES_URL=${PG}\n`)).site, 'postgres://db.test:5432/hub');
  assert.equal(
    studioStore(studio('upstash', 'KV_REST_API_URL=https://kv.test\nKV_REST_API_TOKEN=t\n')).kind,
    'upstash',
  );
  assert.throws(() => studioStore(studio('postgres', '')), /No review store in the studio's \.env/);
  assert.throws(
    () => studioStore(studio('upstash', `DATABASE_URL=${PG}\n`)),
    /database is upstash, and its \.env names a postgres one; nothing was changed/,
  );
  assert.throws(
    () =>
      studioStore(
        studio('postgres', `DATABASE_URL=${PG}\nKV_REST_API_URL=https://kv.test\nKV_REST_API_TOKEN=t\n`),
      ),
    (e: Error & { detail?: { fix?: string } }) => {
      assert.match(e.message, /Both an Upstash store .* Nothing was changed\./);
      assert.match(String(e.detail?.fix), /Keep only the postgres database's names/);
      assert.equal(JSON.stringify(e.detail).includes('pw@'), false);
      return true;
    },
  );
});
