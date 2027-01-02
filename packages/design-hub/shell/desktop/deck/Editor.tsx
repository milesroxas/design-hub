// A deck's page as its editor, in the desktop app's window and in dev alone:
// the slides, the slide being edited, and its properties. The app has the chat
// beside it. Everything the person sees of the editor is here, so the window
// around it can change without it.
import { pinAppearance } from '@kit/prefs';
import { Button } from '@kit/ui';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { slideHash } from '../../../core/deck';
import { removeParts } from '../../../core/deck-edit';
import { askApp, onHeard } from './app';
import { Bar, type Beside } from './Bar';
import { Canvas, copySelected } from './Canvas';
import { Comments } from './Comments';
import { Docs } from './Docs';
import { Edge } from './Edge';
import { addMedia } from './make';
import { Panel } from './Panel';
import { onPresenting } from './present';
import { Settings, type SettingsProps } from './Settings';
import { Share } from './Share';
import { Strip } from './Strip';
import { useTokens } from './tokens';
import { useAtMost, useWhole } from './useAtMost';
import { type Editor as Edited, type Loaded, useEditor, useLoaded, type View } from './useEditor';
import { useEditorKeys } from './useEditorKeys';
import { Versions } from './Versions';
import { fitted, SIZES, type Side as Sided, type Widths } from './widths';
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

