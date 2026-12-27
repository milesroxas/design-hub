// The whole deck as words, in place of the canvas: every slide's text in the
// order it is read, with its speaker notes. What is written here is the same
// deck, so the slides show it at once.
import { useLayoutEffect, useRef } from 'react';
import { type Slide, stackOrder, type TextPart } from '../../../core/deck';
import { patchPart, patchSlide, setNote } from '../../../core/deck-edit';
import type { Editor } from './useEditor';

/** A text area as tall as its words. */
function Words({
  label,
  value,
  kind,
  placeholder,
  onChange,
  onFocus,
}: {
  label: string;
  value: string;
  kind: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onFocus: () => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the words change
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={area}
      className="ed-words"
      data-kind={kind}
      aria-label={label}
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onFocus={onFocus}
    />
  );
}

const textsOf = (slide: Slide): TextPart[] =>
  stackOrder(slide.elements).flatMap((e) => {
    if (e.type === 'text') return [e];
    return e.type === 'grid' ? e.items.filter((item) => item.type === 'text') : [];
  });

/** The styles that open a slide, so the page reads as an outline. */
const HEADINGS = ['title', 'heading', 'subheading'];

export function Docs({ editor }: { editor: Editor }) {
  const { deck, doc, slide: current, change } = editor;
  const open = (slide: Slide) => slide.id !== current.id && editor.open(slide.id);
  return (
    <div className="ed-docs sys">
      <div className="ed-page">
        {deck.slides.map((slide, i) => (
          <section key={slide.id} aria-label={slide.name} data-current={slide === current || undefined}>
            <div className="ed-page-head">
              <span>{i + 1}</span>
              <input
                aria-label={`Name of slide ${i + 1}`}
                defaultValue={slide.name}
                key={slide.name}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== slide.name) change((d) => patchSlide(d, slide.id, { name }));
                }}
              />
            </div>
            {textsOf(slide).map((part) => (
              <Words
                key={part.id}
                label={part.id}
                kind={HEADINGS.includes(part.style) ? part.style : 'body'}
                placeholder="Empty text"
                value={part.text}
                onFocus={() => open(slide)}
                onChange={(text) => change((d) => patchPart(d, part.id, { text }), `type ${part.id}`)}
              />
            ))}
            <Words
              label={`Speaker notes for slide ${i + 1}`}
              kind="note"
              placeholder="Speaker notes"
              value={doc.notes[slide.id] ?? ''}
              onFocus={() => open(slide)}
              onChange={(note) => change((d) => setNote(d, slide.id, note), `note ${slide.id}`)}
            />
          </section>
        ))}
      </div>
    </div>
  );
}
