// Compares the hub's copy of Surface's design values with a Surface checkout. Run it before a release:
//   pnpm surface-check --surface /path/to/surface
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { surface } = parseArgs({ options: { surface: { type: 'string' } } }).values;
if (!surface) {
  console.error('pnpm surface-check --surface <a checkout of milesroxas/surface, on its latest main>');
  process.exit(2);
}

/** The names and values each block of a stylesheet sets. */
const blocks = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/\{([^{}]*)\}/g)]
    .map(([, block]) => new Map([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]])))
    .filter((block) => block.size > 0);

const source = join(surface, 'packages/design-system/src');
const [light, dark] = blocks(join(source, 'tokens.css'));
const phone = blocks(join(source, 'phone.css')).find((block) => block.has('--type-body'));
const [ourLight, ourPhone, ourDark] = blocks(
  join(import.meta.dirname, '../packages/design-hub/shell/surface.css'),
);
if (!light || !dark || !phone) throw new Error(`Surface's values are not where they were in ${source}`);

const drift = Object.entries({
  light: [light, ourLight],
  dark: [dark, ourDark],
  phone: [phone, ourPhone],
}).flatMap(([theme, [theirs, ours]]) =>
  [...new Set([...theirs.keys(), ...ours.keys()])]
    .filter((name) => theirs.get(name) !== ours.get(name))
    .map((name) => ({
      theme,
      name,
      surface: theirs.get(name) ?? null,
      hub: ours.get(name) ?? null,
    })),
);

const commit = execFileSync('git', ['-C', surface, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).trim();
console.log(JSON.stringify({ ok: drift.length === 0, surface: commit, drift }, null, 2));
process.exitCode = drift.length === 0 ? 0 : 1;
