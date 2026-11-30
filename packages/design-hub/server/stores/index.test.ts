import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { chooseStore, closeStores, postgresThrough, type StoreChoice, storeSite } from './index.ts';
import { pgliteQuery } from './pglite.ts';
import { driverQuery, type Query } from './postgres.ts';

const UPSTASH = { KV_REST_API_URL: 'https://kv.test/', KV_REST_API_TOKEN: 't' };
const NEON = 'postgres://u:secret@ep-x-pooler.neon.test/neondb?sslmode=require&channel_binding=require';

after(() => postgresThrough(driverQuery));

const chosen = (env: Record<string, string | undefined>) => {
  const c = chooseStore(env);
  assert.ok(c && 'kind' in c, JSON.stringify(c));
  return c as StoreChoice;
};
const refused = (env: Record<string, string | undefined>) => {
  const c = chooseStore(env);
  assert.ok(c && 'error' in c, JSON.stringify(c));
  return c.error;
};

test('one store from the env: Upstash by its URL and token, Postgres by DATABASE_URL, else POSTGRES_URL', () => {
  assert.equal(chooseStore({}), null);
  assert.equal(chooseStore({ KV_REST_API_URL: 'https://kv.test' }), null);
  assert.deepEqual([chosen(UPSTASH).kind, chosen(UPSTASH).site], ['upstash', 'https://kv.test']);
  const neon = chosen({ DATABASE_URL: NEON, POSTGRES_URL: NEON });
  assert.deepEqual([neon.kind, neon.site], ['postgres', 'postgres://ep-x-pooler.neon.test:5432/neondb']);
  // Supabase's integration sets POSTGRES_URL only.
  assert.equal(
    chosen({ POSTGRES_URL: 'postgresql://p.ref:pw@pooler.supabase.test:6543/postgres' }).site,
    'postgres://pooler.supabase.test:6543/postgres',
  );
  // A DATABASE_URL of another kind of database is no Postgres store.
  assert.equal(chooseStore({ DATABASE_URL: 'mysql://u:p@db.test/x' }), null);
  assert.equal(chosen({ DATABASE_URL: 'mysql://u:p@db.test/x', POSTGRES_URL: NEON }).kind, 'postgres');
  // Nothing printed names a password.
  assert.equal(JSON.stringify(neon).includes('secret'), false);
});

test('two databases named is no store at all, and the site has no site to sign to', () => {
  assert.match(refused({ ...UPSTASH, DATABASE_URL: NEON }), /Both an Upstash store .* and a Postgres one/);
  // An Upstash URL with no token still counts: it never lets the Postgres one through.
  assert.match(refused({ KV_REST_API_URL: 'https://kv.test', POSTGRES_URL: NEON }), /Both/);
  assert.match(refused({ UPSTASH_REDIS_REST_URL: 'https://kv.test', DATABASE_URL: NEON }), /Both/);
  assert.match(
    refused({ DATABASE_URL: NEON, POSTGRES_URL: 'postgres://u:p@other.test/neondb' }),
    /two different databases/,
  );
  assert.equal(storeSite({ ...UPSTASH, DATABASE_URL: NEON }), '');
  assert.equal(storeSite({}), '');
  assert.equal(storeSite(UPSTASH), 'https://kv.test');
});

test('a Postgres store opens one pool per connection string, reused, makes its table on prepare, and closes', async () => {
  const embedded = await pgliteQuery();
  const opened: string[] = [];
  let ended = 0;
  postgresThrough((url) => {
    opened.push(url);
    const q: Query = async (text, params) =>
      embedded(text.replaceAll('design_hub_kv', 'kv_choose_test'), params);
    return Object.assign(q, { end: async () => void ended++ });
  });
  const store = chosen({ DATABASE_URL: NEON });
  await store.prepare();
  await store.open().hset('k', 'f', 'v');
  assert.equal(await chosen({ DATABASE_URL: NEON }).open().hget('k', 'f'), 'v');
  assert.deepEqual(opened, [NEON]);
  await chosen(UPSTASH).prepare();
  await closeStores();
  assert.equal(ended, 1);
  await chosen({ DATABASE_URL: NEON }).open().hget('k', 'f');
  assert.deepEqual(opened, [NEON, NEON]);
});
