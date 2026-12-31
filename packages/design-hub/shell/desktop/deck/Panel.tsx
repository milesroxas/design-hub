// The right panel: how the selected element looks, what it holds and where it
// is. With nothing selected they are about the slide.
import { Button } from '@kit/ui';
import { type ReactNode, useId, useState } from 'react';
import {
  type GridPart,
  type ImagePart,
  type Part,
  type Place,
  type PrototypePart,
  type ShapePart,
  type SlideElement,
  stylesOf,
  type TextPart,
  type VideoPart,
} from '../../../core/deck';
import {
  align,
  alignText,
  type Edge,
  findPart,
  type Layer,
  layer,
  patchPart,
  patchSlide,
  removeParts,
} from '../../../core/deck-edit';
import { copySelected } from './Canvas';
import { Choice, ColorField, Group, NumberField, styleLabel, TextField } from './Fields';
import { AlignGlyph, GlyphButton } from './glyphs';
import { shownPlace } from './shown';
import type { Tokens } from './tokens';
import type { Editor } from './useEditor';

type Set<P> = (patch: Partial<P>, key?: string) => void;
/** `set` is a method, so one table holds the fields of every kind of element. */
type Shown<P> = { part: P; set(patch: Partial<P>, key?: string): void; editor: Editor; tokens: Tokens };

const own = <T,>(value: T, usual: T) => (value === usual ? undefined : value);

function TextLook({ part, set, editor, tokens }: Shown<TextPart>) {
  const styles = stylesOf(editor.deck);
  // None for text in a grid, which stays in its cell.
  const element = editor.elements.find((e) => e.id === part.id);
  return (
    <Group title="Text">
      <Choice
        label="Style"
        value={part.style}
        options={Object.entries(styles).map(([name, s]) => ({
          value: name,
          label: `${styleLabel(name)}, ${s.size}`,
        }))}
        onChange={(style) => set({ style })}
      />
      <Choice
        label="Align"
        value={part.align ?? 'left'}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'center', label: 'Centre' },
          { value: 'right', label: 'Right' },
        ]}
        onChange={(align) =>
          element
            ? editor.change((doc) => alignText(doc, element, shownPlace(editor, element), align))
            : set({ align: own(align, 'left') })
        }
      />
      <Choice
        label="List"
        value={part.list ?? 'none'}
        options={[
          { value: 'none', label: 'No list' },
          { value: 'bullet', label: 'Bullets' },
          { value: 'number', label: 'Numbers' },
        ]}
        onChange={(list) => set({ list: list === 'none' ? undefined : list })}
      />
      <ColorField
        label="Color"
        value={part.color}
        none="The style’s own"
        tokens={tokens.colors}
        onChange={(color) => set({ color })}
      />
    </Group>
  );
}

const ImageLook = ({ part, set }: Shown<ImagePart>) => (
  <Group title="Picture">
    <Choice
      label="Fit"
      value={part.fit ?? 'cover'}
      options={[
        { value: 'cover', label: 'Fill its space' },
        { value: 'contain', label: 'Show all of it' },
      ]}
      onChange={(fit) => set({ fit: own(fit, 'cover') })}
    />
  </Group>
);

const VideoLook = ({ part, set }: Shown<VideoPart>) => (
  <Group title="Video">
    <Choice
      label="Plays"
      value={part.play ?? 'inline'}
      options={[
        { value: 'inline', label: 'In its place' },
        { value: 'modal', label: 'Large, over the slide' },
      ]}
      onChange={(play) => set({ play: own(play, 'inline') })}
    />
    <Choice
      label="Starts"
      value={part.autoplay === false ? 'press' : 'auto'}
      options={[
        { value: 'auto', label: 'By itself, sound off' },
        { value: 'press', label: 'When pressed' },
      ]}
      onChange={(starts) => set({ autoplay: own(starts === 'auto', true) })}
    />
    <Choice
      label="At the end"
      value={part.loop === false ? 'stop' : 'loop'}
      options={[
        { value: 'loop', label: 'Plays again' },
        { value: 'stop', label: 'Stops' },
      ]}
      onChange={(end) => set({ loop: own(end === 'loop', true) })}
    />
  </Group>
);

const ShapeLook = ({ part, set, tokens }: Shown<ShapePart>) => (
  <Group title="Shape">
    <Choice
      label="Shape"
      value={part.shape}
      options={[
        { value: 'rectangle', label: 'Rectangle' },
        { value: 'ellipse', label: 'Ellipse' },
      ]}
      onChange={(shape) => set({ shape })}
    />
    <ColorField
      label="Fill"
      value={part.fill}
      tokens={tokens.colors}
      onChange={(fill) => fill && set({ fill })}
    />
    {part.shape === 'rectangle' ? (
      <NumberField
        label="Corners"
        value={part.radius ?? 0}
        min={0}
        onChange={(radius) => set({ radius: own(radius, 0) }, 'radius')}
      />
    ) : null}
  </Group>
);

