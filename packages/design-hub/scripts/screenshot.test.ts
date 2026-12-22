/// <reference types="node" />
// Real pictures of a prototype, taken as a project takes them and looked at
// by colour. Skipped on a machine without Chrome.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACKAGE } from '../server/paths.ts';
import { findChrome, PIXEL, project, run, SLUG } from './lib/export-smoke.ts';
import { type Pixels, readPng } from './lib/png.ts';

const chrome = {
  skip: findChrome() ? false : 'No Chrome, Chromium or Edge on this machine (set CHROME_PATH)',
  timeout: 200_000,
};

/** A picture of a prototype made of `files`, with what the command said of it. */
async function shot(
  files: Record<string, string | Buffer>,
  flags: string[],
): Promise<{ said: Record<string, unknown>; png: Pixels }> {
  const root = project();
  try {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(root, 'prototypes', SLUG, name), text);
    const { code, stdout, stderr } = await run(join(PACKAGE, 'scripts', 'cli.ts'), root, [
      'screenshot',
      SLUG,
      ...flags,
    ]);
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    const said = JSON.parse(stdout);
    assert.equal(said.file, join('.design-hub', 'shots', `${SLUG}.png`));
    return { said, png: readPng(readFileSync(join(root, said.file))) };
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// The browser never starts an image far below the window by itself, so a page
// that waits for it as it is waits for ever.
const TALL = `import pixel from './pixel.png';

export default function Prototype() {
  return (
    <main>
      <div style={{ height: 20000 }}>Top</div>
      <img src={pixel} alt="" loading="lazy" width={40} height={40} />
    </main>
  );
}
`;

test('a picture of a prototype with a lazy image below the window is taken', chrome, async () => {
  const { said, png } = await shot({ 'pixel.png': PIXEL, 'index.tsx': TALL }, []);
  assert.deepEqual([said.width, said.height, said.page], [1280, 800, undefined]);
  assert.deepEqual([png.width, png.height], [1280, 800]);
});

test('a page too tall for a full picture is cut, and its height said', chrome, async () => {
  const { said, png } = await shot({ 'pixel.png': PIXEL, 'index.tsx': TALL }, ['--full']);
  assert.equal(said.height, 8000);
  assert.ok((said.page as number) > 20_000, String(said.page));
  assert.equal(png.height, 8000);
});

test('a denser picture is the same page with more pixels, up to the tallest one', chrome, async () => {
  const { said, png } = await shot({ 'pixel.png': PIXEL, 'index.tsx': TALL }, [
    '--full',
    '--width=390',
    '--height=844',
    '--scale=2',
  ]);
  assert.deepEqual([said.width, said.height, said.scale], [390, 8000, 2]);
  assert.ok((said.page as number) > 20_000, String(said.page));
  assert.deepEqual([png.width, png.height], [780, 16_000]);
});

const LANDING = `import { useEffect, useRef, useState } from 'react';
import './landing.css';

const phone = matchMedia('(max-width: 700px)');

function Reveal() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true));
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className="reveal" data-seen={seen || undefined} />;
}

export default function Prototype() {
  const [swapped, setSwapped] = useState(false);
  useEffect(() => {
    const swap = () => setSwapped(true);
    phone.addEventListener('change', swap);
    return () => phone.removeEventListener('change', swap);
  }, []);
  return (
    <main>
      <section className="hero" />
      <section className="small" />
      <section className="script" data-swapped={swapped || undefined} />
      <section className="entrance" />
      <div className="gap" />
      <Reveal />
      <div className="bar" />
    </main>
  );
}
`;

const LANDING_CSS = `body { margin: 0; }
.hero { height: 100vh; background: #ff0000; }
.small { height: 50svh; background: #00ff00; }
.script { height: 100px; background: #0000ff; }
.script[data-swapped] { background: #000000; }
.entrance { height: 100px; background: #ff00ff; animation: enter 600ms both; }
@keyframes enter { from { opacity: 0; } }
@media (max-width: 700px) { .entrance { display: none; } }
.gap { height: 1000px; }
.reveal { height: 100px; background: #00ffff; opacity: 0; transition: opacity 600ms; }
.reveal[data-seen] { opacity: 1; }
.bar { position: fixed; bottom: 0; right: 0; width: 100px; height: 50px; background: #ffff00; }
`;

test(
  'a full picture is the page in its own window: nothing stretched, started again or missing',
  chrome,
  async () => {
    const { said, png } = await shot({ 'index.tsx': LANDING, 'landing.css': LANDING_CSS }, [
      '--full',
      '--width=1000',
      '--height=600',
    ]);
    assert.deepEqual([said.width, said.height, said.page], [1000, 2200, undefined]);
    assert.deepEqual([png.width, png.height], [1000, 2200]);
    const at = (y: number) => png.at(500, y);
    assert.deepEqual([at(0), at(599)], ['#ff0000', '#ff0000'], 'the hero is as tall as the window');
    assert.deepEqual([at(600), at(899)], ['#00ff00', '#00ff00'], 'so is a part of it, in svh');
    assert.equal(at(950), '#0000ff', 'the page never answers another window size');
    assert.equal(at(1050), '#ff00ff', 'an entrance that ended does not start again');
    assert.equal(at(2150), '#00ffff', 'what appears when scrolled to has appeared');
    assert.equal(png.at(950, 599), '#ffff00', 'a bar at the foot of the window stays there');
  },
);
