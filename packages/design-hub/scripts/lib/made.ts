/// <reference types="node" />
// The files a command wrote, told to the desktop app when one of its chat's
// turns ran the command (core/desktop.ts).
import { appendFileSync } from 'node:fs';
import { MADE_ENV, type Made } from '../../core/desktop.ts';

/** What the agent that ran the command is told: the person has the files. */
export const SHOWN =
  'The person sees each file in the chat as a card, and a click opens it. Do not give them file paths.';

/** Tells the app of `made`: what to add to the command's answer, which is nothing outside the app. */
export function tellApp(made: Made[], env: NodeJS.ProcessEnv = process.env): { shown?: string } {
  const list = env[MADE_ENV];
  if (!list || made.length === 0) return {};
  try {
    // One write, so two commands at once never mix their lines.
    appendFileSync(list, made.map((m) => `${JSON.stringify(m)}\n`).join(''));
    return { shown: SHOWN };
  } catch {
    // The files are written: an app that cannot hear of them is no reason to fail.
    return {};
  }
}
