/// <reference types="node" />
// `--copy` on the commands that print a sign-in link (people, client, studio):
// every link in the answer goes to this machine's clipboard and the JSON says
// "on the clipboard" in its place, so the agent that ran the command never
// reads it. An unused link signs in whoever opens it first; kept out of the
// agent's context, it cannot end up in a transcript, a log or a summary.
import { execFileSync } from 'node:child_process';

/** A sign-in link: `/invite/<token>`, on its host when it has one. */
const INVITE = /(?:https:\/\/[^\s"'<>]+)?\/invite\/[\w-]+/g;

export const ON_CLIPBOARD = 'on the clipboard';

export const COPY_FLAG = {
  type: 'boolean',
  description:
    'Put the sign-in link on this machine’s clipboard instead of printing it: the answer says “on the clipboard” where the link was, and copied: true. With no clipboard (a cloud container), the link is printed and copied: false.',
} as const;

type Exec = (command: string, args: string[], input: string) => void;

const CLIPBOARDS: Record<string, [string, string[]][]> = {
  darwin: [['pbcopy', []]],
  win32: [['clip', []]],
  linux: [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
  ],
};

const run: Exec = (command, args, input) => {
  execFileSync(command, args, { input, stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000 });
};

/** Writes the text with the first clipboard tool this platform has; false when none took it. */
export function writeClipboard(text: string, platform: string = process.platform, exec: Exec = run): boolean {
  for (const [command, args] of CLIPBOARDS[platform] ?? []) {
    try {
      exec(command, args, text);
      return true;
    } catch {}
  }
  return false;
}

function collect(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') for (const m of value.matchAll(INVITE)) into.add(m[0]);
  else if (Array.isArray(value)) for (const v of value) collect(v, into);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collect(v, into);
}

function hide(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(INVITE, ON_CLIPBOARD);
  if (Array.isArray(value)) return value.map(hide);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hide(v)]));
  return value;
}

/**
 * The answer with its sign-in links on the clipboard instead: one link a run
 * in practice, several joined a line each. An answer with no link is
 * returned as it is. When no clipboard takes them, the links stay printed and
 * copied is false, so the work is never lost.
 */
export function copyLinks<R extends Record<string, unknown>>(
  result: R,
  write: (text: string) => boolean = writeClipboard,
): R | (Record<string, unknown> & { copied: boolean }) {
  const links = new Set<string>();
  collect(result, links);
  if (!links.size) return result;
  if (!write([...links].join('\n')))
    return {
      ...result,
      copied: false,
      copyError: 'This machine has no clipboard, so the link is printed. Send it to its person only.',
    };
  return { ...(hide(result) as Record<string, unknown>), copied: true };
}
