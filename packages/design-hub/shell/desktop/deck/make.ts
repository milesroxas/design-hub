// What the toolbar puts on a slide: each new element at a size that suits it,
// in the middle of the slide.
import { layoutOf, type PrototypePart, sizeOf, stylesOf } from '../../../core/deck';
import { addElements, type NewElement } from '../../../core/deck-edit';
import type { Editor } from './useEditor';

const isVideo = (name: string) => /\.(mp4|webm)$/i.test(name);

/** A file name as words, for what a picture or video is called until someone says. */
const wordsOf = (name: string) => name.replace(/\.[^.]+$/, '').replaceAll('-', ' ');

type Size = { width: number; height: number };

/** A media file's own size, or 16:9 when the browser cannot read it. */
function naturalSize(name: string, url: string): Promise<Size> {
  const missing = { width: 16, height: 9 };
  return new Promise((resolve) => {
    if (isVideo(name)) {
      const video = Object.assign(document.createElement('video'), { preload: 'metadata', src: url });
      video.onloadedmetadata = () =>
        resolve({ width: video.videoWidth || 16, height: video.videoHeight || 9 });
      video.onerror = () => resolve(missing);
    } else {
      const image = Object.assign(new Image(), { src: url });
      image.onload = () => resolve({ width: image.naturalWidth || 16, height: image.naturalHeight || 9 });
      image.onerror = () => resolve(missing);
    }
  });
}

/** `size` as large as it goes in half the slide, in the slide's middle. */
function middle(slide: Size, size: Size, share = 0.5) {
  const scale = Math.min((slide.width * share) / size.width, (slide.height * share) / size.height);
  const [width, height] = [Math.round(size.width * scale), Math.round(size.height * scale)];
  return {
    x: Math.round((slide.width - width) / 2),
    y: Math.round((slide.height - height) / 2),
    width,
    height,
  };
}

/** Adds to the open slide and selects what was added. */
function add(editor: Editor, elements: NewElement[]): string[] {
  const { doc, ids } = addElements(editor.latest(), editor.slide.id, elements);
  editor.change(() => doc);
  editor.select(ids);
  return ids;
}

const slideSize = ({ deck, slide }: Editor) => sizeOf(deck.format, slide);

export async function addMedia(editor: Editor, names: readonly string[]) {
  const sizes = await Promise.all(
    names.map((name) => naturalSize(name, editor.mediaAt + encodeURIComponent(name))),
  );
  add(
    editor,
    names.map((name, i) => ({
      ...(isVideo(name)
        ? ({ type: 'video', src: name, title: wordsOf(name) } as const)
        : ({ type: 'image', src: name, alt: wordsOf(name) } as const)),
      ...middle(slideSize(editor), sizes[i]),
    })),
  );
}

/** Text at a point on the slide, as wide as there is room for. Answers its id, to type over at once. */
export function addText(editor: Editor, style: string, at: { x: number; y: number }): string {
  const { width } = slideSize(editor);
  const { line } = stylesOf(editor.deck)[style];
  const [id] = add(editor, [
    {
      type: 'text',
      style,
      text: 'Text',
      x: Math.round(at.x),
      y: Math.round(at.y),
      width: Math.round(Math.min(width * 0.45, Math.max(200, width - layoutOf(editor.deck).margin - at.x))),
      height: line,
    },
  ]);
  return id;
}

export const addShape = (editor: Editor, shape: 'rectangle' | 'ellipse', fill: string) =>
  add(editor, [{ type: 'shape', shape, fill, ...middle(slideSize(editor), { width: 1, height: 1 }, 0.3) }]);

export const addGrid = (editor: Editor) =>
  add(editor, [
    {
      type: 'grid',
      columns: 3,
      gap: 32,
      items: [1, 2, 3].map((n) => ({
        id: `${editor.slide.id}-cell-${n}`,
        type: 'image',
        src: '',
        alt: 'A picture goes here',
      })),
      ...middle(slideSize(editor), { width: 3.2, height: 0.6 }, 0.86),
    },
  ]);

export const addPrototype = (
  editor: Editor,
  { prototype, title }: Pick<PrototypePart, 'prototype' | 'title'>,
) =>
  add(editor, [
    { type: 'prototype', prototype, title, ...middle(slideSize(editor), { width: 16, height: 9 }, 0.75) },
  ]);
