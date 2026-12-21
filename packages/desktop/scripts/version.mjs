#!/usr/bin/env node
// The app's version, which four files carry: package.json, tauri.conf.json and the two crates.
//
//   node scripts/version.mjs            prints it, and fails when the files disagree
//   node scripts/version.mjs 0.2.0      sets it in all four, and in Cargo.lock
//   node scripts/version.mjs --notes    prints the version's entry in CHANGELOG.md, and fails without one
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const json = /^(\s*"version": ")([^"]+)(")/m;
const toml = /^(version = ")([^"]+)(")/m;
const FILES = [
  ['package.json', json],
  ['src-tauri/tauri.conf.json', json],
  ['src-tauri/Cargo.toml', toml],
  ['src-tauri/crates/core/Cargo.toml', toml],
];

const read = (file) => readFileSync(here + file, 'utf8');
const fail = (message) => {
  console.error(`version: ${message}`);
  process.exit(1);
};

/** The one version every file names. */
function current() {
  const found = FILES.map(([file, at]) => [file, read(file).match(at)?.[2]]);
  const versions = new Set(found.map(([, version]) => version));
  if (versions.size !== 1 || versions.has(undefined)) {
    fail(`the files disagree: ${found.map(([file, version]) => `${file} ${version ?? 'none'}`).join(', ')}`);
  }
  return found[0][1];
}

/** A version's entry in the changelog: the lines under its `## <version>` heading. */
function entry(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim() || null;
}

const arg = process.argv[2];
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!arg) {
    console.log(current());
  } else if (arg === '--notes') {
    const version = current();
    console.log(
      entry(read('CHANGELOG.md'), version) ?? fail(`CHANGELOG.md has no entry under "## ${version}"`),
    );
  } else if (/^\d+\.\d+\.\d+$/.test(arg)) {
    for (const [file, at] of FILES) writeFileSync(here + file, read(file).replace(at, `$1${arg}$3`));
    execFileSync(
      'cargo',
      ['update', '--workspace', '--offline', '--manifest-path', `${here}src-tauri/Cargo.toml`],
      {
        stdio: 'inherit',
      },
    );
    console.log(current());
  } else {
    fail(`"${arg}" is no version: three numbers, as in 0.2.0`);
  }
}
