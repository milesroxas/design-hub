// A deck's page as its editor, in the desktop app's window and in dev alone:
// the slides, the slide being edited, and its properties. The app has the chat
// beside it. Everything the person sees of the editor is here, so the window
// around it can change without it.
import { pinAppearance } from '@kit/prefs';
import { Button } from '@kit/ui';
import { useCallback, useEffect, useState } from 'react';
import { slideHash } from '../../../core/deck';
import { removeParts } from '../../../core/deck-edit';
import { askApp, onHeard } from './app';
import { type Beside, Toolbar, TopBar } from './Bar';
import { Canvas, copySelected } from './Canvas';
import { Comments } from './Comments';
import { Docs } from './Docs';
import { addMedia } from './make';
import { Panel } from './Panel';
import { onPresenting } from './present';
import { Share } from './Share';
import { Strip } from './Strip';
import { useTokens } from './tokens';
import { type Editor as Edited, type Loaded, useEditor, useLoaded, type View } from './useEditor';
import { useEditorKeys } from './useEditorKeys';
import './editor.css';

function Notes({ editor }: { editor: Edited }) {
  const { doc, slide } = editor;
  return (
    <label className="ed-notes sys">
      Speaker notes
      <textarea
        value={doc.notes[slide.id] ?? ''}
        placeholder="Only you see these. They are never shared."
        onChange={(e) => editor.note(e.target.value)}
      />
    </label>
  );
}

/** The deck as people will see it, over the editor, comments and all. */
function Preview({ editor, onClose }: { editor: Edited; onClose: () => void }) {
  return (
    <div className="ed-preview">
      <div className="ed-bar sys">
        <p>Preview: what people see when it is shared</p>
        <Button size="sm" label="Back to editing" onClick={onClose} />
      </div>
      <iframe title="Preview" src={`/${editor.prototype}/#/${editor.slide.id}`} allow="fullscreen" />
    </div>
  );
}

/** Gives the presentation from the open slide. The editor is at the slide it ended on. */
function usePresent({ prototype, slide, open, save }: Edited) {
  useEffect(() => {
    let at: string | null = null;
    return onPresenting(prototype, (said) => {
      if (said.at !== null) {
        at = said.at;
        return;
      }
      void askApp({ do: 'present-end', prototype });
      if (at) open(at.replace(/^#\//, ''));
      at = null;
    });
  }, [prototype, open]);
  return async () => {
    await save();
    void askApp({ do: 'present', prototype, at: slideHash(slide.id) });
  };
}

type WorkspaceProps = { prototype: string; loaded: Loaded; read: () => Promise<void> };

function Workspace({ prototype, loaded, read }: WorkspaceProps) {
  const editor = useEditor(prototype, loaded, read);
  const tokens = useTokens();
  const [view, setView] = useState<View>('canvas');
  const [beside, setBeside] = useState<Beside>('panel');
  const [strip, setStrip] = useState(true);
  const [preview, setPreview] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  useEditorKeys(editor, {
    off: preview || sharing,
    escape: () => (placing ? setPlacing(null) : editor.select([])),
    remove: () => editor.selected.length && editor.change((doc) => removeParts(doc, editor.selected)),
    copy: () => copySelected(editor),
  });
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(
    () =>
      onHeard({
        added: (names) => void addMedia(editor, names),
        refused: setRefused,
        unpick: (at) => editor.select(editor.selected.filter((_, i) => i !== at)),
      }),
    [editor],
  );
  const present = usePresent(editor);
  const onType = useCallback((id: string | null) => setTyping(id), []);

  return (
    <div className="ed" data-strip={strip || undefined}>
      <TopBar
        editor={editor}
        view={view}
        onView={setView}
        beside={beside}
        onBeside={setBeside}
        onShare={() => setSharing(true)}
        onPreview={() => setPreview(true)}
        onPresent={() => void present()}
      />
      <Toolbar
        editor={editor}
        tokens={tokens}
        placing={placing}
        onPlacing={setPlacing}
        refused={refused}
        onRefused={setRefused}
      />
      <div className="ed-main">
        {strip ? <Strip editor={editor} /> : null}
        <div className="ed-fold sys">
          <Button
            kind="tertiary"
            size="sm"
            icon={strip ? 'chevron-left-double' : 'chevron-right-double'}
            iconSize={16}
            aria-label={strip ? 'Hide the slides' : 'Show the slides'}
            aria-expanded={strip}
            onClick={() => setStrip(!strip)}
          />
        </div>
        <main className="ed-center">
          {view === 'docs' ? (
            <Docs editor={editor} />
          ) : (
            <>
              <Canvas
                editor={editor}
                placing={placing}
                onPlaced={() => setPlacing(null)}
                typing={typing}
                onType={onType}
              />
              <Notes editor={editor} />
            </>
          )}
        </main>
        {beside === 'comments' ? <Comments editor={editor} /> : <Panel editor={editor} tokens={tokens} />}
      </div>
      {sharing ? <Share editor={editor} onClose={() => setSharing(false)} /> : null}
      {preview ? <Preview editor={editor} onClose={() => setPreview(false)} /> : null}
    </div>
  );
}

export function Editor({ prototype }: { prototype: string }) {
  const { loaded, read } = useLoaded(prototype);
  // The last deck that read: one half-written on disk keeps it on screen.
  const [good, setGood] = useState<Loaded | null>(null);
  useEffect(() => {
    if (loaded && 'doc' in loaded) setGood(loaded);
  }, [loaded]);
  // A deck has one look, and it is edited in it.
  useEffect(() => {
    pinAppearance('light');
    return () => pinAppearance(null);
  }, []);
  useEffect(() => {
    document.title = `${good?.beside.title ?? prototype} · Editor`;
  }, [good, prototype]);
  if (good) return <Workspace prototype={prototype} loaded={good} read={read} />;
  if (!loaded || !('problems' in loaded)) return null;
  return (
    <main className="ed-problems sys">
      <h1>This presentation can’t be opened yet</h1>
      <p>Ask Claude to fix these in its deck.json:</p>
      <ul>
        {loaded.problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </main>
  );
}
