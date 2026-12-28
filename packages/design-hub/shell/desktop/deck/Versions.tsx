// The presentation as it was: this Mac keeps a version every while as someone
// works, one at each publish, and one whenever the person asks. Going back to
// one is a change like any other, so Undo brings now back.
import { Button } from '@kit/ui';
import { useCallback, useEffect, useState } from 'react';
import { readDeck } from '../../../core/deck';
import type { DeckVersion } from '../../../core/desktop';
import { askApp } from './app';
import { Group } from './Fields';
import type { Editor } from './useEditor';

const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
function when(at: number): string {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return `${today ? 'Today' : date.toLocaleDateString(undefined, DAY)}, ${date.toLocaleTimeString(undefined, TIME)}`;
}

export function Versions({ editor, onClose }: { editor: Editor; onClose: () => void }) {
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
  return (
    <aside className="ed-panel sys" aria-label="Versions">
      <div className="ed-comments-head">
        <h2>Versions</h2>
        <Button
          kind="tertiary"
          size="sm"
          icon="x-close"
          iconSize={16}
          aria-label="Close the versions"
          onClick={onClose}
        />
      </div>
      <div className="ed-fields">
        <Group title="Now">
          <Button size="sm" label="Keep this version" onClick={() => void keep()} />
          <p className="ed-none" role="status">
            {said ?? 'One is also kept every ten minutes while you work.'}
          </p>
        </Group>
        {versions.length ? (
          <Group title="Go back to">
            <ul className="ed-list">
              {versions.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => void back(v)}>
                    {when(v.at)}
                  </button>
                </li>
              ))}
            </ul>
          </Group>
        ) : null}
      </div>
    </aside>
  );
}
