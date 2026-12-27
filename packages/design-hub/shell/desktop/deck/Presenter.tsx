// The window only the person presenting sees: the slide that is on, the one
// after it, and what to say. The slides themselves are the deck's own page in
// another window (present.ts).
import { useHashRoute } from '@kit/hooks';
import { pinAppearance } from '@kit/prefs';
import { materialsOf, SlideView, useFit } from '@kit/Slide';
import { Button } from '@kit/ui';
import { useEffect, useMemo, useRef } from 'react';
import { type Slide, sizeOf, slideAt, slideHash } from '../../../core/deck';
import { joinPresentation, tellPresenting } from './present';
import { type Loaded, useLoaded } from './useEditor';
import './editor.css';

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  PageDown: 1,
  ' ': 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  PageUp: -1,
};

function Drawn({ loaded, slide }: { loaded: Loaded; slide: Slide }) {
  const { deck } = loaded.doc;
  const { media, mediaAt } = loaded.beside;
  const stage = useRef<HTMLDivElement>(null);
  const { width, height } = sizeOf(deck.format, slide);
  const fit = useFit(stage, width, height);
  const materials = useMemo(
    () => ({
      ...materialsOf(
        deck,
        Object.fromEntries(media.map((name) => [name, mediaAt + encodeURIComponent(name)])),
      ),
      still: true,
    }),
    [deck, media, mediaAt],
  );
  return (
    <div className="ed-drawn" ref={stage} inert>
      <div className="ed-slide" style={{ width: width * fit, height: height * fit }}>
        <div className="ed-zoom" style={{ width, height, zoom: fit || undefined }}>
          <SlideView slide={slide} materials={materials} />
        </div>
      </div>
    </div>
  );
}

function Notes({ prototype, loaded }: { prototype: string; loaded: Loaded }) {
  const { deck, notes } = loaded.doc;
  const { hash, go } = useHashRoute('');
  const at = slideAt(deck, hash);
  const last = deck.slides.length - 1;
  const [slide, next] = [deck.slides[at], deck.slides[at + 1]];
  useEffect(() => joinPresentation(prototype), [prototype]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = STEPS[e.key];
      const to = deck.slides[slideAt(deck, location.hash) + (by ?? 0)];
      if (!by || !to) return;
      e.preventDefault();
      go(slideHash(to.id));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [deck, go]);

  return (
    <div className="ed-presenter">
      <section aria-label="On screen now">
        <h2 className="sys">
          {at + 1} of {last + 1}: {slide.name}
        </h2>
        <Drawn loaded={loaded} slide={slide} />
      </section>
      <section aria-label="Next">
        <h2 className="sys">{next ? `Next: ${next.name}` : 'This is the last slide'}</h2>
        {next ? <Drawn loaded={loaded} slide={next} /> : null}
      </section>
      <section className="ed-say sys" aria-label="Speaker notes" aria-live="polite">
        {notes[slide.id] || <span className="ed-none">No notes for this slide.</span>}
      </section>
      <footer className="ed-bar sys">
        <div className="ed-bar-end">
          <Button label="Back" disabled={at === 0} onClick={() => go(slideHash(deck.slides[at - 1].id))} />
          <Button
            kind="primary"
            label="Next"
            disabled={at === last}
            onClick={() => go(slideHash(deck.slides[at + 1].id))}
          />
        </div>
        <Button label="End" onClick={() => tellPresenting({ prototype, at: null })} />
      </footer>
    </div>
  );
}

export function Presenter({ prototype }: { prototype: string }) {
  const { loaded } = useLoaded(prototype);
  useEffect(() => {
    pinAppearance('light');
    return () => pinAppearance(null);
  }, []);
  return loaded && 'doc' in loaded ? <Notes prototype={prototype} loaded={loaded} /> : null;
}
