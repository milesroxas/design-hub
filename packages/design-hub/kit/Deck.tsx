import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type DeckData,
  type GridPart,
  type ImagePart,
  mediaOf,
  type Part,
  readDeck,
  type ShapePart,
  type Slide,
  type SlideElement,
  slideAt,
  slideHash,
  TEXT_STYLES,
  type TextPart,
  type TextStyle,
  type VideoPart,
} from '../core/deck.ts';
import { FORMATS } from '../core/formats.ts';
import { Artboard, Board, exporting } from './Artboard';
import { useHashRoute } from './hooks';
import { pinAppearance, urlAppearance } from './prefs';
import { Button } from './ui/Button';
import './deck.css';

const { width: WIDTH, height: HEIGHT } = FORMATS.slide;

/** Where a deck's elements find what they are drawn with: its text styles, and each media file's address. */
type Materials = { styles: Record<string, TextStyle>; media: Record<string, string> };

const color = (token: string | undefined) => (token ? `var(${token})` : undefined);
/** An element's own id on the page. A review comment's path stops at it, so reordering slides moves no comment. */
const domId = (id: string) => `s-${id}`;

const textCss = (part: TextPart, style: TextStyle): CSSProperties => ({
  fontSize: style.size,
  lineHeight: `${style.line}px`,
  fontWeight: style.weight,
  letterSpacing: style.tracking === undefined ? undefined : `${style.tracking}em`,
  fontFamily: color(style.font),
  color: color(part.color ?? style.color),
  textAlign: part.align,
});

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

function Player({
  part,
  media,
  ...rest
}: {
  part: VideoPart;
  media: Materials['media'];
  autoPlay?: boolean;
}) {
  return (
    <video
      className="deck-media"
      src={media[part.src]}
      poster={part.poster && media[part.poster]}
      aria-label={part.title}
      controls={!exporting}
      playsInline
      preload="metadata"
      {...rest}
    />
  );
}

/** The video large over the page. The browser's own dialog holds the focus, and Esc closes it. */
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
  useLayoutEffect(() => dialog.current?.showModal(), []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click beside the video closes it; Esc is the dialog's own
    <dialog
      ref={dialog}
      className="deck-dialog"
      aria-label={part.title}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <Player part={part} media={media} autoPlay />
      <Button
        className="deck-dialog-close"
        icon="x-close"
        aria-label="Close the video"
        onClick={() => dialog.current?.close()}
      />
    </dialog>
  );
}

/** What stands on the slide for a video that plays large: its poster, or a frame a second in, since a first frame is often black. */
function VideoFace({ part, media }: { part: VideoPart; media: Materials['media'] }) {
  if (part.poster) return <img className="deck-media" src={media[part.poster]} alt="" />;
  return <video className="deck-media" src={`${media[part.src]}#t=1`} muted playsInline preload="metadata" />;
}

function Video({ part, media }: { part: VideoPart; media: Materials['media'] }) {
  const [open, setOpen] = useState(false);
  if (!part.src) return <Slot id={part.id} words={part.title} />;
  if (exporting || part.play !== 'modal')
    return (
      <div id={domId(part.id)} className="deck-video">
        <Player part={part} media={media} />
      </div>
    );
  return (
    <div id={domId(part.id)} className="deck-video">
      <button
        type="button"
        className="deck-play"
        aria-label={`Play ${part.title}`}
        onClick={() => setOpen(true)}
      >
        <VideoFace part={part} media={media} />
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
      return <Video part={part} media={materials.media} />;
    case 'shape':
      return <Shape part={part} />;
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

/** One slide at its real size. The elements are drawn in order, a later one over an earlier one. */
function SlideView({ slide, materials }: { slide: Slide; materials: Materials }) {
  return (
    <div className="deck-slide" style={{ background: color(slide.background) }}>
      {slide.elements.map((element) => (
        <div key={element.id} className="deck-element" style={placeCss(element)}>
          <Drawn part={element} materials={materials} />
        </div>
      ))}
    </div>
  );
}

/** How far a slide scales to fit the space it has. */
function useFit(ref: RefObject<HTMLElement | null>): number {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setFit(Math.min(el.clientWidth / WIDTH, el.clientHeight / HEIGHT));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return fit;
}

/** How far each key moves. Page Up and Page Down are what a presenter's clicker sends. */
const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  PageDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  PageUp: -1,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
};
/** What an arrow key already means something to: a field, a playing video, an open menu or dialog. */
const OWNS_KEYS =
  'input, textarea, select, video, dialog, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="menu"], [role="listbox"], [role="dialog"], [role="slider"]';

const stepOf = (e: KeyboardEvent): number => {
  const held = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
  if (e.defaultPrevented || held || (e.target as Element).closest?.(OWNS_KEYS)) return 0;
  return STEPS[e.key] ?? 0;
};

function useSlideKeys(move: (by: number) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = stepOf(e);
      if (!by) return;
      e.preventDefault();
      move(by);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [move]);
}

