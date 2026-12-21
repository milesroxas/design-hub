// The open project's chat, as the core tells it: whole when it changes shape, else row by row.

import { useEffect, useReducer } from 'react';
import { type Item, on, type Told, type View } from './api.ts';

function apply(view: View, told: Told): View {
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

export function useChat(start: View): View {
  const [view, tell] = useReducer(apply, start);
  useEffect(() => on('chat://told', tell), []);
  return view;
}
