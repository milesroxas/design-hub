// A presentation as its own link shows it (vite/deck-link.ts): the deck at
// the link itself, and each prototype on its slides at `<slug>/` below it,
// where the deck's frames look for them. Nothing of the hub is here, so
// nobody with the link can find anything else of the project.
import '@kit/tokens.css';
import '@kit/base.css';
import { deck, pages } from 'virtual:design-hub/deck-link';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { HARNESS } from '../../core/desktop';
import { exportControls } from '../controls';

const [slug = deck.slug] = location.pathname
  .slice(import.meta.env.BASE_URL.length)
  .split('/')
  .filter(Boolean);
const load = Object.hasOwn(pages, slug) ? pages[slug] : pages[deck.slug];
const Page = lazy(load);

const hidden = document.createElement('style');
hidden.textContent = `:is(${HARNESS}) { display: none !important; }`;
document.head.append(hidden);
document.title = deck.title;
exportControls();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  </StrictMode>,
);