const GridLook = ({ part, set }: Shown<GridPart>) => (
  <Group title="Grid">
    <NumberField
      label="Columns"
      value={part.columns}
      min={1}
      onChange={(columns) => Number.isInteger(columns) && set({ columns }, 'columns')}
    />
    <NumberField label="Gap" value={part.gap} min={0} onChange={(gap) => set({ gap }, 'gap')} />
  </Group>
);

const LOOKS: { [K in (Part | GridPart)['type']]?: (shown: Shown<never>) => ReactNode } = {
  text: TextLook,
  image: ImageLook,
  video: VideoLook,
  shape: ShapeLook,
  grid: GridLook,
};

function mediaOptions(editor: Editor, kind: RegExp, now: string) {
  const names = editor.media.filter((name) => kind.test(name));
  return [
    { value: '', label: 'None yet' },
    ...[...new Set([...names, ...(now ? [now] : [])])].map((name) => ({ value: name, label: name })),
  ];
}
const PICTURES = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const VIDEOS = /\.(mp4|webm)$/i;

const TextHolds = ({ part, set }: Shown<TextPart>) => (
  <TextField label="Words" rows={5} value={part.text} onChange={(text) => set({ text }, 'text')} />
);
const ImageHolds = ({ part, set, editor }: Shown<ImagePart>) => (
  <>
    <Choice
      label="File"
      value={part.src}
      options={mediaOptions(editor, PICTURES, part.src)}
      onChange={(src) => set({ src })}
    />
    <TextField
      label="What it shows, for people who cannot see it"
      rows={2}
      value={part.alt}
      onChange={(alt) => set({ alt }, 'alt')}
    />
  </>
);
const VideoHolds = ({ part, set, editor }: Shown<VideoPart>) => (
  <>
    <Choice
      label="File"
      value={part.src}
      options={mediaOptions(editor, VIDEOS, part.src)}
      onChange={(src) => set({ src })}
    />
    <TextField label="Title" value={part.title} required onChange={(title) => set({ title }, 'title')} />
    <Choice
      label="Picture before it plays"
      value={part.poster ?? ''}
      options={mediaOptions(editor, PICTURES, part.poster ?? '')}
      onChange={(poster) => set({ poster: poster || undefined })}
    />
  </>
);
const PrototypeHolds = ({ part, set, editor }: Shown<PrototypePart>) => (
  <>
    <Choice
      label="Prototype"
      value={part.prototype}
      options={editor.prototypes.map((p) => ({ value: p.slug, label: p.title }))}
      onChange={(prototype) =>
        set({
          prototype,
          title: editor.prototypes.find((p) => p.slug === prototype)?.title ?? prototype,
          path: undefined,
        })
      }
    />
    <TextField label="Title" value={part.title} required onChange={(title) => set({ title }, 'title')} />
    <TextField
      label="Opens at"
      placeholder="?v=2"
      value={part.path ?? ''}
      onChange={(path) => set({ path: path || undefined }, 'path')}
    />
  </>
);
const HOLDS: { [K in (Part | GridPart)['type']]?: (shown: Shown<never>) => ReactNode } = {
  text: TextHolds,
  image: ImageHolds,
  video: VideoHolds,
  prototype: PrototypeHolds,
};

const PLACES = [
  ['x', 'X'],
  ['y', 'Y'],
  ['width', 'Width'],
  ['height', 'Height'],
] as const;

/** Text is as tall as its lines, so it has no height to set, and a width typed in is one set by hand. */
const PlaceFields = ({ place, set }: { place: SlideElement; set: Set<Place & Pick<TextPart, 'fixed'>> }) => (
  <Group title="Place">
    <div className="ed-pairs">
      {PLACES.filter(([field]) => place.type !== 'text' || field !== 'height').map(([field, label]) => (
        <NumberField
          key={field}
          label={label}
          value={place[field]}
          min={field === 'width' || field === 'height' ? 1 : undefined}
          onChange={(value) =>
            set({ [field]: value, ...(place.type === 'text' && field === 'width' && { fixed: true }) }, field)
          }
        />
      ))}
    </div>
  </Group>
);

const LAYERS: { to: Layer; label: string }[] = [
  { to: 'front', label: 'To front' },
  { to: 'forward', label: 'Forward' },
  { to: 'backward', label: 'Backward' },
  { to: 'back', label: 'To back' },
];

/** What every element can have done to it, whatever it is. A cell of a grid has only its removal. */
function Actions({ editor, inCell }: { editor: Editor; inCell: boolean }) {
  const [id] = editor.selected;
  return (
    <Group title="Order">
      {inCell ? null : (
        <div className="ed-pairs">
          {LAYERS.map(({ to, label }) => (
            <Button
              key={to}
              size="sm"
              label={label}
              onClick={() => editor.change((doc) => layer(doc, id, to))}
            />
          ))}
        </div>
      )}
      <CopyDelete editor={editor} copies={!inCell} />
    </Group>
  );
}