/** The slide that is open, kept in the page's address so a link and a comment open the same one. */
function useSlide(deck: DeckData) {
  const { hash, go } = useHashRoute('');
  const at = slideAt(deck, hash);
  const last = deck.slides.length - 1;
  const move = useMemo(
    // From the address itself: it changes at once, and the page a moment later, so a quick second press counts.
    () => (by: number) => {
      const to = Math.min(last, Math.max(0, slideAt(deck, location.hash) + by));
      go(slideHash(deck.slides[to].id));
    },
    [deck, last, go],
  );
  return { at, last, move };
}

function Show({ deck, materials }: { deck: DeckData; materials: Materials }) {
  const { at, last, move } = useSlide(deck);
  useSlideKeys(move);
  const stage = useRef<HTMLDivElement>(null);
  const fit = useFit(stage);
  const slide = deck.slides[at];

  // A deck has one look, the one its PDF is written in, whatever theme the person has.
  useLayoutEffect(() => {
    pinAppearance(urlAppearance() ?? 'light');
    return () => pinAppearance(null);
  }, []);

  return (
    <main className="deck">
      <div className="deck-stage" ref={stage}>
        <section
          key={slide.id}
          className="deck-frame"
          style={{
            width: WIDTH,
            height: HEIGHT,
            zoom: fit || undefined,
            visibility: fit ? undefined : 'hidden',
          }}
          aria-label={`Slide ${at + 1} of ${last + 1}: ${slide.name}`}
        >
          <SlideView slide={slide} materials={materials} />
        </section>
      </div>
      <nav className="deck-bar" aria-label="Slides">
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-left"
          aria-label="Previous slide"
          disabled={at === 0}
          onClick={() => move(-1)}
        />
        <span className="deck-count" aria-live="polite">
          {at + 1} / {last + 1}
        </span>
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-right"
          aria-label="Next slide"
          disabled={at === last}
          onClick={() => move(1)}
        />
      </nav>
    </main>
  );
}

/** Every slide as an artboard, which `design-hub export` writes to one PDF. */
const Pages = ({ deck, materials }: { deck: DeckData; materials: Materials }) => (
  <Board title="">
    {deck.slides.map((slide) => (
      <Artboard key={slide.id} format="slide" name={slide.id}>
        <SlideView slide={slide} materials={materials} />
      </Artboard>
    ))}
  </Board>
);

function Problems({ problems }: { problems: string[] }) {
  useEffect(() => {
    console.error(`deck.json has problems:\n${problems.join('\n')}`);
  }, [problems]);
  return (
    <main className="deck-problems">
      <h1>This deck can't be shown yet</h1>
      <p>Fix these in deck.json:</p>
      <ul>
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </main>
  );
}

/** `import.meta.glob`'s keys are paths (`./media/tour.mp4`); a deck names the file alone. */
const byName = (media: Record<string, string>) =>
  Object.fromEntries(Object.entries(media).map(([path, url]) => [path.split('/').at(-1), url]));

type Read = { deck: DeckData; materials: Materials } | { problems: string[] };

function readAll(source: unknown, files: Record<string, string>): Read {
  const read = readDeck(source);
  if ('problems' in read) return read;
  const media = byName(files);
  const missing = mediaOf(read.deck).filter((name) => !Object.hasOwn(media, name));
  if (missing.length) return { problems: missing.map((name) => `media/${name} is not in the deck's folder`) };
  return { deck: read.deck, materials: { media, styles: { ...TEXT_STYLES, ...read.deck.styles } } };
}

type DeckProps = {
  /** The deck's `deck.json`. */
  deck: unknown;
  /** The deck's `media/` folder, from `import.meta.glob`. */
  media?: Record<string, string>;
};

const NO_MEDIA: Record<string, string> = {};

/**
 * A presentation: one 16:9 slide at a time, scaled to fit, each at an address
 * of its own (`#/<slide id>`). Arrow keys, Home, End and a clicker move
 * through it. Under `design-hub export` it is every slide at its real size.
 */
export function Deck({ deck, media = NO_MEDIA }: DeckProps) {
  const read = useMemo(() => readAll(deck, media), [deck, media]);
  if ('problems' in read) return <Problems problems={read.problems} />;
  return exporting ? <Pages {...read} /> : <Show {...read} />;
}
