import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addToList,
  clientHost,
  findStudio,
  hasStore,
  homeDir,
  readStudio,
  type StudioConfig,
  writeStudio,
} from './studios.ts';

const config = (slug: string): StudioConfig => ({
  slug,
  apex: 'example.com',
  name: 'North',
  vercel: { team: 'north-team', project: slug },
  dns: { provider: 'vercel', mode: 'wildcard', zone: null },
  owner: null,
  providers: { kv: 'upstash', files: 'vercel-blob', host: 'vercel' },
});

function folder(slug: string): string {
  const dir = mkdtempSync(join(tmpdir(), `studio-${slug}-`));
  writeStudio(dir, config(slug));
  return dir;
}

test('the machine’s list is under DESIGN_HUB_HOME when set, else ~/.design-hub', () => {
  assert.equal(homeDir({ DESIGN_HUB_HOME: '/tmp/x' }), '/tmp/x');
  assert.match(homeDir({}), /\.design-hub$/);
});

test('a studio is found by its slug or by the folder a command runs in, never by being the only one', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  const north = folder('north');
  const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-'));
  assert.throws(() => findStudio(home, undefined, elsewhere), /Name the studio/);
  assert.throws(() => findStudio(home, undefined, north), /not listed on this machine/);
  assert.equal(addToList(home, 'north', north), 'added');
  assert.equal(addToList(home, 'north', north), 'kept');
  // Listed, and the only one: still named, or run in its folder.
  assert.throws(
    () => findStudio(home, undefined, elsewhere),
    (e: Error & { detail?: { studios?: string[] } }) => {
      assert.deepEqual(e.detail?.studios, ['north']);
      return true;
    },
  );
  assert.equal(findStudio(home, 'north', elsewhere).config.slug, 'north');
  assert.equal(findStudio(home, undefined, north).dir, findStudio(home, 'north', elsewhere).dir);
  // By its own host, as the studio page names it; never by a client's.
  assert.equal(findStudio(home, 'studio.example.com', elsewhere).config.slug, 'north');
  assert.throws(() => findStudio(home, 'acme.example.com', elsewhere), /No studio acme\.example\.com/);
  assert.throws(() => findStudio(home, 'south', elsewhere), /No studio south/);
  assert.throws(() => findStudio(home, '__proto__', elsewhere), /No studio __proto__/);
});

test('a slug is listed at one folder, and a folder that now holds another studio is refused', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  const north = folder('north');
  addToList(home, 'north', north);
  assert.throws(() => addToList(home, 'north', folder('north')), /already listed on this machine/);
  // The listed folder's settings were changed to another studio's: refused, never acted on.
  writeStudio(north, config('south'));
  assert.throws(() => findStudio(home, 'north', north), /holds studio south/);
  // A broken list or studio.json says what is wrong.
  const broken = mkdtempSync(join(tmpdir(), 'broken-'));
  mkdirSync(broken, { recursive: true });
  writeFileSync(join(broken, 'studios.json'), '{');
  assert.throws(() => findStudio(broken, 'north', north), /not valid JSON/);
  writeFileSync(
    join(north, 'studio.json'),
    JSON.stringify({ ...config('north'), dns: { provider: 'vercel', mode: 'manual' } }),
  );
  assert.throws(
    () => readStudio(north),
    (e: Error & { detail?: { problems?: string[] } }) => {
      assert.deepEqual(e.detail?.problems, ['dns.mode: wildcard for vercel']);
      return true;
    },
  );
  assert.equal(
    JSON.parse(readFileSync(join(home, 'studios.json'), 'utf8')).studios.north.dir.length > 0,
    true,
  );
});

test('a client’s host is exactly one label under the apex, never studio, www or api; a codename stands for the slug', () => {
  assert.equal(clientHost('acme', 'example.com', undefined), 'acme.example.com');
  assert.equal(clientHost('acme', 'example.com', 'atlas'), 'atlas.example.com');
  assert.equal(clientHost('acme', 'example.com', 'Atlas.Example.com'), 'atlas.example.com');
  assert.equal(clientHost('acme', 'example.com', 'atlas-2.example.com'), 'atlas-2.example.com');
  for (const host of [
    'example.com',
    'acme.example.net',
    'acme.notexample.com',
    'studio',
    'www',
    'api',
    'studio.example.com',
    'www.example.com',
    'api.example.com',
    'mail',
    'mail.example.com',
    'a.studio.example.com',
    'a.www.example.com',
    'a.api.example.com',
    'a.b.example.com',
    'studio.x.example.com',
    'a b',
    'x..example.com',
  ])
    assert.throws(() => clientHost('acme', 'example.com', host), /cannot be a client's host/, host);
  // The slug itself is held to the same rule when no --host is given.
  assert.throws(() => clientHost('api', 'example.com', undefined), /cannot be a client's host/);
});

test('a studio slug that names an Object property, such as constructor, is listed and found as any other', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  for (const slug of ['constructor', 'to-string', 'has-own-property']) {
    const dir = folder(slug);
    assert.equal(addToList(home, slug, dir), 'added', slug);
    assert.equal(addToList(home, slug, dir), 'kept', slug);
    assert.equal(findStudio(home, slug, dir).config.slug, slug);
  }
  const fresh = mkdtempSync(join(tmpdir(), 'home-'));
  assert.throws(() => findStudio(fresh, 'constructor', fresh), /No studio constructor/);
});

test('a studio’s database is upstash or postgres, and a database of one kind is whichever names it has', () => {
  const north = folder('north');
  writeStudio(north, {
    ...config('north'),
    providers: { kv: 'postgres', files: 'vercel-blob', host: 'vercel' },
  });
  assert.equal(readStudio(north).providers.kv, 'postgres');
  writeFileSync(
    join(north, 'studio.json'),
    JSON.stringify({ ...config('north'), providers: { kv: 'mysql', files: 'vercel-blob', host: 'vercel' } }),
  );
  assert.throws(
    () => readStudio(north),
    (e: Error & { detail?: { problems?: string[] } }) => {
      assert.deepEqual(e.detail?.problems, ['providers.kv: one of upstash, postgres']);
      return true;
    },
  );
  const has =
    (...names: string[]) =>
    (n: string) =>
      names.includes(n);
  assert.equal(hasStore('upstash', has('KV_REST_API_URL', 'KV_REST_API_TOKEN')), true);
  assert.equal(hasStore('upstash', has('KV_REST_API_URL')), false);
  assert.equal(hasStore('postgres', has('POSTGRES_URL')), true);
  assert.equal(hasStore('postgres', has('DATABASE_URL')), true);
  assert.equal(hasStore('postgres', has('KV_REST_API_URL', 'KV_REST_API_TOKEN')), false);
});
