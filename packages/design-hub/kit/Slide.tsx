// One slide of a deck, drawn from its data at its real size. What a deck's
// page, its PDF (Deck.tsx) and the editor's canvas (shell/desktop/deck) all
// draw with, so a slide looks the same in each.
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  type DeckData,
  embedUrl,
  type GridPart,
  type ImagePart,
  type Part,
  type PrototypePart,
  type ShapePart,
  type Slide,
  type SlideElement,
  stackOrder,
  stylesOf,
  type TextPart,
  type TextStyle,
  type VideoPart,
} from '../core/deck.ts';
import { exporting } from './Artboard';
import { useReducedMotion } from './prefs';
import { Button } from './ui/Button';
import './deck.css';

/** Where a deck's elements find what they are drawn with: its text styles, and each media file's address. */
export type Materials = {
  styles: Record<string, TextStyle>;
  media: Record<string, string>;
  /** Nothing plays and no prototype runs: a small picture of the slide, as in the editor's strip. */
  still?: boolean;
  /** Videos start by themselves, as on the deck's own page. Left out where a slide is edited. */
  plays?: boolean;
};

/** `import.meta.glob`'s keys are paths (`./media/tour.mp4`); a deck names the file alone. */
export const materialsOf = (
  deck: Pick<DeckData, 'format' | 'styles'>,
  media: Record<string, string>,
): Materials => ({
  styles: stylesOf(deck),
  media: Object.fromEntries(Object.entries(media).map(([path, url]) => [path.split('/').at(-1), url])),
});

const color = (token: string | undefined) => (token ? `var(${token})` : undefined);
/** An element's own id on the page. A review comment's path stops at it, so reordering slides moves no comment. */
export const domId = (id: string) => `s-${id}`;

const textCss = (part: TextPart, style: TextStyle) =>
  ({
    // deck.css sizes it, smaller where a rich deck's section is stacked.
    '--size': `${style.size}px`,
    lineHeight: style.line / style.size,
    fontWeight: style.weight,
    letterSpacing: style.tracking === undefined ? undefined : `${style.tracking}em`,
    fontFamily: color(style.font),
    color: color(part.color ?? style.color),
    textAlign: part.align,
  }) as CSSProperties;

/** The heading a style stands for, so a screen reader moves through the slides by their titles. */
const HEADINGS: Record<string, 'h1' | 'h2'> = { title: 'h1', heading: 'h2' };

function Text({ part, styles }: { part: TextPart; styles: Materials['styles'] }) {
  const css = textCss(part, styles[part.style]);
  if (part.list) {
    const List = part.list === 'number' ? 'ol' : 'ul';
    return (
      <List id={domId(part.id)} className="deck-text deck-list" style={css}>
        {part.text.split('\n').map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an item is its place in the text
          <li key={i}>{item}</li>
        ))}
      </List>
    );
  }
  const Tag = HEADINGS[part.style] ?? 'p';
  return (
    <Tag id={domId(part.id)} className="deck-text" style={css}>
      {part.text}
    </Tag>
  );
}

/** A picture or video still to come: the space it will take, and what goes there. */
const Slot = ({ id, words }: { id: string; words: string }) => (
  <div id={domId(id)} className="deck-slot">
    {words}
  </div>
);

function Picture({ part, media }: { part: ImagePart; media: Materials['media'] }) {
  if (!part.src) return <Slot id={part.id} words={part.alt || 'A picture goes here'} />;
  return (
    <img
      id={domId(part.id)}
      className="deck-media"
      src={media[part.src]}
      alt={part.alt}
      style={{ objectFit: part.fit }}
    />
  );
}

/** Plays the video while it is on screen. One the person paused, or that is over, stays so when they come back to it. */
function useAutoplay(on: boolean) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || !on) return;
    let shown = false;
    let held = false;
    const observer = new IntersectionObserver((entries) => {
      const now = entries.at(-1)?.isIntersecting ?? false;
      if (now && !held) {
        // Refused, as an iPhone saving power does: it plays when pressed.
        video.play().catch(() => {});
      } else if (!now && shown) {
        held = video.paused;
        video.pause();
      }
      shown = now;
    });
    observer.observe(video);
    return () => {
      observer.disconnect();
      video.pause();
    };
  }, [on]);
  return ref;
}

type PlayerProps = {
  part: VideoPart;
  media: Materials['media'];
  /** Starts by itself: muted, since browsers refuse sound nobody asked for. Its controls turn the sound on. */
  auto?: boolean;
};

const loops = (part: VideoPart) => part.loop !== false;

function Player({ part, media, auto = false }: PlayerProps) {
  const ref = useAutoplay(auto);
  return (
    <video
      ref={ref}
      className="deck-media"
      src={media[part.src]}
      poster={part.poster && media[part.poster]}
      aria-label={part.title}
      controls={!exporting}
      muted={auto}
      loop={loops(part)}
      playsInline
      preload="metadata"
    />
  );
}

