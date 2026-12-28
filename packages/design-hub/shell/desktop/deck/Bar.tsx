// The editor's two bars. The top one is the deck: its title and what can be
// done with the whole of it. The one under it is what goes on the slide.
import { Button, Chevron, type MenuEntry, useMenu } from '@kit/ui';
import { useState } from 'react';
import { type DeckData, stylesOf } from '../../../core/deck';
import { align, type Edge } from '../../../core/deck-edit';
import { Ask } from './Ask';
import { askApp } from './app';
import { styleLabel } from './Fields';
import { AlignGlyph } from './glyphs';
import { addGrid, addMedia, addPrototype, addShape } from './make';
import type { Tokens } from './tokens';
import type { Editor, Saved, View } from './useEditor';
import { Versions } from './Versions';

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

function TitleMenu({ editor, onSettings }: { editor: Editor; onSettings: () => void }) {
  const { prototype, title } = editor;
  const [asking, setAsking] = useState<Asking>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const duplicate = async () => {
    const done = await askApp({ do: 'duplicate', prototype });
    if (done.ok) void askApp({ do: 'open', prototype: String(done.prototype) });
    else setFailed(done.error);
  };
  const items: MenuEntry[] = [
    { label: 'Presentation settings', icon: 'settings-02', onClick: onSettings },
    '-',
    { label: 'Rename', icon: 'edit-02', onClick: () => setAsking('rename') },
    { label: 'Duplicate', icon: 'copy-01', onClick: () => void duplicate() },
    '-',
    { label: 'Delete', icon: 'trash-01', danger: true, onClick: () => setAsking('remove') },
  ];
  const menu = useMenu({ items, className: 'sys', label: 'Presentation', align: 'start' });
  const close = () => setAsking(null);
  return (
    <>
      <button type="button" className="ed-title" {...menu.triggerProps}>
        <h1>{title}</h1>
        <Chevron />
      </button>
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

export type Beside = 'panel' | 'comments' | 'settings';

export function TopBar({
  editor,
  view,
  onView,
  beside,
  onBeside,
  onShare,
  onPreview,
  onPresent,
}: {
  editor: Editor;
  view: View;
  onView: (view: View) => void;
  beside: Beside;
  onBeside: (beside: Beside) => void;
  onShare: () => void;
  onPreview: () => void;
  onPresent: () => void;
}) {
  return (
    <header className="ed-bar sys">
      <TitleMenu editor={editor} onSettings={() => onBeside('settings')} />
      <div className="ed-bar-end">
        <SavedState editor={editor} />
        <Versions editor={editor} />
        <Button
          kind="tertiary"
          size="sm"
          label="Docs"
          aria-pressed={view === 'docs'}
          onClick={() => onView(view === 'docs' ? 'canvas' : 'docs')}
        />
        <Button
          kind="tertiary"
          size="sm"
          label="Comments"
          aria-pressed={beside === 'comments'}
          onClick={() => onBeside(beside === 'comments' ? 'panel' : 'comments')}
        />
        <Button kind="tertiary" size="sm" label="Share" onClick={onShare} />
        <Button size="sm" label="Preview" onClick={onPreview} />
        <Button size="sm" kind="primary" label="Present" onClick={onPresent} />
      </div>
    </header>
  );
}

const EDGES: { edge: Edge; label: string }[] = [
  { edge: 'left', label: 'Align left' },
  { edge: 'center', label: 'Align centre' },
  { edge: 'right', label: 'Align right' },
  { edge: 'top', label: 'Align top' },
  { edge: 'middle', label: 'Align middle' },
  { edge: 'bottom', label: 'Align bottom' },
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

type ToolsProps = {
  editor: Editor;
  tokens: Tokens;
  placing: string | null;
  onPlacing: (style: string | null) => void;
  /** Why the last file did not go on a slide. */
  refused: string | null;
  onRefused: (why: string | null) => void;
};

export function Toolbar({ editor, tokens, placing, onPlacing, refused, onRefused }: ToolsProps) {
  const { deck, slide, elements, undo, redo } = editor;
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
    <div className="ed-tools sys" role="toolbar" aria-label="Add and arrange">
      <Button kind="tertiary" size="sm" label="Undo" disabled={!undo} onClick={undo ?? undefined} />
      <Button kind="tertiary" size="sm" label="Redo" disabled={!redo} onClick={redo ?? undefined} />
      <i className="ed-line" />
      <Button kind="tertiary" size="sm" label="Media" {...media.triggerProps} />
      <Button kind="tertiary" size="sm" label="Text" aria-pressed={placing !== null} {...text.triggerProps} />
      <Button kind="tertiary" size="sm" label="Shape" {...shapes.triggerProps} />
      <i className="ed-line" />
      {EDGES.map(({ edge, label }) => (
        <button
          key={edge}
          type="button"
          className="btn btn-tertiary btn-sm btn-icon"
          aria-label={label}
          title={label}
          disabled={!elements.length}
          onClick={() =>
            editor.change((doc) =>
              align(
                doc,
                slide.id,
                elements.map((e) => e.id),
                edge,
              ),
            )
          }
        >
          <AlignGlyph edge={edge} />
        </button>
      ))}
      <p className="ed-hint" role="status">
        {refused ?? (placing ? `Click the slide to place ${placing} text. Esc to stop.` : '')}
      </p>
      {media.menu}
      {text.menu}
      {shapes.menu}
    </div>
  );
}
