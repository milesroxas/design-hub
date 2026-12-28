// Where a button's ask (../core/asks.ts) goes: to the desktop app's chat, or
// onto the clipboard for the person to paste to Claude. A page in the app
// always asks the app. In a browser on a Mac the person picks once, and the
// choice is kept per browser and changed in Settings. Anywhere else, and on a
// page whose address is no studio's, it is the clipboard.
import { openDialog } from '@kit/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { type Ask, askLink, askText, checkAsk } from '../core/asks';

export type AskWith = 'app' | 'copy';

declare global {
  interface Window {
    /** Set by a desktop app that takes asks, in its own frames and windows, before the page runs. */
    __designHubAsks?: true;
  }
}

const inApp = () => window.__designHubAsks === true;
/** In another page's frame, as in an app too old to take asks, a link to the app goes nowhere. */
const framed = window.parent !== window;
const isMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0;
/** Whether this browser has a choice to make: it is on a Mac, where the app runs, and not in the app. */
export const canPickAsk = () => isMac && !framed && !inApp();

const KEY = 'design-hub:ask-with';
const listeners = new Set<() => void>();
let kept = readKept();

function readKept(): AskWith | null {
  try {
    const had = localStorage.getItem(KEY);
    return had === 'app' || had === 'copy' ? had : null;
  } catch {
    return null;
  }
}

export function setAskWith(next: AskWith) {
  kept = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not kept: it holds until the page closes.
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** What the person picked on this browser, or null before they have. */
export const useAskWith = () => useSyncExternalStore(subscribe, () => kept);

/** The first press: where asks go from now on, or null when the person closed the question. */
async function pick(): Promise<AskWith | null> {
  const picked = await openDialog({
    title: 'Where should Claude do this?',
    body: 'The Design Hub app for Mac opens with the request ready to send. Without the app, copy a prompt and paste it into Claude. You can change this in Settings.',
    actions: [
      { label: 'Copy a prompt', value: 'copy' },
      { label: 'Open the app', value: 'app', kind: 'primary' },
    ],
  });
  if (picked !== 'app' && picked !== 'copy') return null;
  setAskWith(picked);
  return picked;
}

const OPENED = 'design-hub:app-opened';
let opened = readOpened();

function readOpened(): boolean {
  try {
    return localStorage.getItem(OPENED) === 'yes';
  } catch {
    return false;
  }
}

/**
 * A page cannot see whether a link opened the app: with none on the Mac, or one too old for these links, the
 * browser may do nothing. So until it has opened once from this browser, the person is asked. True when they
 * want the prompt instead.
 */
async function wantsPrompt(): Promise<boolean> {
  if (inApp() || opened) return false;
  const said = await openDialog({
    title: 'Did the app open?',
    body: 'If nothing happened, this Mac has no Design Hub app, or one too old for this. Update the app and try again, or copy a prompt and paste it into Claude.',
    actions: [
      { label: 'Copy a prompt', value: 'copy' },
      { label: 'It opened', value: 'opened', kind: 'primary' },
    ],
  });
  if (said === 'opened') {
    opened = true;
    try {
      localStorage.setItem(OPENED, 'yes');
    } catch {
      // Not kept: it holds until the page closes.
    }
  }
  return said === 'copy';
}

/** Hands the ask to the app: to the window around this page, or by a link. False when neither can take it. */
function sendToApp(ask: Ask): boolean {
  if (inApp() && framed && checkAsk(ask)) {
    window.parent.postMessage({ dh: 'ask', ask }, '*');
    return true;
  }
  const link = askLink(ask);
  if (link) location.href = link;
  return link !== null;
}

/** Where a press goes, or null while the person has not picked. */
function wayOf(ask: Ask, picked: AskWith | null): AskWith | null {
  if (inApp()) return 'app';
  return isMac && !framed && askLink(ask) ? picked : 'copy';
}

const HINT: Record<AskWith | 'pick', string> = {
  app: 'Opens the request in the Design Hub app',
  copy: 'Copies a prompt to paste into Claude',
  pick: 'Opens the request in the Design Hub app, or copies a prompt',
};

/** How long a press says the app is opening. */
const OPENING_MS = 1600;

/** `by hand`: the clipboard is out of reach, so the prompt is shown to copy. */
export type Asked = 'no' | 'opening' | 'copied' | 'by hand';

/** A button's ask: how it stands, what a press does, and the press. With `revert`, copied goes back to no after that many ms. */
export function useAsk(ask: Ask, revert?: number) {
  const prompt = askText(ask);
  const way = wayOf(ask, useAskWith());
  const [copied, copy] = usePromptCopy(prompt, revert);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => setOpening(false), OPENING_MS);
    return () => clearTimeout(t);
  }, [opening]);
  const press = async () => {
    const to = way ?? (await pick());
    if (!to) return;
    if (to === 'app' && sendToApp(ask)) {
      setOpening(true);
      if (!(await wantsPrompt())) return;
      setAskWith('copy');
      setOpening(false);
    }
    await copy();
  };
  const stands = { no: 'no', yes: 'copied', 'by hand': 'by hand' } as const;
  const asked: Asked = opening ? 'opening' : stands[copied];
  return { asked, press, prompt, hint: HINT[way ?? 'pick'] };
}

/**
 * Copying a prompt: not yet, copied, or by hand where the clipboard is out of reach. With `revert`, copied goes
 * back to not yet after that many ms, for a control that can be pressed again.
 */
export function usePromptCopy(
  prompt: string,
  revert?: number,
): ['no' | 'yes' | 'by hand', () => Promise<void>] {
  const [copied, setCopied] = useState<'no' | 'yes' | 'by hand'>('no');
  useEffect(() => {
    if (copied !== 'yes' || !revert) return;
    const t = setTimeout(() => setCopied('no'), revert);
    return () => clearTimeout(t);
  }, [copied, revert]);
  // Through a promise, so a missing clipboard API lands in the same fallback as a refusal.
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(prompt))
      .then(
        () => setCopied('yes'),
        () => setCopied('by hand'),
      );
  return [copied, copy];
}
