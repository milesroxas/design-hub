// The open project's chats: the ones in tabs, as the core tells them (whole when one changes
// shape, else row by row), and the one that shows. One of them runs a turn at a time.

import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { type ChatTold, call, type Item, on, type Past, type Tabs, type Told, type View } from './api.ts';

/** The chat that shows, by its id. */
export type OpenChat = View & { id: string };

function changed(view: View, told: Told): View {
  if (told.told === 'view') return told.view;
  let items = view.items;
  for (const change of told.changes) {
    if (change.change === 'item') {
      const at = items.findIndex((i) => i.id === change.item.id);
      items = at < 0 ? [...items, change.item] : items.with(at, change.item);
    } else if (change.change === 'delta') {
      items = items.map(
        (i): Item => (i.id === change.id && 'text' in i ? { ...i, text: i.text + change.text } : i),
      );
    } else {
      items = items.filter((i) => i.id !== change.id);
    }
  }
  return { ...view, items };
}

const apply = (tabs: Tabs, said: Tabs | ChatTold): Tabs =>
  'chat' in said
    ? {
        ...tabs,
        open: tabs.open.map((t) => (t.id === said.chat ? { ...t, view: changed(t.view, said) } : t)),
      }
    : said;

export function useChats(start: Tabs) {
  const [tabs, tell] = useReducer(apply, start);
  const [past, setPast] = useState<Past[]>([]);
  useEffect(() => on('chat://told', tell), []);

  // The history is every chat in no tab, so it changes as the tabs do.
  const ids = tabs.open.map((t) => t.id).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the tabs change
  useEffect(() => {
    call('chat_history').then(setPast);
  }, [ids]);

  const shown = tabs.open.find((t) => t.id === tabs.active) ?? tabs.open[0];
  const chat = useMemo((): OpenChat => ({ ...shown.view, id: shown.id }), [shown]);
  return {
    open: tabs.open,
    /** The chats in no tab, newest first. */
    past,
    chat,
    /** Whether Claude works in any of them. */
    running: tabs.open.some((t) => t.view.running),
    /** Show one, from its tab or from the history. */
    show: useCallback(async (id: string) => tell(await call('chat_show', { chat: id })), []),
    close: useCallback(async (id: string) => tell(await call('chat_close', { chat: id })), []),
    /** A new chat; answers its id. */
    start: useCallback(async () => {
      const next = await call('chat_new');
      tell(next);
      return next.active;
    }, []),
  };
}
export type Chats = ReturnType<typeof useChats>;
