import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeHost } from './fake-host.ts';
import { deployAlone, hostFor } from './host.ts';
import type { StudioConfig } from './studios.ts';

const config = (host: unknown) =>
  ({
    slug: 'north',
    apex: 'north.test',
    name: 'North',
    vercel: { team: 'north-team', project: 'north' },
    dns: { provider: 'manual', mode: 'manual', zone: null },
    owner: null,
    providers: { kv: 'postgres', files: 'vercel-blob', host },
  }) as StudioConfig;

test('the host adapter is the one studio.json names; an unknown one is refused, naming those there are', () => {
  const made: string[] = [];
  const hosts = {
    vercel: (dir: string, c: StudioConfig) => {
      made.push(`${dir} ${c.vercel.team}`);
      return fakeHost().host;
    },
  };
  assert.ok(hostFor('/studio', config('vercel'), hosts));
  assert.deepEqual(made, ['/studio north-team']);
  for (const name of ['netlify', undefined, 'constructor', '__proto__'])
    assert.throws(
      () => hostFor('/studio', config(name), hosts),
      (e: Error & { detail?: { hosts?: string[]; fix?: string } }) => {
        assert.match(e.message, /no adapter for; nothing was changed/);
        assert.deepEqual(e.detail?.hosts, ['vercel']);
        assert.match(String(e.detail?.fix), /providers\.host in \/studio\/studio\.json/);
        return true;
      },
    );
  assert.equal(made.length, 1);
  // The real list: Vercel's adapter, made without a call to the account.
  assert.equal(typeof hostFor('/studio', config('vercel')).deploy, 'function');
});

test('studio deploy leaves no older deployment of the studio site to pin a request to, and proves it', async () => {
  const fake = fakeHost(['dpl_old1', 'dpl_old2', 'dpl_preview']);
  const { deployment, removed } = await deployAlone(fake.host);
  assert.equal(deployment, 'dpl_new1');
  assert.deepEqual(removed.sort(), ['dpl_old1', 'dpl_old2', 'dpl_preview']);
  assert.deepEqual(
    fake.deployments.map((d) => d.id),
    ['dpl_new1'],
  );
  // The proof is a second list, after the deletes.
  assert.deepEqual(fake.calls.filter((c) => c === 'deployments').length, 2);
  // Deployed again: only the newest is left.
  await deployAlone(fake.host);
  assert.deepEqual(
    fake.deployments.map((d) => d.id),
    ['dpl_new2'],
  );
});

test('studio deploy fails when an older deployment is still there after the deletes, and names it', async () => {
  const fake = fakeHost(['dpl_old1', 'dpl_old2']);
  fake.stuck.add('dpl_old2');
  await assert.rejects(deployAlone(fake.host), (e: Error & { detail?: { left?: string[] } }) => {
    assert.match(e.message, /can still be reached/);
    assert.deepEqual(e.detail?.left, ['dpl_old2']);
    return true;
  });
  // A deployment that never got ready removes nothing.
  const broken = fakeHost(['dpl_old1']);
  broken.host.deploy = async () => ({ id: 'dpl_bad', state: 'ERROR' });
  await assert.rejects(deployAlone(broken.host), /not ready; nothing older was removed/);
  assert.equal(broken.calls.includes('removeDeployment dpl_old1'), false);
});

test('studio deploy removes nothing when the studio project’s list does not hold the new deployment', async () => {
  // A deploy that landed on another project: the studio's list holds only the live one.
  const fake = fakeHost(['dpl_live']);
  fake.host.deploy = async () => {
    fake.calls.push('deploy');
    return { id: 'dpl_elsewhere', state: 'READY' };
  };
  await assert.rejects(deployAlone(fake.host), (e: Error & { detail?: { deployment?: string } }) => {
    assert.match(e.message, /not one of the studio project’s; nothing was removed/);
    assert.equal(e.detail?.deployment, 'dpl_elsewhere');
    return true;
  });
  assert.equal(
    fake.calls.some((c) => c.startsWith('removeDeployment')),
    false,
  );
  assert.deepEqual(
    fake.deployments.map((d) => d.id),
    ['dpl_live'],
  );
});
