import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type DeckData, mediaOf, readDeck, sizeOf, slideAt, slideHash } from '../core/deck.ts';
import { scaledTo } from '../core/formats.ts';
import { Artboard, Board, exporting } from './Artboard';
import { useHashRoute } from './hooks';
import { pinAppearance, urlAppearance } from './prefs';
import { type Materials, materialsOf, SlideView, useFit } from './Slide';
import { Button } from './ui/Button';
import './deck.css';

/** Being given, in a window of its own (shell/desktop/deck/present.ts): the slide alone, edge to edge. */
const presenting = new URLSearchParams(location.search).has('present');

/** Written to a file (Artboard.tsx) or a picture (shell/desktop/shot.ts): a video holds its poster. */
const still = exporting || new URLSearchParams(location.search).has('shot');

type Shown = { deck: DeckData; materials: Materials };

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

/** On a page that scrolls the up and down arrows are the page's own. */
const PAGE_STEPS: Record<string, number> = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };

const stepOf = (e: KeyboardEvent, steps: Record<string, number>): number => {
  const held = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
  if (e.defaultPrevented || held || (e.target as Element).closest?.(OWNS_KEYS)) return 0;
  return steps[e.key] ?? 0;
};

function useSlideKeys(move: (by: number) => void, steps = STEPS) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = stepOf(e, steps);
      if (!by) return;
      e.preventDefault();
      move(by);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [move, steps]);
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

/** A deck has one look, the one its PDF is written in, whatever theme the person has. */
function useOneLook() {
  useLayoutEffect(() => {
    pinAppearance(urlAppearance() ?? 'light');
    return () => pinAppearance(null);
  }, []);
}

/** Under a 16:9 slide on a phone held upright, where it is too small to read. deck.css shows it there alone. */
const RotatePhone = () => (
  <p className="deck-rotate">
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <g className="deck-rotate-phone">
        <rect x="15" y="8" width="18" height="32" rx="3" />
        <path d="M22 36h4" />
      </g>
    </svg>
    Rotate your phone to view
  </p>
);

/** A phone, upright or on its side. The same line as in deck.css. */
const PHONE =
  '(pointer: coarse) and (orientation: portrait) and (max-width: 600px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)';
/** What a tap or a swipe already means something to: a link, a control, a video. */
const OWNS_TOUCH = 'a, button, input, textarea, select, video, dialog, iframe, [role="button"]';
/** How far a finger goes sideways, and in how long, to be a swipe. */
const SWIPE = { px: 40, ms: 700 };

const isOwned = (e: { target: EventTarget }) => (e.target as Element).closest(OWNS_TOUCH) !== null;

/** Which way a finger went, as a step through the slides, or 0 when it was no swipe. */
const swipeOf = (from: { x: number; y: number; at: number }, e: PointerEvent): number => {
  const x = e.clientX - from.x;
  const far = Math.abs(x) >= SWIPE.px && Math.abs(x) > Math.abs(e.clientY - from.y);
  return far && e.timeStamp - from.at < SWIPE.ms ? -Math.sign(x) : 0;
};

/**
 * A slide on a phone: a tap on its left third goes back and anywhere else goes
 * on, and a swipe does the same. The buttons show for a moment after each, so
 * that nothing covers a slide that fills the screen.
 */
function useTouch(move: (by: number) => void) {
  const [shown, setShown] = useState(false);
  const timer = useRef(0);
  const from = useRef<{ x: number; y: number; at: number } | null>(null);
  const show = useCallback((ms = 3000) => {
    setShown(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(false), ms);
  }, []);

  useEffect(() => {
    const sideways = matchMedia('(orientation: landscape)');
    const onTurn = () => show(1600);
    onTurn();
    sideways.addEventListener('change', onTurn);
    return () => {
      sideways.removeEventListener('change', onTurn);
      clearTimeout(timer.current);
    };
  }, [show]);

  const go = (by: number) => {
    show();
    move(by);
  };
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  const stage = {
    onClick: (e: MouseEvent) => {
      if (!matchMedia(PHONE).matches || isOwned(e)) return;
      go(e.clientX < innerWidth / 3 ? -1 : 1);
    },
    onPointerDown: (e: PointerEvent) => {
      from.current =
        e.isPrimary && !isOwned(e) && !zoomed() ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
    },
    onPointerUp: (e: PointerEvent) => {
      const by = from.current && matchMedia(PHONE).matches ? swipeOf(from.current, e) : 0;
      from.current = null;
      if (by) go(by);
    },
  };
  return { shown, show, stage };
}