/** The video large over the page. The browser's own dialog holds the focus, and Esc closes it. It is outside the slide, whose scale would shrink it and its close button. */
function VideoDialog({
  part,
  media,
  onClose,
}: {
  part: VideoPart;
  media: Materials['media'];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    // Refused, or closed before it starts: the video's own controls still play it.
    dialog.current
      ?.querySelector('video')
      ?.play()
      .catch(() => {});
  }, []);
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click beside the video closes it; Esc is the dialog's own
    <dialog
      ref={dialog}
      className="deck-dialog"
      aria-label={part.title}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <Player part={part} media={media} />
      <Button
        className="deck-dialog-close"
        icon="x-close"
        aria-label="Close the video"
        onClick={() => dialog.current?.close()}
      />
    </dialog>,
    document.body,
  );
}

/** What stands on the slide for a video that plays large: with `auto` the video itself, silent. Else its poster, or a frame a second in, since a first frame is often black. */
function VideoFace({ part, media, auto = false }: PlayerProps) {
  const ref = useAutoplay(auto);
  if (part.poster && !auto) return <img className="deck-media" src={media[part.poster]} alt="" />;
  return (
    <video
      ref={ref}
      className="deck-media"
      src={part.poster ? media[part.src] : `${media[part.src]}#t=1`}
      poster={part.poster && media[part.poster]}
      muted
      loop={loops(part)}
      playsInline
      preload="metadata"
    />
  );
}

function Video({ part, materials: { media, still, plays } }: { part: VideoPart; materials: Materials }) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const auto = plays === true && part.autoplay !== false && !reduced;
  if (!part.src) return <Slot id={part.id} words={part.title} />;
  if (still) return <VideoFace part={part} media={media} />;
  if (exporting || part.play !== 'modal')
    return (
      <div id={domId(part.id)} className="deck-video">
        <Player part={part} media={media} auto={auto} />
      </div>
    );
  return (
    <div id={domId(part.id)} className="deck-video">
      <button
        type="button"
        className="deck-play"
        aria-label={`Play ${part.title}`}
        // At once, so play() runs inside the tap: Safari refuses sound after it.
        onClick={() => flushSync(() => setOpen(true))}
      >
        <VideoFace part={part} media={media} auto={auto && !open} />
        <span className="deck-play-mark" aria-hidden="true" />
      </button>
      {open ? <VideoDialog part={part} media={media} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

const Shape = ({ part }: { part: ShapePart }) => (
  <div
    id={domId(part.id)}
    className="deck-shape"
    style={{ background: color(part.fill), borderRadius: part.shape === 'ellipse' ? '50%' : part.radius }}
  />
);

/** A prototype of the project, live. Its page leaves the hub's own parts out (shell/main.tsx). */
const Embed = ({ part }: { part: PrototypePart }) => (
  <iframe
    id={domId(part.id)}
    className="deck-embed"
    src={embedUrl(import.meta.env.BASE_URL, part)}
    title={part.title}
  />
);

function Grid({ part, materials }: { part: GridPart; materials: Materials }) {
  return (
    <div
      id={domId(part.id)}
      className="deck-grid"
      style={{ gridTemplateColumns: `repeat(${part.columns}, minmax(0, 1fr))`, gap: part.gap }}
    >
      {part.items.map((item) => (
        <div
          key={item.id}
          className="deck-cell"
          style={item.type === 'text' ? undefined : { aspectRatio: part.ratio ?? 16 / 9 }}
        >
          <Drawn part={item} materials={materials} />
        </div>
      ))}
    </div>
  );
}

function Drawn({ part, materials }: { part: Part | GridPart; materials: Materials }): ReactNode {
  switch (part.type) {
    case 'text':
      return <Text part={part} styles={materials.styles} />;
    case 'image':
      return <Picture part={part} media={materials.media} />;
    case 'video':
      return <Video part={part} materials={materials} />;
    case 'shape':
      return <Shape part={part} />;
    case 'prototype':
      return materials.still ? <Slot id={part.id} words={part.title} /> : <Embed part={part} />;
    case 'grid':
      return <Grid part={part} materials={materials} />;
  }
}

const placeCss = ({ x, y, width, height }: SlideElement): CSSProperties => ({
  left: x,
  top: y,
  width,
  height,
});

/**
 * One slide at its real size. The elements are drawn in order, a later one
 * over an earlier one. `stacked` is a rich deck's section on a narrow screen:
 * the elements one under the other, as wide as the screen.
 */
export function SlideView({
  slide,
  materials,
  stacked,
}: {
  slide: Slide;
  materials: Materials;
  stacked?: boolean;
}) {
  const background = color(slide.background);
  if (stacked)
    return (
      <div className="deck-stack" style={{ background }}>
        {stackOrder(slide.elements).map((element) => (
          <div
            key={element.id}
            className="deck-stacked"
            data-type={element.type}
            style={{ '--ratio': element.width / element.height } as CSSProperties}
          >
            <Drawn part={element} materials={materials} />
          </div>
        ))}
      </div>
    );
  return (
    <div className="deck-slide" style={{ background }}>
      {slide.elements.map((element) => (
        <div key={element.id} className="deck-element" style={placeCss(element)}>
          <Drawn part={element} materials={materials} />
        </div>
      ))}
    </div>
  );
}

/** How far something `width` by `height` scales to fit the space it has. */
export function useFit(ref: RefObject<HTMLElement | null>, width: number, height: number): number {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setFit(Math.min(el.clientWidth / width, el.clientHeight / height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, width, height]);
  return fit;
}
