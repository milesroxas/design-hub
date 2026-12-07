/// <reference types="node" />
// The macOS Keychain, through /usr/bin/security: where a Mac keeps its token
// for each studio it joined (M3), and, for the minutes between the two steps
// of `design-hub join`, the secret that collects it. Never a file, never an
// argument: a write sends the whole command over stdin to `security -i`, run
// with no shell, so the secret is in no process's arguments. `security -i`
// runs every line it reads as a command, so every value in the line is
// checked first: a token or secret against TOKEN, the account against the
// studio id's own rule, and the label is fixed text, never a name a site
// chose. Reading an item that is not there exits 44.
import { spawnSync } from 'node:child_process';
import { CliError } from './cli.ts';
import { STUDIO_ID } from './studios.ts';

/** How a command runs /usr/bin/security: its arguments, and what goes to its stdin. Tests give their own. */
export type Security = (args: string[], input?: string) => { status: number | null; stdout: string };

/**
 * /usr/bin/security, stopped after `within` ms: a locked login keychain can
 * hold a read until someone unlocks it, and the session hook must never wait
 * on that. Past the limit it stops as a Keychain that did not answer.
 */
export const securityWithin =
  (within: number): Security =>
  (args, input) => {
    const run = spawnSync('/usr/bin/security', args, { input, encoding: 'utf8', timeout: within });
    if ((run.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT')
      throw new CliError('The Keychain did not answer.', {
        fix: 'Unlock the login keychain in Keychain Access, then run this again.',
      });
    if (run.error)
      throw new CliError('This Mac has no Keychain to keep the token in.', {
        fix: 'Run design-hub join on a Mac.',
      });
    return { status: run.status, stdout: run.stdout ?? '' };
  };

/** The Keychain as commands use it: a minute is long enough for someone to unlock it. */
export const security: Security = securityWithin(60_000);

/** Where an item lives: the Mac's token for a studio, or the secret of a join still waiting. */
const ITEMS = {
  token: { service: 'design-hub', label: 'Design Hub' },
  pending: { service: 'design-hub-join', label: 'Design Hub join' },
} as const;
type Item = keyof typeof ITEMS;

/**
 * A token or a secret as the studio makes them: a letter, then base64url.
 * Nothing that could end a line or a word, and never a `-` first, which
 * `security` would read as an option after `-w`.
 */
export const TOKEN = /^[A-Za-z][A-Za-z0-9_-]{19,199}$/;
/** What `security` exits with when the item is not there. */
const NOT_FOUND = 44;

function checked(account: string, value?: string): void {
  if (!STUDIO_ID.test(account))
    throw new CliError('That is not a studio id; nothing was written to the Keychain.');
  if (value !== undefined && !TOKEN.test(value))
    throw new CliError('The studio sent a value that is not a token; nothing was written to the Keychain.');
}

/** Writes (or replaces, -U) one item, the command over stdin. */
export function writeItem(sec: Security, item: Item, account: string, value: string): void {
  checked(account, value);
  const { service, label } = ITEMS[item];
  const out = sec(['-i'], `add-generic-password -U -a ${account} -s ${service} -l "${label}" -w ${value}\n`);
  if (out.status !== 0)
    throw new CliError('The Keychain did not take the token.', {
      fix: 'Unlock the login keychain, then try again.',
    });
}

/** One item's value, or null when it is not there. */
export function readItem(sec: Security, item: Item, account: string): string | null {
  checked(account);
  const out = sec(['find-generic-password', '-a', account, '-s', ITEMS[item].service, '-w']);
  if (out.status === NOT_FOUND) return null;
  const value = out.stdout.trim();
  if (out.status !== 0 || !TOKEN.test(value))
    throw new CliError('The Keychain did not give the token.', {
      fix: 'Unlock the login keychain, then try again.',
    });
  return value;
}

/** Removes one item; one that is not there is no error. */
export function deleteItem(sec: Security, item: Item, account: string): void {
  checked(account);
  sec(['delete-generic-password', '-a', account, '-s', ITEMS[item].service]);
}