function Show({ deck, materials }: Shown) {
  const { at, last, move } = useSlide(deck);
  useSlideKeys(move);
  useOneLook();
  const stage = useRef<HTMLDivElement>(null);
  const size = sizeOf(deck.format);
  const fit = useFit(stage, size.width, size.height);
  const touch = useTouch(move);
  const slide = deck.slides[at];

  return (
    <main className="deck" data-presenting={presenting || undefined}>
      <div className="deck-stage" ref={stage} {...touch.stage}>
        <section
          key={slide.id}
          className="deck-frame"
          style={{ ...scaledTo(size, fit || 1), visibility: fit ? undefined : 'hidden' }}
          aria-label={`Slide ${at + 1} of ${last + 1}: ${slide.name}`}
        >
          <SlideView slide={slide} materials={materials} />
        </section>
        {deck.format === 'slide' && !presenting ? <RotatePhone /> : null}
      </div>
      <nav
        className="deck-bar"
        aria-label="Slides"
        hidden={presenting}
        data-shown={touch.shown || undefined}
        onClickCapture={() => touch.show()}
      >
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

/** Under this width a section's elements stack: scaled down any further, its text is too small to read. */
const STACK_UNDER = 900;

/** The section at the top of the window: the last one that starts above its middle. */
const sectionNow = (deck: DeckData) =>
  Math.max(
    0,
    deck.slides.findLastIndex(({ id }) => {
      const top = document.getElementById(id)?.getBoundingClientRect().top;
      return top !== undefined && top < innerHeight / 2;
    }),
  );

/** A rich deck: one page of sections. The address follows the section in view, and opens at one. */
function Sections({ deck, materials }: Shown) {
  const page = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const { hash } = useHashRoute('');
  useOneLook();

  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const drawn = width > 0;
  // An address someone opened or followed. A scroll changes it without this.
  useLayoutEffect(() => {
    if (drawn && hash) document.getElementById(deck.slides[slideAt(deck, hash)].id)?.scrollIntoView();
  }, [drawn, hash, deck]);

  useEffect(() => {
    const onScroll = () => {
      const to = slideHash(deck.slides[sectionNow(deck)].id);
      if (location.hash !== to) history.replaceState(history.state, '', to);
    };
    addEventListener('scroll', onScroll, { passive: true });
    return () => removeEventListener('scroll', onScroll);
  }, [deck]);

  useSlideKeys(
    useCallback(
      (by: number) => {
        const to = Math.min(deck.slides.length - 1, Math.max(0, sectionNow(deck) + by));
        document.getElementById(deck.slides[to].id)?.scrollIntoView();
      },
      [deck],
    ),
    PAGE_STEPS,
  );

  const stacked = width < STACK_UNDER;
  return (
    <main className="deck-page" ref={page}>
      {drawn
        ? deck.slides.map((slide) => {
            const size = sizeOf(deck.format, slide);
            const scale = width / size.width;
            return (
              <section
                key={slide.id}
                id={slide.id}
                className="deck-section"
                aria-label={slide.name}
                style={stacked ? undefined : scaledTo(size, scale)}
              >
                <SlideView slide={slide} materials={materials} stacked={stacked} />
              </section>
            );
          })
        : null}
    </main>
  );
}

/** Every slide as an artboard, which `design-hub export` writes to one PDF. */
const Pages = ({ deck, materials }: Shown) => (
  <Board title="">
    {deck.slides.map((slide) => (
      <Artboard key={slide.id} format={deck.format === 'letter' ? 'letter' : 'slide'} name={slide.id}>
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

function readAll(source: unknown, files: Record<string, string>): Shown | { problems: string[] } {
  const read = readDeck(source);
  if ('problems' in read) return read;
  const materials = materialsOf(read.deck, files);
  const missing = mediaOf(read.deck).filter((name) => !Object.hasOwn(materials.media, name));
  if (missing.length) return { problems: missing.map((name) => `media/${name} is not in the deck's folder`) };
  return { deck: read.deck, materials: { ...materials, plays: !still } };
}

type DeckProps = {
  /** The deck's `deck.json`. */
  deck: unknown;
  /** The deck's `media/` folder, from `import.meta.glob`. */
  media?: Record<string, string>;
};

const NO_MEDIA: Record<string, string> = {};

/**
 * A presentation: one slide at a time, scaled to fit, each at an address of
 * its own (`#/<slide id>`). Arrow keys, Home, End and a clicker move through
 * it. A rich one is a page of sections instead. Under `design-hub export` a
 * deck of slides is every slide at its real size; a rich one has no pages.
 */
export function Deck({ deck, media = NO_MEDIA }: DeckProps) {
  const read = useMemo(() => readAll(deck, media), [deck, media]);
  if ('problems' in read) return <Problems problems={read.problems} />;
  const rich = read.deck.format === 'rich';
  if (exporting) return rich ? <Board title="">{null}</Board> : <Pages {...read} />;
  return rich ? <Sections {...read} /> : <Show {...read} />;
}
