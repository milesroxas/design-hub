import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// ROOT is fixed when paths.ts loads, so each run is a child process on a throwaway project with no store credentials.
function people(dir: string, positionals: string[], flags: Record<string, unknown>, preamble = '') {
  const script = `${preamble}
import { main } from ${JSON.stringify(join(import.meta.dirname, 'people.ts'))};
try { process.stdout.write(JSON.stringify(await main({ positionals: ${JSON.stringify(positionals)}, flags: ${JSON.stringify(flags)} }))); }
catch (error) { process.stdout.write(JSON.stringify({ error: error.message, fix: error.detail?.fix })); }`;
  // A home of its own, so no run reads this machine's studio list.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'people-home-')));
  const env: Record<string, string | undefined> = {
    ...process.env,
    DESIGN_HUB_ROOT: dir,
    DESIGN_HUB_HOME: home,
  };
  for (const name of [
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
  ])
    delete env[name];
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout) as Record<string, unknown>;
}

const project = () => realpathSync(mkdtempSync(join(tmpdir(), 'people-')));
const base = { kind: 'client', name: 'Rae', team: 'Acme', local: false };

test('without a studio link, people is the dev store’s, and its links sign in nowhere', () => {
  const local = people(project(), ['add'], base);
  assert.equal(local.store, 'local');
  assert.match(String(local.link), /^\/invite\/[\w-]{43}$/);
  assert.match(String(local.next), /signs in nowhere/);
  // The dev store has no mailer: an address is kept and nothing is sent.
  assert.equal(people(project(), ['add'], { ...base, email: 'rae@acme.test' }).mailed, 'off');
});

test('an unlinked project with a store’s credentials in its .env never reaches that store', () => {
  const dir = project();
  writeFileSync(join(dir, '.env'), 'KV_REST_API_URL=https://kv.site.test\nKV_REST_API_TOKEN=t\n');
  // Any store call fails the run: the credentials are a project's own store, which nothing reads.
  const preamble = `globalThis.fetch = () => { throw new Error('a store was asked'); };`;
  const added = people(dir, ['add'], { ...base, kind: 'studio' }, preamble);
  assert.equal(added.error, undefined);
  assert.equal(added.store, 'local');
});

test('in a studio folder, people are the studio’s own: a Client person is refused there before any store is opened', () => {
  const dir = project();
  writeFileSync(join(dir, 'studio.json'), '{}\n');
  const preamble = `globalThis.fetch = () => { throw new Error('a store was asked'); };`;
  const refused = people(dir, ['add'], base, preamble);
  assert.match(String(refused.error), /Client people belong to a client/);
  assert.match(String(refused.fix), /project link/);
  // A Studio person needs the studio listed on this machine, which a folder with no settings is not.
  const studio = people(dir, ['add'], { ...base, kind: 'studio' }, preamble);
  assert.match(String(studio.error), /not a studio's settings/);
});

test('people add --email keeps an address; people email <id> sets, changes and clears it, one of --email or --clear', () => {
  const dir = project();
  const added = people(dir, ['add'], { ...base, email: ' Rae@Acme.TEST ' });
  const person = added.person as { id: string; email: string | null };
  assert.equal(person.email, 'rae@acme.test');
  const changed = people(dir, ['email', person.id], { local: false, clear: false, email: 'rae@new.test' });
  assert.equal((changed.person as { email: string }).email, 'rae@new.test');
  // Another person here with that address is refused, the field named.
  const taken = people(dir, ['add'], { ...base, name: 'Oz', email: 'rae@new.test' });
  assert.match(String(taken.error), /already signs in with that address/);
  const cleared = people(dir, ['email', person.id], { local: false, clear: true });
  assert.equal((cleared.person as { email: string | null }).email, null);
  // Neither flag, or both, says what to give; no id names whom.
  for (const flags of [{ clear: false }, { clear: true, email: 'x@acme.test' }]) {
    const refused = people(dir, ['email', person.id], { local: false, ...flags });
    assert.match(String(refused.error), /Give an address or clear it/);
    assert.match(String(refused.fix), /--clear/);
  }
  assert.match(String(people(dir, ['email'], { local: false, clear: true }).error), /Name the person/);
  const listed = people(dir, ['list'], { local: false });
  assert.deepEqual(
    (listed.people as { name: string; email: string | null }[]).map((p) => [p.name, p.email]),
    [['Rae', null]],
  );
});

test('an unknown action names every action people has, email included', () => {
  const refused = people(project(), ['nope'], { local: false });
  assert.match(String(refused.error), /Unknown action nope/);
  assert.equal(refused.fix, 'list, add, link, sign-out, revoke, email, github or access');
});

test('--github gives a Studio person their GitHub username, by GitHub’s rule, and never a Client person', () => {
  const added = people(project(), ['add'], { ...base, kind: 'studio', github: 'max-example' });
  assert.equal((added.person as { github?: string }).github, 'max-example');
  assert.match(String(people(project(), ['add'], { ...base, kind: 'studio', github: '-max' }).error), /./);
  assert.match(String(people(project(), ['add'], { ...base, github: 'rae-example' }).error), /./);
});

test('people github changes a username in the studio folder alone: elsewhere it says where', () => {
  const out = people(project(), ['github', 'someone'], { github: 'max-example' });
  assert.match(String(out.error), /set in the studio folder, or with --studio/);
});
