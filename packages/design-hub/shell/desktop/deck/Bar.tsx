// The editor's one bar: the file and what goes on the slide at its start, how
// the deck is looked at and where it goes at its end. The app's own bar above it
// has the title.
import { Button, type MenuEntry, Segmented, useMenu } from '@kit/ui';
import { useState } from 'react';
import { stylesOf } from '../../../core/deck';
import { Ask } from './Ask';
import { askApp } from './app';
import { styleLabel } from './Fields';
import { GlyphButton, PlayGlyph, TurnGlyph } from './glyphs';
import { addGrid, addMedia, addPrototype, addShape } from './make';
import type { Tokens } from './tokens';
import { useAtMost } from './useAtMost';
import type { Editor, Saved, View } from './useEditor';

/** The widths under which the bar's parts fold: the insert menus into one, then the view into the File menu. */
const ROOM = { insert: 640, view: 540 };

const SAVED: Record<Saved['state'], string> = { saved: 'Saved', saving: 'Saving…', failed: 'Not saved' };

function SavedState({ editor }: { editor: Editor }) {
  const { saved, fromOutside, undo } = editor;
  if (fromOutside && undo)
    return (
      <p className="ed-saved" role="status">
        Changed outside the editor.
        <button type="button" onClick={undo}>
          Bring mine back
        </button>
      </p>
    );
  return (
    <p className="ed-saved" role="status" data-state={saved.state}>
      {SAVED[saved.state]}
      {saved.state === 'failed' ? (
        <button type="button" onClick={() => void editor.save()} title={saved.why}>
          Try again
        </button>
      ) : null}
    </p>
  );
}

/** Renaming and deleting ask first, in a dialog of their own. */
type Asking = 'rename' | 'remove' | null;

type FileProps = {
  editor: Editor;
  view: View;
  onView: (view: View) => void;
  onBeside: (beside: Beside) => void;
  onPreview: () => void;
};

function FileMenu({ editor, view, onView, onBeside, onPreview }: FileProps) {
  const { prototype, title } = editor;
  const [asking, setAsking] = useState<Asking>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const duplicate = async () => {
    const done = await askApp({ do: 'duplicate', prototype });
    if (done.ok) void askApp({ do: 'open', prototype: String(done.prototype) });
    else setFailed(done.error);
  };
  const other = VIEWS.find((v) => v.value !== view) ?? VIEWS[0];
  const views: MenuEntry[] = useAtMost(ROOM.view)
    ? [{ label: `Show the ${other.label.toLowerCase()}`, onClick: () => onView(other.value) }, '-']
    : [];
  const items: MenuEntry[] = [
    ...views,
    { label: 'Presentation settings', icon: 'settings-02', onClick: () => onBeside('settings') },
    { label: 'Versions', icon: 'clock', onClick: () => onBeside('versions') },
    { label: 'Preview', icon: 'expand-01', onClick: onPreview },
    '-',
    { label: 'Rename', icon: 'edit-02', onClick: () => setAsking('rename') },
    { label: 'Duplicate', icon: 'copy-01', onClick: () => void duplicate() },
    '-',
    { label: 'Delete', icon: 'trash-01', danger: true, onClick: () => setAsking('remove') },
  ];
  const close = () => setAsking(null);
  return (
    <>
      <BarMenu label="File" items={items} />
      {failed ? <p className="ed-saved">{failed}</p> : null}
      {asking === 'rename' ? (
        <Ask
          title="Rename presentation"
          field={{ label: 'Title', value: title }}
          yes="Rename"
          onClose={close}
          onYes={(to) => askApp({ do: 'rename', prototype, title: to })}
        />
      ) : null}
      {asking === 'remove' ? (
        <Ask
          title={`Delete “${title}”?`}
          words="This deletes its slides, notes and media from the project. A backup stays on this Mac. If you published it, people can still open it until you publish this project again."
          yes="Delete"
          danger
          onClose={close}
          onYes={async () => {
            const done = await askApp({ do: 'remove', prototype });
            if (done.ok) void askApp({ do: 'open', prototype: null });
            return done;
          }}
        />
      ) : null}
    </>
  );
}

export type Beside = 'panel' | 'comments' | 'settings' | 'versions';

const VIEWS: { value: View; label: string }[] = [
  { value: 'canvas', label: 'Slides' },
  { value: 'docs', label: 'Outline' },
];

type InsertProps = {
  editor: Editor;
  tokens: Tokens;
  placing: string | null;
  onPlacing: (style: string | null) => void;
  /** Why the last file did not go on a slide. */
  refused: string | null;
  onRefused: (why: string | null) => void;
};

