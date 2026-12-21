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