/** The deck as people will see it, over the editor. Its comments are the editor's. */
function Preview({ editor, onClose }: { editor: Edited; onClose: () => void }) {
  return (
    <div className="ed-preview">
      <div className="ed-bar sys">
        <p>Preview: what people see when it is shared</p>
        <Button size="sm" label="Back to editing" onClick={onClose} />
      </div>
      <iframe title="Preview" src={`/${editor.prototype}/?embed#/${editor.slide.id}`} allow="fullscreen" />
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

/** What the app says without being asked: files dropped on the window, and a name taken off the chat's selection. */
function useHeard(editor: Edited) {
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
  return { refused, setRefused };
}

/** Under this width the slides down the side leave the canvas too little: beside the chat, or in a small window. */
const SMALL = 1100;

/** Whether the slides show. In a small editor they are away until asked for, and go again once one is opened. */
function useStrip(slide: string) {
  const size = useAtMost(SMALL) ? 'small' : 'large';
  const [open, setOpen] = useState({ small: false, large: true });
  // biome-ignore lint/correctness/useExhaustiveDependencies: another slide is what closes it
  useEffect(() => setOpen((had) => ({ ...had, small: false })), [slide]);
  return [open[size], (to: boolean) => setOpen((had) => ({ ...had, [size]: to }))] as const;
}

/**
 * How the person has the editor, which is no part of the deck. The app forgets what a page stores once it
 * quits, so the project's server keeps it.
 */
function useView(prototype: string, { beside: { view } }: Loaded, strip: boolean) {
  const [grid, setGrid] = useState(view.grid ?? true);
  const [kept, setKept] = useState<Widths>({
    slides: view.slides ?? SIZES.slides.first,
    panel: view.panel ?? SIZES.panel.first,
  });
  const over = useAtMost(SMALL);
  const { at, most } = fitted(kept, useWhole(), strip && !over);
  return {
    grid,
    toggleGrid: () => {
      setGrid(!grid);
      void askApp({ do: 'view', prototype, grid: !grid });
    },
    widths: {
      at,
      of: (side: Sided) => ({
        side,
        width: at[side],
        room: most[side],
        onWidth: (width: number) => {
          setKept((had) => ({ ...had, [side]: width }));
          void askApp({ do: 'view', prototype, [side]: width });
        },
      }),
    },
  };
}

function Fold({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <div className="ed-fold sys">
      <Button
        kind="tertiary"
        size="sm"
        icon={open ? 'chevron-left-double' : 'chevron-right-double'}
        iconSize={16}
        aria-label={open ? 'Hide the slides' : 'Show the slides'}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      />
    </div>
  );
}

type CenterProps = {
  editor: Edited;
  view: View;
  grid: boolean;
  commenting: boolean;
  placing: string | null;
  onPlaced: () => void;
};

function Center({ editor, view, grid, commenting, placing, onPlaced }: CenterProps) {
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <main className="ed-center">
      {view === 'docs' ? (
        <Docs editor={editor} />
      ) : (
        <>
          <Canvas
            editor={editor}
            grid={grid}
            commenting={commenting}
            placing={placing}
            onPlaced={onPlaced}
            typing={typing}
            onType={setTyping}
          />
          <Notes editor={editor} />
        </>
      )}
    </main>
  );
}

/** The right side, one at a time. */
function Side({ beside, ...settings }: SettingsProps & { beside: Beside }) {
  const { editor, tokens } = settings;
  if (beside === 'versions') return <Versions editor={editor} onClose={settings.onClose} />;
  return beside === 'settings' ? <Settings {...settings} /> : <Panel editor={editor} tokens={tokens} />;
}

/** What lies over the whole editor, one at a time. */
type Over = 'preview' | 'share' | null;

function OverAll({ editor, over, onClose }: { editor: Edited; over: Over; onClose: () => void }) {
  if (over === 'share') return <Share editor={editor} onClose={onClose} />;
  return over === 'preview' ? <Preview editor={editor} onClose={onClose} /> : null;
}

/** Whether comments are being left. They are pinned to the slide, with nothing on it selected; `start` makes way for them. */
function useCommenting({ select }: Edited, start: () => void) {
  const [commenting, setCommenting] = useState(false);
  const starts = useRef(start);
  starts.current = start;
  const onCommenting = useCallback(
    (on: boolean) => {
      setCommenting(on);
      if (!on) return;
      select([]);
      starts.current();
    },
    [select],
  );
  return { commenting, onCommenting };
}

type WorkspaceProps = { prototype: string; feature: string; loaded: Loaded; read: () => Promise<void> };

function Workspace({ prototype, feature, loaded, read }: WorkspaceProps) {
  const editor = useEditor(prototype, loaded, read);
  const tokens = useTokens();
  const [view, setView] = useState<View>('canvas');
  const [beside, setBeside] = useState<Beside>('panel');
  const [strip, setStrip] = useStrip(editor.slide.id);
  const { grid, toggleGrid, widths } = useView(prototype, loaded, strip);
  const [over, setOver] = useState<Over>(null);
  const [placing, setPlacing] = useState<string | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { commenting, onCommenting } = useCommenting(editor, () => {
    setView('canvas');
    setPlacing(null);
  });
  useEditorKeys(editor, {
    off: over !== null,
    escape: () => (placing ? setPlacing(null) : editor.select([])),
    remove: () => editor.selected.length && editor.change((doc) => removeParts(doc, editor.selected)),
    copy: () => copySelected(editor),
    grid: toggleGrid,
  });
  const { refused, setRefused } = useHeard(editor);
  const present = usePresent(editor);

  return (
    <div className="ed" style={{ '--slides': widths.at.slides, '--panel': widths.at.panel } as CSSProperties}>
      <Bar
        editor={editor}
        tokens={tokens}
        view={view}
        onView={setView}
        onBeside={setBeside}
        onSlot={setSlot}
        onShare={() => setOver('share')}
        onPreview={() => setOver('preview')}
        onPresent={() => void present()}
        placing={placing}
        onPlacing={setPlacing}
        refused={refused}
        onRefused={setRefused}
      />
      <div className="ed-main">
        {strip ? <Strip editor={editor} /> : null}
        <Fold open={strip} onOpen={setStrip} />
        <Center
          editor={editor}
          view={view}
          grid={grid}
          commenting={commenting}
          placing={placing}
          onPlaced={() => setPlacing(null)}
        />
        <Side
          beside={beside}
          editor={editor}
          tokens={tokens}
          grid={grid}
          onGrid={toggleGrid}
          onClose={() => setBeside('panel')}
        />
        {strip ? (
          <Edge {...widths.of('slides')} label="Resize the slides" onClose={() => setStrip(false)} />
        ) : null}
        <Edge {...widths.of('panel')} label="Resize the panel" />
      </div>
      <Comments editor={editor} feature={feature} slot={slot} onMode={onCommenting} />
      <OverAll editor={editor} over={over} onClose={() => setOver(null)} />
    </div>
  );
}

export function Editor({ prototype, feature }: { prototype: string; feature: string }) {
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
  if (good) return <Workspace prototype={prototype} feature={feature} loaded={good} read={read} />;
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
