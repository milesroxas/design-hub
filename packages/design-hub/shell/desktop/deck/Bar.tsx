// The editor's one bar: the file and what goes on the slide at its start, how
// the deck is looked at and where it goes at its end. The app's own bar above it
// has the title.
import { Button, type MenuEntry, Segmented, useMenu } from '@kit/ui';
import { useState } from 'react';
import { type DeckData, stylesOf } from '../../../core/deck';
import { Ask } from './Ask';
import { askApp } from './app';
import { styleLabel } from './Fields';
import { GlyphButton, PlayGlyph, TurnGlyph } from './glyphs';
import { addGrid, addMedia, addPrototype, addShape } from './make';
import type { Tokens } from './tokens';
import type { Editor, Saved, View } from './useEditor';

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

type FileProps = { editor: Editor; onBeside: (beside: Beside) => void; onPreview: () => void };

function FileMenu({ editor, onBeside, onPreview }: FileProps) {
  const { prototype, title } = editor;
  const [asking, setAsking] = useState<Asking>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const duplicate = async () => {
    const done = await askApp({ do: 'duplicate', prototype });
    if (done.ok) void askApp({ do: 'open', prototype: String(done.prototype) });
    else setFailed(done.error);
  };
  const items: MenuEntry[] = [
    { label: 'Presentation settings', icon: 'settings-02', onClick: () => onBeside('settings') },
    { label: 'Versions', icon: 'clock', onClick: () => onBeside('versions') },
    { label: 'Preview', icon: 'expand-01', onClick: onPreview },
    '-',
    { label: 'Rename', icon: 'edit-02', onClick: () => setAsking('rename') },
    { label: 'Duplicate', icon: 'copy-01', onClick: () => void duplicate() },
    '-',
    { label: 'Delete', icon: 'trash-01', danger: true, onClick: () => setAsking('remove') },
  ];
  const menu = useMenu({ items, className: 'sys', label: 'File', align: 'start' });
  const close = () => setAsking(null);
  return (
    <>
      <Button kind="tertiary" size="sm" label="File" {...menu.triggerProps} />
      {menu.menu}
      {failed ? <p className="ed-saved">{failed}</p> : null}
      {asking === 'rename' ? (
        <Ask
          title="Rename this presentation"
          field={{ label: 'Title', value: title }}
          yes="Rename"
          onClose={close}
          onYes={(to) => askApp({ do: 'rename', prototype, title: to })}
        />
      ) : null}
      {asking === 'remove' ? (
        <Ask
          title={`Delete “${title}”?`}
          words="Its slides, notes and media leave this project. A copy stays on this Mac, in Design Hub’s own folder. What was already shared stays online until the next share."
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

function useMediaMenu(editor: Editor, onFailed: (why: string | null) => void) {
  const { prototype } = editor;
  const pick = async () => {
    onFailed(null);
    const done = await askApp({ do: 'pick', prototype });
    if (!done.ok) onFailed([done.error, done.fix].filter(Boolean).join(' '));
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
  return useMenu({
    className: 'sys',
    label: 'Media',
    align: 'start',
    items: [
      { label: 'Picture or video from this Mac', icon: 'upload-01', onClick: () => void pick() },
      ...(files.length ? [{ heading: 'In this presentation' }, ...files] : []),
      ...(live.length ? [{ heading: 'Prototypes' }, ...live] : []),
    ],
  });
}

const sizeNote = (deck: DeckData, name: string) => `${stylesOf(deck)[name].size}px`;

type InsertProps = {
  editor: Editor;
  tokens: Tokens;
  placing: string | null;
  onPlacing: (style: string | null) => void;
  /** Why the last file did not go on a slide. */
  refused: string | null;
  onRefused: (why: string | null) => void;
};

function Insert({ editor, tokens, placing, onPlacing, refused, onRefused }: InsertProps) {
  const { deck } = editor;
  const media = useMediaMenu(editor, onRefused);
  const text = useMenu({
    className: 'sys',
    label: 'Text',
    align: 'start',
    items: Object.keys(stylesOf(deck)).map((name) => ({
      label: styleLabel(name),
      value: name,
      desc: sizeNote(deck, name),
    })),
    onSelect: (style) => onPlacing(style ?? null),
  });
  const fill = tokens.colors.find((t) => t.name === '--bg-tertiary')?.name ?? tokens.colors[0]?.name;
  const shapes = useMenu({
    className: 'sys',
    label: 'Shapes and grids',
    align: 'start',
    items: [
      { label: 'Rectangle', disabled: !fill, onClick: () => addShape(editor, 'rectangle', fill) },
      { label: 'Ellipse', disabled: !fill, onClick: () => addShape(editor, 'ellipse', fill) },
      { label: 'Grid of three', icon: 'grid-01', onClick: () => addGrid(editor) },
    ],
  });
  return (
    <>
      <Button kind="tertiary" size="sm" label="Media" {...media.triggerProps} />
      <Button kind="tertiary" size="sm" label="Text" aria-pressed={placing !== null} {...text.triggerProps} />
      <Button kind="tertiary" size="sm" label="Shape" {...shapes.triggerProps} />
      <p className="ed-hint" role="status">
        {refused ?? (placing ? `Click the slide to place ${placing} text. Esc to stop.` : '')}
      </p>
      {media.menu}
      {text.menu}
      {shapes.menu}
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
  return (
    <header className="ed-bar sys">
      <h1 className="sr-only">{editor.title}</h1>
      <div className="ed-bar-start">
        <FileMenu editor={editor} onBeside={onBeside} onPreview={onPreview} />
        <Turns editor={editor} />
        <i className="ed-line" />
        <Insert {...insert} />
      </div>
      <div className="ed-bar-end">
        <SavedState editor={editor} />
        <Segmented label="Edit as" options={VIEWS} value={view} onChange={onView} />
        <i className="ed-line" />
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
