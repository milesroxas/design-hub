/// <reference types="node" />
// A page of the hub in headless Chrome: the browser on this machine, a hub to
// open it from, and the wait until the page says it is ready. `design-hub
// export` and `design-hub screenshot` share it.
import { existsSync, realpathSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'vite';
import { DESKTOP_PATH, type DesktopAnswer } from '../../core/desktop.ts';
import { chromeCandidates } from '../../core/export.ts';
import { devPort, readEnv } from '../../server/env.ts';
import { ROOT } from '../../server/paths.ts';
import { hubConfig } from '../../vite/plugin.ts';
import { type Browser, launch, within } from './cdp.ts';
import { CliError } from './cli.ts';

const READY_TIMEOUT_MS = 30_000;
const POLL_MS = 150;
const SERVER_CLOSE_MS = 5_000;
const ASK_MS = 1_500;

export type Hub = { origin: string; close: () => Promise<void> };

function findChrome(): string {
  const found = chromeCandidates(process.platform, process.env).find((p) => existsSync(p));
  if (!found)
    throw new CliError('No Chrome, Chromium or Edge found to render the page.', {
      fix: 'Install Google Chrome, or set CHROME_PATH to a Chromium-based browser.',
    });
  return found;
}

/** The hub on a free port, for this one command. */
export async function startHub(): Promise<Hub> {
  const config = hubConfig({ root: ROOT }, 'build');
  const server = await createServer({
    ...config,
    logLevel: 'error',
    // One page, read once: no file watcher, no hot reload, so nothing outlives the command.
    server: { ...config.server, port: 0, strictPort: false, hmr: false, open: false, watch: null, ws: false },
  });
  await server.listen();
  const address = server.httpServer?.address() as AddressInfo | null | undefined;
  if (!address) throw new CliError('The hub did not start.');
  return {
    origin: `http://localhost:${address.port}`,
    close: async () => {
      await within(server.close(), SERVER_CLOSE_MS);
    },
  };
}

/** The project's own dev server when it runs and is this version's, or a hub of our own. */
export async function runningHub(api: number): Promise<Hub> {
  const origin = `http://localhost:${devPort(readEnv(ROOT))}`;
  try {
    const response = await fetch(origin + DESKTOP_PATH, { signal: AbortSignal.timeout(ASK_MS) });
    const answer = (await response.json()) as DesktopAnswer;
    if (answer.api === api && realpathSync(answer.root) === realpathSync(ROOT))
      return { origin, close: async () => undefined };
  } catch {
    // Nothing there, or another project's.
  }
  return startHub();
}

export async function evaluate<T>(browser: Browser, expression: string): Promise<T> {
  const { result } = await browser.send<{ result: { value: T } }>('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  return result.value;
}

/** Waits for the page to set `data-<name>="1"` on <html>. */
export async function waitReady(browser: Browser, name: string, fix: string): Promise<void> {
  const until = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < until) {
    if (await evaluate<boolean>(browser, `document.documentElement.dataset.${name} === '1'`)) return;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new CliError('The prototype never finished loading.', { errors: browser.errors.slice(0, 5), fix });
}

/** How fast motion runs on a held page: whatever starts then ends in the same frame. */
const AT_ONCE = 1000;

/**
 * Keeps a page that is ready as it is, for good: it no longer answers a window
 * that changes size under it, as Chrome's does for a picture past the window
 * and for print. Its scripts would swap in another size's layout, and an
 * entrance would start again. So they stop, and motion that starts ends at once.
 */
export async function hold(browser: Browser): Promise<void> {
  await browser.send('Emulation.setScriptExecutionDisabled', { value: true });
  await browser.send('Animation.setPlaybackRate', { playbackRate: AT_ONCE });
}

/**
 * The page as a PNG: its window, or `area` of it in the page's own pixels,
 * which may reach past the window and leaves the window its size. An area holds
 * the page first: Chrome lays it out in a 1px window and back to draw it.
 */
export async function picture(
  browser: Browser,
  area?: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  if (area) await hold(browser);
  const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    ...(area && {
      clip: { x: area.x, y: area.y, width: area.width, height: area.height, scale: 1 },
      captureBeyondViewport: true,
    }),
  });
  return Buffer.from(data, 'base64');
}

/** Runs `work` in a fresh browser on a hub, and closes both whatever happens. */
export async function inBrowser<T>(
  open: () => Promise<Hub>,
  work: (browser: Browser, origin: string) => Promise<T>,
): Promise<T> {
  const chrome = findChrome();
  const hub = await open();
  let browser: Browser | undefined;
  try {
    browser = await launch(chrome);
    return await work(browser, hub.origin);
  } finally {
    await browser?.close();
    await hub.close();
  }
}

/** Refuses a dial state that is no JSON object by panel. */
export function checkDials(dials: string | undefined): void {
  if (!dials) return;
  try {
    const read: unknown = JSON.parse(dials);
    if (typeof read === 'object' && read !== null && !Array.isArray(read)) return;
  } catch {
    // Said below.
  }
  throw new CliError('--dials takes JSON by panel name.', { example: '{"Review":{"fixtures":"longest"}}' });
}
