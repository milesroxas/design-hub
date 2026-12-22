/// <reference types="node" />
// A real cold export: the brand template's artboard to a PNG, in a throwaway
// project with an empty Vite cache, through the CLI as a project runs it.
// Skipped, saying why, on a machine without Chrome; `release-check` runs the
// same export and fails there instead, so a release never ships untried.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { PACKAGE } from '../server/paths.ts';
import { exportSmoke, findChrome, PIXEL, project, run, SLUG } from './lib/export-smoke.ts';
import { readPng } from './lib/png.ts';

const needs = {
  skip: findChrome() ? false : 'No Chrome, Chromium or Edge on this machine (set CHROME_PATH)',
  timeout: 200_000,
};

// What is left in the OS temp folder is asserted only for the smoke's own project, the one entry this
// run can be shown to own: Chrome's own entries carry no mark of the run that made them, and the
// user's Chrome or a second checkout's tests make the same names meanwhile.
test(
  'a cold design-hub export of one brand prototype writes its PNG and removes its project',
  needs,
  async () => {
    const result = await exportSmoke(join(PACKAGE, 'scripts', 'cli.ts'));
    assert.equal(result.ran, true);
    assert.ok(result.ran && !existsSync(result.root), 'the smoke’s project is removed');
    assert.ok(result.ran && result.files.some((f) => f.endsWith('.png')), JSON.stringify(result));
  },
);

// Four stories stand 7,680px tall under each other, past where the browser starts a lazy image by
// itself. Every one turns black once its window is narrower than the one the export opens.
const STORIES = `import { Artboard, Board } from '@kit/Artboard';
import { useEffect, useState } from 'react';
import pixel from './pixel.png';

const narrow = matchMedia('(max-width: 1000px)');

export default function Prototype() {
  const [swapped, setSwapped] = useState(false);
  useEffect(() => narrow.addEventListener('change', () => setSwapped(true)), []);
  return (
    <Board title="Stories">
      {['one', 'two', 'three', 'four'].map((name) => (
        <Artboard key={name} format="story" name={name}>
          <div style={{ height: 960, background: swapped ? '#000000' : '#0000ff' }} />
          <img src={pixel} alt="" loading="lazy" style={{ display: 'block', width: 1080, height: 960 }} />
        </Artboard>
      ))}
    </Board>
  );
}
`;

/** The files an export of the stories writes, read before the project goes. */
async function stories(...flags: string[]): Promise<Buffer[]> {
  const root = project();
  try {
    writeFileSync(join(root, 'prototypes', SLUG, 'pixel.png'), PIXEL);
    writeFileSync(join(root, 'prototypes', SLUG, 'index.tsx'), STORIES);
    const cli = join(PACKAGE, 'scripts', 'cli.ts');
    const { code, stdout, stderr } = await run(cli, root, ['export', SLUG, ...flags]);
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    return (JSON.parse(stdout).files as string[]).map((file) => readFileSync(join(root, file)));
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test('PNGs draw lazy images far down the page, each artboard as the page opened', needs, async () => {
  const pictures = (await stories()).map(readPng);
  assert.equal(pictures.length, 4);
  for (const png of pictures) {
    assert.deepEqual([png.width, png.height], [1080, 1920]);
    assert.equal(png.at(540, 100), '#0000ff');
    assert.notEqual(png.at(540, 1800), '#ffffff', 'the image is drawn');
  }
});

test('a PDF draws each artboard as the page opened, not as a small window has it', needs, async () => {
  const [pdf, ...more] = await stories('--as', 'pdf');
  assert.equal(more.length, 0);
  // Each part of a page is a deflated stream; a fill of a colour is `<r> <g> <b> rg` in it.
  const drawn = pdf
    .toString('latin1')
    .split(/stream\r?\n/)
    .map((part) => {
      try {
        return inflateSync(Buffer.from(part, 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    });
  assert.equal(drawn.filter((part) => /\b0 0 1 rg\b/.test(part)).length, 4);
});
