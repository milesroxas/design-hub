// The slide being edited, at the size that fits, with what is selected drawn
// over it. The slide itself is what the deck's own page draws and takes no
// pointer; everything the person does lands on the layer over it, in the
// window's pixels, and becomes places in the slide's.
import { domId, SlideView, useFit } from '@kit/Slide';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { layoutOf, type Place, type SlideElement, sizeOf, stylesOf } from '../../../core/deck';
import {
  around,
  copyElements,
  findPart,
  type Guide,
  gridOf,
  type Handle,
  patchPart,
  placeAll,
  resizedTo,
  snapLines,
  snapped,
} from '../../../core/deck-edit';
import { addText } from './make';
import type { Editor } from './useEditor';

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** How near a line pulls what is dragged, in the window's pixels. */
const REACH = 6;
/** How far a press moves before it is a drag and not a click. */
const SLACK = 3;

type Point = { x: number; y: number };

/** Where a part is drawn, in the window's pixels from the slide's corner. For a grid's cell, which has no place of its own. */
function drawnBox(frame: HTMLElement, id: string): Place | null {
  const drawn = frame.querySelector(`#${domId(id)}`)?.getBoundingClientRect();
  if (!drawn) return null;
  const [outer, zoomed] = [frame.getBoundingClientRect(), frame.firstElementChild?.getBoundingClientRect()];
  // Some WebKit engines answer in the zoomed element's own pixels.
  const by = zoomed?.width ? outer.width / zoomed.width : 1;
  return {
    x: drawn.left * by - outer.left,
    y: drawn.top * by - outer.top,
    width: drawn.width * by,
    height: drawn.height * by,
  };
}

/** The deck's part at a point of the frame: the cell of a grid when the grid is already selected. */
function partAt(frame: HTMLElement, { slide, selected }: Editor, fit: number, at: Point): string | null {
  const inside = ({ x, y, width, height }: Place) =>
    at.x >= x - SLACK && at.x <= x + width + SLACK && at.y >= y - SLACK && at.y <= y + height + SLACK;
  // The last is drawn on top.
  const element = slide.elements.findLast(({ x, y, width, height }) =>
    inside({ x: x * fit, y: y * fit, width: width * fit, height: height * fit }),
  );
  if (element?.type !== 'grid') return element?.id ?? null;
  const open = [element.id, ...element.items.map((cell) => cell.id)].some((id) => selected.includes(id));
  const cell = element.items.find(({ id }) => {
    const box = drawnBox(frame, id);
    return box && inside(box);
  });
  return cell && open ? cell.id : element.id;
}

const boxCss = ({ x, y, width, height }: Place, scale = 1): CSSProperties => ({
  left: x * scale,
  top: y * scale,
  width: width * scale,
  height: height * scale,
});

/** The outline of a selected cell, measured after the slide is drawn. */
function CellOutline({
  frame,
  id,
  fit,
  of,
}: {
  frame: RefObject<HTMLElement | null>;
  id: string;
  fit: number;
  of: unknown;
}) {
  const [box, setBox] = useState<Place | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again whenever the slide or its size changes
  useLayoutEffect(() => setBox(frame.current && drawnBox(frame.current, id)), [frame, id, fit, of]);
  return box ? <div className="ed-outline" style={boxCss(box)} /> : null;
}

/** The margins and grid, drawn while something is dragged and while they are being set (editor.css). */
function LayoutGrid({
  editor: { deck, slide },
  fit,
  shown,
}: {
  editor: Editor;
  fit: number;
  shown: boolean;
}) {
  const { columns, rows } = gridOf(deck, slide);
  const { margin } = layoutOf(deck);
  return (
    <div
      className="ed-grid"
      data-shown={shown || undefined}
      aria-hidden="true"
      style={{ inset: margin * fit }}
    >
      {columns.map(([from, to]) => (
        <i key={`x${from}`} data-axis="x" style={{ left: (from - margin) * fit, width: (to - from) * fit }} />
      ))}
      {rows.map(([from, to]) => (
        <i key={`y${from}`} data-axis="y" style={{ top: (from - margin) * fit, height: (to - from) * fit }} />
      ))}
    </div>
  );
}

