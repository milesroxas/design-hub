// The slides down the side: open one, drag it to another place, and add, copy
// or delete one.
import { SlideView } from '@kit/Slide';
import { Button, type MenuEntry, useMenu } from '@kit/ui';
import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { type Slide, sizeOf } from '../../../core/deck';
import { addSlide, duplicateSlide, moveSlide, removeSlide } from '../../../core/deck-edit';
import type { Editor } from './useEditor';

/** A slide's picture fills its row: what the strip's own width leaves beside the number and the scrollbar. */
const THUMB = '(var(--slides) - 56)';

function useSlideActions(editor: Editor) {
  const { slide, deck } = editor;
  const at = deck.slides.indexOf(slide);
  const made = ({ doc, id }: ReturnType<typeof addSlide>) => {
    editor.change(() => doc);
    editor.open(id);
  };
  return {
    add: () => made(addSlide(editor.latest(), slide.id)),
    duplicate: () => made(duplicateSlide(editor.latest(), slide.id)),
    remove: () => {
      const next = deck.slides[at + 1] ?? deck.slides[at - 1];
      if (!next) return;
      editor.change((doc) => removeSlide(doc, slide.id));
      editor.open(next.id);
    },
    move: (to: number) => editor.change((doc) => moveSlide(doc, at, to)),
  };
}

function Thumb({ editor, slide }: { editor: Editor; slide: Slide }) {
  const { width, height } = sizeOf(editor.deck.format, slide);
  const materials = useMemo(() => ({ ...editor.materials, still: true }), [editor.materials]);
  return (
    <span
      className="ed-thumb"
      style={{ width: `calc(${THUMB} * 1px)`, aspectRatio: `${width} / ${height}` }}
      aria-hidden="true"
      inert
    >
      <span className="ed-zoom" style={{ width, height, zoom: `calc(${THUMB} / ${width})` }}>
        <SlideView slide={slide} materials={materials} />
      </span>
    </span>
  );
}

/** Dragging a slide to another place: where it would land, as the space before one of them. */
function useReorder(editor: Editor) {
  const list = useRef<HTMLOListElement>(null);
  const [gap, setGap] = useState<number | null>(null);
  const from = useRef<{ at: number; y: number } | null>(null);
  const { slides } = editor.deck;

  const gapAt = (y: number) => {
    const rows = [...(list.current?.children ?? [])].map((el) => el.getBoundingClientRect());
    const over = rows.findIndex((r) => y < r.top + r.height / 2);
    return over < 0 ? rows.length : over;
  };
  return {
    list,
    gap,
    down: (at: number) => (e: ReactPointerEvent) => {
      if (e.button === 0) from.current = { at, y: e.clientY };
    },
    move: (e: ReactPointerEvent) => {
      if (!from.current || (gap === null && Math.abs(e.clientY - from.current.y) < 6)) return;
      // From here on it is a drag: the press that ends it opens nothing.
      e.currentTarget.setPointerCapture(e.pointerId);
      setGap(gapAt(e.clientY));
    },
    up: () => {
      const { at } = from.current ?? { at: 0 };
      from.current = null;
      if (gap === null) return;
      setGap(null);
      const to = gap > at ? gap - 1 : gap;
      const { id } = slides[at];
      editor.change((doc) => moveSlide(doc, at, to));
      editor.open(id);
    },
  };
}

export function Strip({ editor }: { editor: Editor }) {
  const { deck, slide, open } = editor;
  const actions = useSlideActions(editor);
  const { list, gap, down, move, up } = useReorder(editor);
  const items: MenuEntry[] = [
    { label: 'Duplicate slide', icon: 'copy-01', onClick: actions.duplicate },
    '-',
    {
      label: 'Delete slide',
      icon: 'trash-01',
      danger: true,
      disabled: deck.slides.length < 2,
      onClick: actions.remove,
    },
  ];
  const menu = useMenu({ items, className: 'sys', label: 'Slide' });
  // The open slide stays in view as the arrow keys move through them.
  useEffect(() => {
    list.current?.querySelector(`[data-slide="${slide.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [slide.id, list]);

  return (
    <nav className="ed-strip" aria-label="Slides">
      <div className="ed-strip-bar sys">
        <Button kind="tertiary" size="sm" icon="plus" iconSize={16} label="Slide" onClick={actions.add} />
        <Button
          kind="tertiary"
          size="sm"
          icon="dots-horizontal"
          iconSize={16}
          aria-label="More for this slide"
          {...menu.triggerProps}
        />
        {menu.menu}
      </div>
      <ol className="ed-slides" ref={list} data-gap={gap ?? undefined}>
        {deck.slides.map((one, i) => (
          <li
            key={one.id}
            data-slide={one.id}
            data-drop={
              gap === i ? 'before' : gap === deck.slides.length && i === gap - 1 ? 'after' : undefined
            }
          >
            <button
              type="button"
              className="ed-open"
              aria-current={one === slide || undefined}
              aria-label={`Slide ${i + 1}: ${one.name}`}
              onClick={() => open(one.id)}
              onPointerDown={down(i)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <span className="ed-number sys">{i + 1}</span>
            </button>
            <Thumb editor={editor} slide={one} />
          </li>
        ))}
      </ol>
    </nav>
  );
}
