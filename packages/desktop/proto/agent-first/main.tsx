// PROTOTYPE, thrown away after the pick: three shapes for the app with the agent first, and the
// app as it is today. Run the example's hub and this package's dev server; see NOTES.md.

import {
  type ComponentType,
  StrictMode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { call } from '../../src/api.ts';
import '../../src/tokens.css';
import '../../src/app.css';
import '../../src/chat.css';
import '../../src/canvas/canvas.css';
import '../../src/inspect/inspect.css';
import './proto.css';
import './combined.css';
import './picker.css';
import { Combined } from './Combined.tsx';
import { Command } from './Command.tsx';
import { Desk } from './Desk.tsx';
import { HUB_URL, PROTOS, relaunch } from './data.ts';
import { Said } from './shared.tsx';
import { Threads } from './Threads.tsx';

const today = new URLSearchParams({
  hub: new URL(HUB_URL).port,
  prototypes: JSON.stringify(PROTOS.map(({ slug, title }) => ({ slug, title }))),
});
/** The app as it is, untouched, in a window of its own. */
const Today = () => (
  <iframe
    className="today"
    title="Design Hub today"
    src={`/?${today}`}
    onLoad={(event) => event.currentTarget.contentDocument?.documentElement.classList.add('in-app')}
  />
);

const VARIANTS: { name: string; Part: ComponentType }[] = [
  { name: 'Today', Part: Today },
  { name: 'Threads', Part: Threads },
  { name: 'Command', Part: Command },
  { name: 'Desk', Part: Desk },
  { name: 'Combined', Part: Combined },
];

const first = () => {
  const n = Number(new URLSearchParams(location.search).get('v')) || VARIANTS.length;
  return n >= 1 && n <= VARIANTS.length ? n - 1 : 0;
};

function Picker({ at, onGo, onReplay }: { at: number; onGo: (n: number) => void; onReplay: () => void }) {
  const root = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);
  const place = useCallback(() => {
    const el = root.current?.querySelectorAll<HTMLElement>('.proto-picker-item')[at];
    if (!el || !highlight.current) return;
    highlight.current.style.width = `${el.offsetWidth}px`;
    highlight.current.style.transform = `translateX(${el.offsetLeft}px)`;
  }, [at]);
  useLayoutEffect(place, [place]);
  useEffect(() => {
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [place]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <nav
      className="proto-picker"
      aria-label="Prototype variants"
      data-position="top"
      ref={root}
      data-ready={ready || undefined}
    >
      <span className="proto-picker-highlight" aria-hidden="true" ref={highlight} />
      {VARIANTS.map(({ name }, n) => (
        <button
          key={name}
          type="button"
          className="proto-picker-item"
          data-active={n === at || undefined}
          aria-current={n === at || undefined}
          onClick={() => onGo(n)}
        >
          {name}
        </button>
      ))}
      <span className="proto-picker-divider" aria-hidden="true" />
      <button
        type="button"
        className="proto-picker-item proto-picker-replay"
        aria-label="Replay animation (R)"
        onClick={onReplay}
      >
        ↻
      </button>
    </nav>
  );
}

function Harness() {
  const [at, setAt] = useState(first);
  const [plays, setPlays] = useState(0);
  const go = useCallback((n: number) => {
    setAt(n);
    const url = new URL(location.href);
    url.searchParams.set('v', String(n + 1));
    history.replaceState(null, '', url);
  }, []);
  const replay = useCallback(() => {
    relaunch();
    setPlays((n) => n + 1);
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const on = event.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(on.tagName) || on.isContentEditable) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const n = Number.parseInt(event.key, 10);
      if (n >= 1 && n <= VARIANTS.length) go(n - 1);
      else if (event.key === 'ArrowRight') go((at + 1) % VARIANTS.length);
      else if (event.key === 'ArrowLeft') go((at - 1 + VARIANTS.length) % VARIANTS.length);
      else if (event.key === 'r' || event.key === 'R') replay();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [at, go, replay]);
  const { Part, name } = VARIANTS[at];
  return (
    <>
      <main className="window" aria-label={name}>
        <div className="lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <Part key={`${at}-${plays}`} />
        <Said />
      </main>
      <Picker at={at} onGo={go} onReplay={replay} />
    </>
  );
}

document.documentElement.classList.add('in-app');
// The mock's one chat waits on an answer, and would refuse to keep a hand edit.
void call('chat_answer', { id: 'k4', allow: true });
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
