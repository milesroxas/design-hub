/// <reference types="node" />
// What the desktop app does to one prototype (core/desktop.ts,
// PROTOTYPE_PATH): its status, in its README; who sees it in the studio; and
// the studio's comments on it. The last two are this package's own commands,
// which reach the studio as the person this Mac works as. Asked by the app
// alone (vite/desktop.ts checks its token). Dev only.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { restated, STATUSES } from '../core/catalog.ts';
import type { DeckDone, PrototypeDo } from '../core/desktop.ts';
import { isPrototypeSlug } from '../core/prototype.ts';
import { command, DeckRefused, refused } from './deck.ts';

/** The day it is where the person is, as a README writes it. */
function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

function setStatus(root: string, { prototype, status }: Extract<PrototypeDo, { do: 'status' }>): DeckDone {
  const file = join(root, 'prototypes', prototype, 'README.md');
  const next = existsSync(file) ? restated(readFileSync(file, 'utf8'), status, today()) : null;
  if (next === null) throw new DeckRefused('Its README.md has no status to change. Ask Claude to fix it.');
  writeFileSync(file, next);
  return { ok: true };
}

const isOneOf = (all: readonly string[], v: unknown) => all.includes(v as string);
const isRequest = (v: unknown) => typeof v === 'object' && v !== null && 'op' in v;

const FITS: Record<PrototypeDo['do'], (ask: Record<string, unknown>) => boolean> = {
  status: (ask) => isOneOf(STATUSES, ask.status),
  audience: (ask) => ask.for === undefined || isOneOf(['internal', 'client'], ask.for),
  review: (ask) => isRequest(ask.request),
};

/** What a request asks to have done, or null when it is nothing the app asks. */
export function readPrototypeDo(body: string): PrototypeDo | null {
  let ask: Record<string, unknown> | null = null;
  try {
    ask = JSON.parse(body);
  } catch {
    // Not a request.
  }
  if (typeof ask !== 'object' || ask === null || !isPrototypeSlug(ask.prototype)) return null;
  const fits = Object.hasOwn(FITS, String(ask.do)) && FITS[ask.do as PrototypeDo['do']](ask);
  return fits ? (ask as unknown as PrototypeDo) : null;
}

/** Does it, or says in words why not. */
export async function doPrototype(root: string, ask: PrototypeDo, run = command): Promise<DeckDone> {
  try {
    if (ask.do === 'status') return setStatus(root, ask);
    if (ask.do === 'review') return await run(root, ['review', `--request=${JSON.stringify(ask.request)}`]);
    return await run(root, ['audience', ask.prototype, ...(ask.for ? ['--for', ask.for] : [])]);
  } catch (error) {
    return refused(error);
  }
}