function SlideLook({ editor, tokens }: { editor: Editor; tokens: Tokens }) {
  const { slide, deck } = editor;
  const set = (patch: object, key?: string) =>
    editor.change((doc) => patchSlide(doc, slide.id, patch), key && `${key} ${slide.id}`);
  return (
    <Group title={deck.format === 'rich' ? 'Section' : 'Slide'}>
      <TextField label="Name" value={slide.name} required onChange={(name) => set({ name }, 'name')} />
      <ColorField
        label="Background"
        value={slide.background}
        none="The page’s own"
        tokens={tokens.colors}
        onChange={(background) => set({ background })}
      />
      {deck.format === 'rich' ? (
        <NumberField
          label="Height"
          value={slide.height ?? 1080}
          min={1}
          step={8}
          onChange={(height) => set({ height: own(height, 1080) }, 'height')}
        />
      ) : null}
    </Group>
  );
}

/** Every element of the slide by name, so one under another, or none a pointer can reach, is selected here. */
const Elements = ({ editor }: { editor: Editor }) => (
  <Group title="On this slide">
    <ul className="ed-list">
      {editor.slide.elements.toReversed().map((e) => (
        <li key={e.id}>
          <button type="button" onClick={() => editor.select([e.id])}>
            <span>{e.type === 'text' ? e.text.split('\n')[0] || 'Empty text' : e.id}</span>
            <span>{e.type}</span>
          </button>
        </li>
      ))}
    </ul>
  </Group>
);

type Tab = 'style' | 'element';
const TABS: { id: Tab; label: string }[] = [
  { id: 'style', label: 'Style' },
  { id: 'element', label: 'Element' },
];

function Selected({ editor, tokens, tab }: { editor: Editor; tokens: Tokens; tab: Tab }) {
  const [id] = editor.selected;
  const found = findPart(editor.deck, id);
  if (!found) return null;
  const { part, element, inCell } = found;
  const set: Set<Part | GridPart> = (patch, key) =>
    editor.change((doc) => patchPart(doc, id, patch), key && `${key} ${id}`);
  const shown = { part, set, editor, tokens } as unknown as Shown<never>;
  if (tab === 'style') {
    const Look = LOOKS[part.type];
    return Look ? <Look {...shown} /> : <p className="ed-none">It looks as its own page does.</p>;
  }
  const Holds = HOLDS[part.type];
  return (
    <>
      {Holds ? (
        <Group title={inCell ? `In ${element.id}` : part.id}>
          <Holds {...shown} />
        </Group>
      ) : null}
      {inCell ? null : <PlaceFields place={element} set={set as Set<Place & Pick<TextPart, 'fixed'>>} />}
      <Actions editor={editor} inCell={inCell} />
    </>
  );
}

/** For all that is selected. A grid's own part has no place to be copied to. */
function CopyDelete({ editor, copies }: { editor: Editor; copies: boolean }) {
  return (
    <div className="ed-pairs">
      {copies ? (
        <Button size="sm" icon="copy-01" iconSize={16} label="Copy" onClick={() => copySelected(editor)} />
      ) : null}
      <Button
        size="sm"
        kind="secondary-error"
        icon="trash-01"
        iconSize={16}
        label="Delete"
        onClick={() => editor.change((doc) => removeParts(doc, editor.selected))}
      />
    </div>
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

/** One element lines up with the slide, several with each other. */
function Align({ editor }: { editor: Editor }) {
  const { slide, elements } = editor;
  if (!elements.length) return null;
  const ids = elements.map((e) => e.id);
  return (
    <div className="ed-align" role="toolbar" aria-label="Align">
      {EDGES.map(({ edge, label }) => (
        <GlyphButton
          key={edge}
          label={label}
          onClick={() =>
            editor.change((doc) => align(doc, slide.id, ids, edge, (e) => shownPlace(editor, e)))
          }
        >
          <AlignGlyph edge={edge} />
        </GlyphButton>
      ))}
    </div>
  );
}

function Several({ editor }: { editor: Editor }) {
  return (
    <Group title={`${editor.selected.length} selected`}>
      <CopyDelete editor={editor} copies />
    </Group>
  );
}

export function Panel({ editor, tokens }: { editor: Editor; tokens: Tokens }) {
  const [tab, setTab] = useState<Tab>('style');
  const base = useId();
  const { selected } = editor;
  const body = () => {
    if (selected.length > 1) return <Several editor={editor} />;
    if (selected.length === 1)
      return <Selected key={selected[0]} editor={editor} tokens={tokens} tab={tab} />;
    return tab === 'style' ? <SlideLook editor={editor} tokens={tokens} /> : <Elements editor={editor} />;
  };
  return (
    <aside className="ed-panel sys" aria-label="Properties">
      <div className="ed-tabs" role="tablist" aria-label="Properties">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${base}-${id}`}
            aria-selected={tab === id}
            aria-controls={`${base}-panel`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ed-fields" role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${tab}`}>
        <Align editor={editor} />
        {body()}
      </div>
    </aside>
  );
}
