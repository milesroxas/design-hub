import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Args } from './lib/cli.ts';
import { fakeDeps } from './lib/fake-host.ts';
import { openReview } from './lib/studio-deps.ts';
import { readStudio } from './lib/studios.ts';
import { run, spec } from './studio.ts';

type Flags = Args<typeof spec>['flags'];
const flags = (given: Partial<Flags>): Flags =>
  Object.fromEntries([
    ...Object.keys(spec.flags).map((k) => [k, undefined]),
    ['region', 'iad1'],
    ...Object.entries(given),
  ]) as Flags;
const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

type Out = {
  changed: boolean;
  studioJson: string;
  brand: { name: string | null; logo: { url: string; wide: boolean } | null };
};

async function north() {
  const home = tmp('home');
  const dir = join(tmp('parent'), 'north');
  const f = fakeDeps(home);
  const create = {
    slug: 'north',
    apex: 'example.com',
    name: 'North Studio',
    owner: 'Ed',
    team: 'north-team',
    dns: 'vercel',
  };
  await run({ positionals: ['create'], flags: flags({ ...create, dir }) }, f.deps);
  const brand = async (given: Partial<Flags>) =>
    (await run({ positionals: ['brand'], flags: flags({ studio: 'north', ...given }) }, f.deps)) as Out;
  return { ...f, dir, brand };
}

test('studio brand sets the name and logo in the store, studio.json’s name too, and prints them with no deploy', async () => {
  const s = await north();
  const deployed = s.fake.calls.length;
  // Nothing set yet: the owner's team, studio.json's name.
  assert.deepEqual((await s.brand({})).brand, { name: 'North Studio', logo: null });
  const logo = join(s.dir, 'logo.png');
  writeFileSync(logo, PNG);
  const out = await s.brand({ name: 'North & Co', logo });
  assert.equal(out.changed, true);
  assert.equal(out.studioJson, 'updated');
  assert.equal(out.brand.name, 'North & Co');
  assert.match(out.brand.logo?.url ?? '', /^https:\/\/studio\.example\.com\/_gate\/logo\?v=[0-9a-f]{16}$/);
  assert.equal(readStudio(s.dir).name, 'North & Co');
  const review = await openReview(s.deps, { dir: s.dir, config: readStudio(s.dir) });
  assert.equal((await review.brand()).name, 'North & Co');
  assert.deepEqual(Buffer.from((await review.logo())?.bytes ?? []), PNG);
  assert.equal((await s.brand({ 'remove-logo': true })).brand.logo, null);
  // The store alone: nothing was deployed.
  assert.equal(s.fake.calls.length, deployed);
});

test('studio brand refuses a logo it cannot keep, and both --logo and --remove-logo, before it writes', async () => {
  const s = await north();
  const big = join(s.dir, 'big.png');
  writeFileSync(big, Buffer.alloc(41 * 1024));
  await assert.rejects(s.brand({ logo: big }), /41 KB; the most is 40 KB/);
  await assert.rejects(s.brand({ logo: join(s.dir, 'studio.json') }), /\.png, \.jpg or \.svg/);
  await assert.rejects(s.brand({ logo: join(s.dir, 'nope.png') }), /No file at/);
  await assert.rejects(s.brand({ logo: big, 'remove-logo': true }), /not both/);
  const fake = join(s.dir, 'fake.png');
  writeFileSync(fake, 'not a png');
  await assert.rejects(s.brand({ logo: fake }), /Use a PNG, JPEG or SVG logo/);
  assert.deepEqual((await s.brand({})).brand, { name: 'North Studio', logo: null });
});