function mediaItems({ editor, onRefused }: InsertProps): MenuEntry[] {
  const { prototype } = editor;
  const pick = async () => {
    onRefused(null);
    const done = await askApp({ do: 'pick', prototype });
    if (!done.ok) onRefused([done.error, done.fix].filter(Boolean).join(' '));
    else if (Array.isArray(done.names)) void addMedia(editor, done.names as string[]);
  };
  const files: MenuEntry[] = editor.media.map((name) => ({
    label: name,
    onClick: () => void addMedia(editor, [name]),
  }));
  const live: MenuEntry[] = editor.prototypes.map((p) => ({
    label: p.title,
    icon: 'cube-01',
    onClick: () => addPrototype(editor, { prototype: p.slug, title: p.title }),
  }));
  return [
    { label: 'Picture or video from this Mac', icon: 'upload-01', onClick: () => void pick() },
    ...(files.length ? [{ heading: 'In this presentation' }, ...files] : []),
    ...(live.length ? [{ heading: 'Prototypes' }, ...live] : []),
  ];
}

const textItems = ({ editor, onPlacing }: InsertProps): MenuEntry[] =>
  Object.entries(stylesOf(editor.deck)).map(([name, { size }]) => ({
    label: styleLabel(name),
    desc: `${size}px`,
    onClick: () => onPlacing(name),
  }));

function shapeItems({ editor, tokens }: InsertProps): MenuEntry[] {
  const fill = tokens.colors.find((t) => t.name === '--bg-tertiary')?.name ?? tokens.colors[0]?.name;
  return [
    { label: 'Rectangle', disabled: !fill, onClick: () => addShape(editor, 'rectangle', fill) },
    { label: 'Ellipse', disabled: !fill, onClick: () => addShape(editor, 'ellipse', fill) },
    { label: 'Grid of three', icon: 'grid-01', onClick: () => addGrid(editor) },
  ];
}

type BarMenuProps = { label: string; items: MenuEntry[]; pressed?: boolean };

function BarMenu({ label, items, pressed }: BarMenuProps) {
  const menu = useMenu({ className: 'sys ed-menu', label, align: 'start', items });
  return (
    <>
      <Button kind="tertiary" size="sm" label={label} aria-pressed={pressed} {...menu.triggerProps} />
      {menu.menu}
    </>
  );
}

/** Media, text and shapes, each a menu of its own, or one menu where the bar has no room for three. */
function Insert(props: InsertProps) {
  const { placing, refused } = props;
  const one = useAtMost(ROOM.insert);
  const [media, text, shapes] = [mediaItems(props), textItems(props), shapeItems(props)];
  const all = [...media, { heading: 'Text' }, ...text, { heading: 'Shapes' }, ...shapes];
  return (
    <>
      {one ? (
        <BarMenu label="Insert" items={all} pressed={placing !== null} />
      ) : (
        <>
          <BarMenu label="Media" items={media} />
          <BarMenu label="Text" items={text} pressed={placing !== null} />
          <BarMenu label="Shape" items={shapes} />
        </>
      )}
      <p className="ed-hint" role="status">
        {refused ?? (placing ? `Click the slide to place ${placing} text. Esc to stop.` : '')}
      </p>
    </>
  );
}

function Turns({ editor }: { editor: Editor }) {
  const { undo, redo } = editor;
  return (
    <>
      <GlyphButton label="Undo" disabled={!undo} onClick={undo ?? undefined}>
        <TurnGlyph to="back" />
      </GlyphButton>
      <GlyphButton label="Redo" disabled={!redo} onClick={redo ?? undefined}>
        <TurnGlyph to="on" />
      </GlyphButton>
    </>
  );
}

type BarProps = InsertProps & {
  view: View;
  onView: (view: View) => void;
  beside: Beside;
  onBeside: (beside: Beside) => void;
  onShare: () => void;
  onPreview: () => void;
  onPresent: () => void;
};

export function Bar({ view, onView, beside, onBeside, onShare, onPreview, onPresent, ...insert }: BarProps) {
  const { editor } = insert;
  const viewShows = !useAtMost(ROOM.view);
  return (
    <header className="ed-bar sys">
      <h1 className="sr-only">{editor.title}</h1>
      <div className="ed-bar-start">
        <FileMenu editor={editor} view={view} onView={onView} onBeside={onBeside} onPreview={onPreview} />
        <Turns editor={editor} />
        <i className="ed-line" />
        <Insert {...insert} />
      </div>
      <div className="ed-bar-end">
        <SavedState editor={editor} />
        {viewShows ? (
          <>
            <Segmented label="Edit as" options={VIEWS} value={view} onChange={onView} />
            <i className="ed-line" />
          </>
        ) : null}
        <Button
          kind="tertiary"
          size="sm"
          icon="message-text-square-01"
          iconSize={16}
          aria-label="Comments"
          title="Comments"
          aria-pressed={beside === 'comments'}
          onClick={() => onBeside(beside === 'comments' ? 'panel' : 'comments')}
        />
        <Button size="sm" label="Share" onClick={onShare} />
        <GlyphButton kind="primary" label="Present" onClick={onPresent}>
          <PlayGlyph />
        </GlyphButton>
      </div>
    </header>
  );
}
