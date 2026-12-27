// The presentation as it was: this Mac keeps a version every while as someone
// works, one at each publish, and one whenever the person asks. Going back to
// one is a change like any other, so Undo brings now back.
import { Button, type MenuEntry, useMenu } from '@kit/ui';
import { useCallback, useEffect, useState } from 'react';
import { readDeck } from '../../../core/deck';
import type { DeckVersion } from '../../../core/desktop';
import { askApp } from './app';
import type { Editor } from './useEditor';

const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
function when(at: number): string {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return `${today ? 'Today' : date.toLocaleDateString(undefined, DAY)}, ${date.toLocaleTimeString(undefined, TIME)}`;
}

export function Versions({ editor }: { editor: Editor }) {
  const { prototype, save, change } = editor;
  const [versions, setVersions] = useState<DeckVersion[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const read = useCallback(async () => {
    const done = await askApp({ do: 'versions', prototype });
    if (done.ok) setVersions(done.versions as DeckVersion[]);
  }, [prototype]);
  useEffect(() => void read(), [read]);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 6000);
    return () => clearTimeout(timer);
  }, [said]);

  const keep = async () => {
    await save();
    const done = await askApp({ do: 'keep', prototype });
    setSaid(done.ok ? 'Version kept.' : done.error);
    void read();
  };
  const back = async ({ id, at }: DeckVersion) => {
    // Now is kept first, for someone who comes back to it after the editor closed.
    await save();
    await askApp({ do: 'keep', prototype });
    const done = await askApp({ do: 'version', prototype, id });
    const was = done.ok ? readDeck(done.deck) : null;
    if (done.ok && was && 'deck' in was) {
      change(() => ({ deck: was.deck, notes: done.notes as Record<string, string> }));
      setSaid(`Back to ${when(at)}. Undo returns to now.`);
    } else setSaid('That version can no longer be opened.');
    void read();
  };
  const items: MenuEntry[] = [
    { label: 'Keep this version', icon: 'plus', onClick: () => void keep() },
    ...(versions.length ? [{ heading: 'Go back to' }] : []),
    ...versions.map((v) => ({ label: when(v.at), onClick: () => void back(v) })),
  ];
  const menu = useMenu({ items, className: 'sys ed-versions', label: 'Versions', align: 'end' });
  // One kept as the person worked is in the list by the time it opens.
  const { onClick, ...trigger } = menu.triggerProps;
  return (
    <>
      {said ? (
        <p className="ed-saved" role="status">
          {said}
        </p>
      ) : null}
      <Button
        kind="tertiary"
        size="sm"
        label="Versions"
        {...trigger}
        onClick={(e) => {
          void read();
          onClick?.(e);
        }}
      />
      {menu.menu}
    </>
  );
}
