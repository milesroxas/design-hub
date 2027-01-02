// The line to the website's canvas page, which runs in a frame on another origin.
import type { Ask, Asks, FromSite, ToSite } from '../../core/composer/protocol.ts';

type Waiting = { resolve: (value: any) => void; reject: (error: Error) => void };
type Link = { frame: Window; origin: string };

let link: Link | null = null;
let ticket = 0;
const waiting = new Map<number, Waiting>();

/** Connects to the frame and hands over what it says; returns the way to hang up. */
export function connect(frame: Window, origin: string, hear: (message: FromSite) => void): () => void {
  const own = { frame, origin };
  link = own;
  const onMessage = (e: MessageEvent<FromSite>) => {
    if (e.origin !== origin || e.source !== frame) return;
    if (e.data.type !== 'answer') return hear(e.data);
    const asked = waiting.get(e.data.ticket);
    waiting.delete(e.data.ticket);
    if (e.data.error === undefined) asked?.resolve(e.data.value);
    else asked?.reject(new Error(e.data.error));
  };
  addEventListener('message', onMessage);
  return () => {
    removeEventListener('message', onMessage);
    if (link === own) link = null;
    // The page that was asked is gone, and its answers with it.
    for (const { reject } of waiting.values()) reject(new Error('The website’s page was closed.'));
    waiting.clear();
  };
}

export const tell = (message: ToSite) => link?.frame.postMessage(message, link.origin);

export function ask<K extends Ask>(what: K, details: Asks[K]['ask']): Promise<Asks[K]['answer']> {
  ticket += 1;
  const mine = ticket;
  return new Promise((resolve, reject) => {
    if (!link) return reject(new Error('The website is not connected.'));
    waiting.set(mine, { resolve, reject });
    tell({ type: 'ask', ticket: mine, what, with: details } as ToSite);
  });
}
