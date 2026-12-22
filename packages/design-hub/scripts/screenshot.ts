#!/usr/bin/env node
/// <reference types="node" />
// `design-hub screenshot <slug>`: a prototype as a person sees it, as one PNG
// an agent can read. The hub's own parts are hidden, and the picture waits for
// fonts, images and entrance motion. The desktop app's `screenshot` tool runs
// it with the variant, size and dials of an artboard.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { DESKTOP_API } from '../core/desktop.ts';
import { shotUrl, TALLEST_SHOT } from '../core/export.ts';
import { PROTOTYPES, ROOT, STATE_DIR } from '../server/paths.ts';
import { type Args, CliError, type CommandSpec } from './lib/cli.ts';
import { checkDials, evaluate, inBrowser, picture, runningHub, waitReady } from './lib/page.ts';

/** Past this, the tallest picture has more pixels a side than Chrome draws (16384). */
const DENSEST = 2;

export const spec = {
  name: 'screenshot',
  summary: 'Write a picture of a prototype to a PNG, at one size, variant and dial state.',
  positionals: [{ name: 'prototype', description: 'The prototype folder, e.g. sample-list', required: true }],
  flags: {
    variant: { type: 'number', description: 'The variant to show, counted from 1. Default: the first.' },
    path: {
      type: 'string',
      description:
        "A page inside the prototype, as its address has it after /<prototype>/, e.g. '?v=2#/items/4'. Default: how it opens.",
    },
    width: { type: 'number', default: 1280, description: "The window's width in px, 200 to 4000." },
    height: { type: 'number', default: 800, description: "The window's height in px, 200 to 4000." },
    full: {
      type: 'boolean',
      description: `The whole page, not the window alone, as it is once scrolled through and back at its top. Up to ${TALLEST_SHOT}px.`,
    },
    scale: {
      type: 'number',
      default: 1,
      description: `Pixel density, 1 to ${DENSEST}: 1 for one PNG pixel to each px, ${DENSEST} for a picture that is sharp on a Retina screen.`,
    },
    theme: { type: 'string', choices: ['light', 'dark'], description: 'The theme. Default: light.' },
    dials: {
      type: 'string',
      description: 'The dial state, as JSON by panel: {"Review":{"fixtures":"longest"}}.',
    },
    out: {
      type: 'string',
      description: 'The file to write. Default: .design-hub/shots/<prototype>.png, which git ignores.',
    },
  },
  output:
    '{ ok, file, width, height, scale, page?, errors? }: width and height are in px, and the PNG has scale times as many pixels a side; page is the full height of a page too tall for the picture, errors what it threw while it loaded.',
} as const satisfies CommandSpec;

type Flags = Args<typeof spec>['flags'];

function check(slug: string, flags: Flags): void {
  if (!existsSync(join(PROTOTYPES, slug, 'index.tsx'))) throw new CliError(`No prototype called ${slug}.`);
  for (const side of ['width', 'height'] as const)
    if (!(flags[side] >= 200 && flags[side] <= 4000)) throw new CliError(`--${side} takes 200 to 4000.`);
  if (!(flags.scale >= 1 && flags.scale <= DENSEST)) throw new CliError(`--scale takes 1 to ${DENSEST}.`);
  if (flags.variant !== undefined && !(Number.isInteger(flags.variant) && flags.variant > 0))
    throw new CliError('--variant is a whole number from 1.');
  checkDials(flags.dials);
}

export async function main({ positionals: [slug], flags }: Args<typeof spec>) {
  check(slug, flags);
  const { width, height, scale } = flags;
  const file = resolve(ROOT, flags.out ?? join(STATE_DIR, 'shots', `${slug}.png`));
  return inBrowser(
    () => runningHub(DESKTOP_API),
    async (browser, origin) => {
      await browser.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile: false,
      });
      await browser.send('Page.navigate', { url: shotUrl(origin, slug, flags) });
      await waitReady(
        browser,
        'shotReady',
        'Open the prototype in the browser and fix what its console says.',
      );
      // The window keeps its size: made as tall as the page, it would stretch
      // every part that is as tall as the window. A page is never shorter than it.
      const page = flags.full
        ? await evaluate<number>(browser, 'document.scrollingElement.scrollHeight')
        : height;
      const tall = Math.min(page, TALLEST_SHOT);
      const png = await picture(browser, tall > height ? { x: 0, y: 0, width, height: tall } : undefined);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, png);
      const errors = browser.errors.slice(0, 5);
      const inside = relative(ROOT, file);
      return {
        file: inside.startsWith('..') ? file : inside,
        width,
        height: tall,
        scale,
        ...(page > tall ? { page } : {}),
        ...(errors.length > 0 ? { errors } : {}),
      };
    },
  );
}
