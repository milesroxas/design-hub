// The chats the window has read, of every project: as the core tells them (whole when one changes
// shape, else row by row). One of a project's chats runs a turn at a time.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type Item, on, type Tabs, type Told, type View } from './api.ts';

/** What something sent to Claude from beside the chat goes with. */
export type Asked = Pick<View, 'running' | 'model' | 'effort'> & { id: string };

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

type Views = Readonly<Record<string, View>>;

export function useChats() {
  const [views, setViews] = useState<Views>({});
  const known = useRef(views);
  known.current = views;
  useEffect(
    () =>
      on('chat://told', (said) =>
        setViews((had) => {
          const view = had[said.chat];
          if (view) return { ...had, [said.chat]: changed(view, said) };
          return said.told === 'view' ? { ...had, [said.chat]: said.view } : had;
        }),
      ),
    [],
  );
  return {
    views,
    /** Have a chat be about this prototype from now on, or about none. */
    turnTo: useCallback(async (chat: string, slug: string | null) => {
      setViews((had) => (had[chat] ? { ...had, [chat]: { ...had[chat], about: slug } } : had));
      await call('chat_about', { chat, slug });
    }, []),
    /** What a project answered: its open chats, whole. */
    take: useCallback(
      (tabs: Tabs) =>
        setViews((had) => ({ ...had, ...Object.fromEntries(tabs.open.map((t) => [t.id, t.view])) })),
      [],
    ),
    /** Read a chat as it is kept, unless it is here already. */
    peek: useCallback(async (folder: string, chat: string) => {
      if (known.current[chat]) return;
      const view = await call('chat_peek', { folder, chat }).catch(() => null);
      if (view) setViews((had) => (had[chat] ? had : { ...had, [chat]: view }));
    }, []),
  };
}
export type Chats = ReturnType<typeof useChats>;