/** A line across the slide where what is dragged snapped. */
const Guides = ({ guides, fit }: { guides: readonly Guide[]; fit: number }) =>
  guides.map(({ axis, at }) => (
    <i
      key={axis}
      className="ed-guide"
      data-axis={axis}
      style={{ [axis === 'x' ? 'left' : 'top']: at * fit }}
    />
  ));

/** The outline of each selected element, and on one alone the handles that size it. */
function Outlines({
  elements,
  fit,
  onHandle,
}: {
  elements: readonly SlideElement[];
  fit: number;
  onHandle: (press: ReactPointerEvent, element: SlideElement, handle: Handle) => void;
}) {
  const handles = elements.length === 1 ? HANDLES : [];
  return elements.map((e) => (
    <div key={e.id} className="ed-outline" style={boxCss(e, fit)}>
      {handles.map((handle) => (
        <i
          key={handle}
          className="ed-handle"
          data-handle={handle}
          onPointerDown={(press) => {
            press.stopPropagation();
            onHandle(press, e, handle);
          }}
        />
      ))}
    </div>
  ));
}

type Drag = {
  start: Point;
  /** Null moves the selection; a handle resizes the one selected. */
  handle: Handle | null;
  elements: readonly SlideElement[];
  moved: boolean;
  key: string;
};

/** Every drag is one step to undo, so each has a key of its own. */
let drags = 0;

/** The pointer on the slide: a press selects, a drag moves or resizes what is selected. */
function useDrag(
  editor: Editor,
  fit: number,
  grid: boolean,
  layer: RefObject<HTMLElement | null>,
  frame: typeof layer,
) {
  // Null when nothing is dragged.
  const [guides, setGuides] = useState<Guide[] | null>(null);
  const drag = useRef<Drag | null>(null);
  const { deck, slide, selected } = editor;

  const begin = (e: ReactPointerEvent, elements: readonly SlideElement[], handle: Handle | null = null) => {
    layer.current?.setPointerCapture(e.pointerId);
    drags += 1;
    drag.current = {
      start: { x: e.clientX, y: e.clientY },
      handle,
      elements,
      moved: false,
      key: `drag ${drags}`,
    };
  };

  /** What a press lands on is selected, and with Shift added to or taken from the selection. */
  const press = (e: ReactPointerEvent) => {
    if (e.button !== 0 || !frame.current) return;
    const corner = e.currentTarget.getBoundingClientRect();
    const id = partAt(frame.current, editor, fit, { x: e.clientX - corner.left, y: e.clientY - corner.top });
    const next = nextSelection(selected, id, e.shiftKey);
    editor.select(next);
    begin(
      e,
      slide.elements.filter((one) => next.includes(one.id)),
    );
  };

  const move = (e: ReactPointerEvent) => {
    const now = drag.current;
    if (!now?.elements.length) return;
    const by = { x: e.clientX - now.start.x, y: e.clientY - now.start.y };
    now.moved ||= Math.hypot(by.x, by.y) > SLACK;
    if (!now.moved) return;
    const [dx, dy] = [by.x / fit, by.y / fit];
    const others = slide.elements.filter((one) => !now.elements.some((m) => m.id === one.id));
    const lines = snapLines(deck, slide, others);
    // Option lets it go anywhere, as the grid switched off does for good.
    const reach = e.altKey || !grid ? 0 : REACH / fit;
    if (now.handle) {
      const [one] = now.elements;
      // A picture keeps its shape by a corner; Shift does the other of the two.
      const keeps = (one.type === 'image' || one.type === 'video') !== e.shiftKey;
      const { place, guides } = resizedTo(one, now.handle, dx, dy, keeps, lines, reach);
      setGuides(guides);
      return editor.change((doc) => placeAll(doc, new Map([[one.id, place]])), now.key);
    }
    const box = around(now.elements);
    const to = snapped({ ...box, x: box.x + dx, y: box.y + dy }, lines, reach);
    setGuides(to.guides);
    const places = new Map(
      now.elements.map(({ id, x, y, width, height }) => [
        id,
        { x: Math.round(x + to.place.x - box.x), y: Math.round(y + to.place.y - box.y), width, height },
      ]),
    );
    editor.change((doc) => placeAll(doc, places), now.key);
  };

  const end = () => {
    drag.current = null;
    setGuides(null);
  };

  return { guides: guides ?? [], gridShown: grid && guides !== null, press, move, end, begin };
}

