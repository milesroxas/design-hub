/// <reference types="node" />
// A real picture of a prototype with an image far below the window that loads
// only when scrolled to: the browser never starts it by itself, so a page that
// waits for it as it is waits for ever. Skipped on a machine without Chrome.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACKAGE } from '../server/paths.ts';
import { findChrome, project, run, SLUG } from './lib/export-smoke.ts';

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const PAGE = `import pixel from './pixel.png';

export default function Prototype() {
  return (
    <main>
      <div style={{ height: 20000 }}>Top</div>
      <img src={pixel} alt="" loading="lazy" width={40} height={40} />
    </main>
  );
}
`;

test('a picture of a prototype with a lazy image below the window is taken', {
  skip: findChrome() ? false : 'No Chrome, Chromium or Edge on this machine (set CHROME_PATH)',
  timeout: 200_000,
}, async () => {
  const root = project();
  try {
    const dir = join(root, 'prototypes', SLUG);
    writeFileSync(join(dir, 'pixel.png'), Buffer.from(PIXEL, 'base64'));
    writeFileSync(join(dir, 'index.tsx'), PAGE);
    const { code, stdout, stderr } = await run(join(PACKAGE, 'scripts', 'cli.ts'), root, [
      'screenshot',
      SLUG,
    ]);
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    assert.equal(JSON.parse(stdout).file, join('.design-hub', 'shots', `${SLUG}.png`));
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
