import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Client } from '../core/review/model.ts';
import { hostCache, hostOf } from './hosts.ts';

const acme: Client = {
  slug: 'acme',
  host: 'acme.studio.test',
  name: 'Acme',
  access: null,
  createdAt: '',
  archivedAt: null,
  provenAt: null,
};

test('a host’s answer is kept for 60 seconds, an unknown one too, and a failed lookup never', async () => {
  let clock = 0;
  let asked = 0;
  let answer: Client | null = null;
  const hosts = hostCache(() => new Date(clock));
  const load = async () => {
    asked++;
    return answer;
  };
  assert.equal(await hosts('acme.studio.test', load), null);
  answer = acme;
  assert.equal(await hosts('acme.studio.test', load), null);
  assert.equal(asked, 1);
  clock += 59_999;
  assert.equal(await hosts('acme.studio.test', load), null);
  clock += 1;
  assert.equal(await hosts('acme.studio.test', load), acme);
  assert.equal(asked, 2);
  const failing = async (): Promise<Client | null> => {
    asked++;
    throw new Error('down');
  };
  await assert.rejects(hosts('bravo.studio.test', failing), /down/);
  await assert.rejects(hosts('bravo.studio.test', failing), /down/);
  assert.equal(asked, 4);
});

test('the cache holds a bounded number of hosts, dropping the oldest', async () => {
  let asked = 0;
  const hosts = hostCache(() => new Date(0));
  const load = async () => {
    asked++;
    return null;
  };
  for (let i = 0; i < 501; i++) await hosts(`h${i}.studio.test`, load);
  await hosts('h500.studio.test', load);
  assert.equal(asked, 501);
  await hosts('h0.studio.test', load);
  assert.equal(asked, 502);
});

test('the host is the forwarded one, then Host, then the URL’s', () => {
  const url = 'https://deploy.example/api/files';
  assert.equal(hostOf(new Request(url)), 'deploy.example');
  assert.equal(hostOf(new Request(url, { headers: { host: 'acme.studio.test' } })), 'acme.studio.test');
  assert.equal(
    hostOf(new Request(url, { headers: { host: 'x.test', 'x-forwarded-host': 'acme.studio.test' } })),
    'acme.studio.test',
  );
});
