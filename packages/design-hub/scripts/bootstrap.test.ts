import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// ROOT is fixed when paths.ts loads, so each run is a child process on a
// throwaway project and a throwaway registry; the machine's is never touched.
function ensurePortIn(dir: string, registry: string, harness: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    DESIGN_HUB_ROOT: dir,
    DESIGN_HUB_PORTS: registry,
    DESIGN_HUB_PORT: undefined,
    CONDUCTOR_PORT: undefined,
    ...harness,
  };
  const script = `import { ensurePort } from ${JSON.stringify(join(import.meta.dirname, 'bootstrap.ts'))};
process.stdout.write(JSON.stringify(ensurePort()));`;
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout) as { port: number; claimed: boolean; warnings: string[] };
}

const project = () => realpathSync(mkdtempSync(join(tmpdir(), 'ensure-port-')));
const claimsIn = (registry: string) => JSON.parse(readFileSync(registry, 'utf8')).claims;
const envIn = (dir: string) => readFileSync(join(dir, '.env'), 'utf8');

test('a fresh worktree claims a port on its first start, then keeps it', () => {
  const dir = project();
  const registry = join(project(), 'ports.json');
  const first = ensurePortIn(dir, registry);
  assert.equal(first.claimed, true);
  assert.equal(claimsIn(registry)[dir], first.port);
  assert.match(envIn(dir), new RegExp(`^PORT=${first.port}$`, 'm'));
  assert.deepEqual(ensurePortIn(dir, registry), { port: first.port, claimed: false, warnings: [] });
});

test("a .env copied from another checkout gives up that checkout's port", () => {
  const main = project();
  const copy = project();
  const registry = join(project(), 'ports.json');
  const { port } = ensurePortIn(main, registry);
  writeFileSync(join(copy, '.env'), envIn(main));
  const own = ensurePortIn(copy, registry);
  assert.notEqual(own.port, port);
  assert.equal(own.claimed, true);
  assert.match(own.warnings[0], /claimed by/);
  assert.equal(claimsIn(registry)[main], port);
});

test("a harness's port is used as given and never claimed or written", () => {
  const dir = project();
  const registry = join(project(), 'ports.json');
  assert.deepEqual(ensurePortIn(dir, registry, { DESIGN_HUB_PORT: '4987' }), {
    port: 4987,
    claimed: false,
    warnings: [],
  });
  assert.throws(() => readFileSync(registry), /ENOENT/);
  assert.throws(() => envIn(dir), /ENOENT/);
});

/** Runs bootstrap's main in a child on `dir`; stdout is its result or its error. */
function bootstrapIn(dir: string, flags: Record<string, unknown>) {
  const script = `import { main } from ${JSON.stringify(join(import.meta.dirname, 'bootstrap.ts'))};
try { process.stdout.write(JSON.stringify(await main({ flags: ${JSON.stringify(flags)}, positionals: [] }))); }
catch (error) { process.stdout.write(error.message); }`;
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: {
      ...process.env,
      DESIGN_HUB_ROOT: dir,
      DESIGN_HUB_PORTS: join(project(), 'ports.json'),
      DESIGN_HUB_PORT: undefined,
      CONDUCTOR_PORT: undefined,
    },
    encoding: 'utf8',
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test('bootstrap sets the project up on this machine and nothing else: no secret, no store, no account', () => {
  const dir = project();
  const result = JSON.parse(bootstrapIn(dir, { 'no-install': true }));
  assert.equal(result.install, 'skipped');
  assert.equal(result.typesafe, 'off');
  assert.deepEqual(Object.keys(result).sort(), ['install', 'node', 'port', 'typesafe', 'warnings']);
  assert.match(envIn(dir), new RegExp(`^PORT=${result.port}$`, 'm'));
  assert.doesNotMatch(envIn(dir), /GATE_SECRET|KV_REST/);
});

test('--typesafe-key-file reads the key from its file, and names the fix when it cannot', async () => {
  const { keyFromFile } = await import('./bootstrap.ts');
  const dir = project();
  const file = join(dir, 'key.txt');
  writeFileSync(file, '  ts_live_0123456789abcdef\n');
  assert.equal(keyFromFile(file), 'ts_live_0123456789abcdef');
  assert.equal(keyFromFile(undefined), undefined);
  assert.throws(() => keyFromFile(join(dir, 'missing.txt')), /could not be read/);
});

test('--typesafe-key-dialog takes the pasted key, and changes nothing when the box closes empty', async () => {
  const { keyFromDialog } = await import('./bootstrap.ts');
  assert.equal(
    keyFromDialog(undefined, () => 'never asked'),
    undefined,
  );
  assert.equal(
    keyFromDialog(true, () => 'ts_live_0123456789abcdef'),
    'ts_live_0123456789abcdef',
  );
  assert.throws(() => keyFromDialog(true, () => null), /closed without a key/);
  assert.throws(() => keyFromDialog(true, () => ''), /closed without a key/);
});