function nextSelection(had: readonly string[], id: string | null, more: boolean): readonly string[] {
  if (!id) return more ? had : [];
  if (more) return had.includes(id) ? had.filter((one) => one !== id) : [...had, id];
  // A press on one of several starts to drag them all.
  return had.includes(id) ? had : [id];
}

/** Typing over text in its place, in its own style. Leaving it, or Esc, is done. */
function TypeOver({ editor, id, onDone }: { editor: Editor; id: string; onDone: () => void }) {
  const found = findPart(editor.deck, id);
  if (found?.part.type !== 'text') return null;
  const { element, part } = found;
  const style = stylesOf(editor.deck)[part.style];
  const color = part.color ?? style.color;
  return (
    <textarea
      className="ed-type"
      aria-label="Text"
      // biome-ignore lint/a11y/noAutofocus: the person double-clicked the words to type over them
      autoFocus
      value={part.text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => editor.change((doc) => patchPart(doc, id, { text: e.target.value }), `type ${id}`)}
      onBlur={onDone}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') e.currentTarget.blur();
      }}
      style={{
        ...boxCss(element),
        fontSize: style.size,
        lineHeight: `${style.line}px`,
        fontWeight: style.weight,
        letterSpacing: style.tracking && `${style.tracking}em`,
        fontFamily: style.font && `var(${style.font})`,
        color: color && `var(${color})`,
        textAlign: part.align,
      }}
    />
  );
}

type Props = {
  editor: Editor;
  /** Whether a drag shows the margins and grid, and snaps. */
  grid: boolean;
  /** A text style waiting for a place on the slide: the next press puts it there. */
  placing: string | null;
  onPlaced: () => void;
  typing: string | null;
  onType: (id: string | null) => void;
};

export function Canvas({ editor, grid, placing, onPlaced, typing, onType }: Props) {
  const { deck, slide, materials, selected, elements } = editor;
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const { width, height } = sizeOf(deck.format, slide);
  const fit = useFit(stage, width, height);
  const { guides, gridShown, press, move, end, begin } = useDrag(editor, fit, grid, layer, frame);
  const cells = selected.filter((id) => !elements.some((e) => e.id === id));
  const drawn = typing ? { ...slide, elements: slide.elements.filter((e) => e.id !== typing) } : slide;

  const onPress = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!placing) return press(e);
    const corner = e.currentTarget.getBoundingClientRect();
    // The press would take the focus back from the words.
    e.preventDefault();
    onType(
      addText(editor, placing, { x: (e.clientX - corner.left) / fit, y: (e.clientY - corner.top) / fit }),
    );
    onPlaced();
  };

  const onOpen = () => {
    const [id] = selected;
    if (findPart(deck, id ?? '')?.part.type === 'text') onType(id);
  };

  return (
    <div className="ed-stage" ref={stage}>
      <div
        className="ed-slide"
        ref={frame}
        style={{ width: width * fit, height: height * fit, visibility: fit ? undefined : 'hidden' }}
      >
        <div className="ed-zoom" style={{ width, height, zoom: fit || undefined }}>
          <div inert>
            <SlideView slide={drawn} materials={materials} />
          </div>
          {typing ? <TypeOver editor={editor} id={typing} onDone={() => onType(null)} /> : null}
        </div>
        {typing ? null : (
          // biome-ignore lint/a11y/noStaticElementInteractions: every element is also reached from the panel's list and the keys
          <div
            ref={layer}
            className="ed-layer"
            data-placing={placing ? '' : undefined}
            onPointerDown={onPress}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onDoubleClick={onOpen}
          >
            <LayoutGrid editor={editor} fit={fit} shown={gridShown} />
            <Guides guides={guides} fit={fit} />
            <Outlines
              elements={elements}
              fit={fit}
              onHandle={(press, e, handle) => begin(press, [e], handle)}
            />
            {cells.map((id) => (
              <CellOutline key={id} frame={frame} id={id} fit={fit} of={slide} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A copy of what is selected, a step away, selected in its place. */
export function copySelected(editor: Editor) {
  if (!editor.elements.length) return;
  const { doc, ids } = copyElements(editor.latest(), editor.slide.id, editor.elements);
  editor.change(() => doc);
  editor.select(ids);
}
