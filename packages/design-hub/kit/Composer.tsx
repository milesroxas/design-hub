// A page of a website, composed from the website's own blocks and drawn by the
// website itself, in a window of its own. `canvas` is the address of the
// website's development-only compose page (the miles-compose skill adds it).
// It runs in `pnpm dev` alone: it talks to the website on this computer and
// keeps its pages in the project.
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PAGE } from '../core/composer/protocol.ts';
import { Bar, PageMenu, type Width } from './composer/Bar';
import { LeftPanel } from './composer/LeftPanel';
import { RightPanel } from './composer/RightPanel';
import { SiteFrame } from './composer/SiteFrame';
import { actions, readState, saveNow, useStore, workOf } from './composer/store';
import { Button } from './ui/Button';
import { OverlayHost } from './ui/Overlay';
import { Toaster } from './ui/Toast';
import './composer.css';

/** The window each width stands for: a site may size its first screen by the height. */
const WINDOWS: Record<Width, { w: number; h: number }> = {
  desktop: { w: 1440, h: 900 },
  tablet: { w: 834, h: 1112 },
  phone: { w: 390, h: 844 },
};

const LAYERS = '[role="dialog"], [role="menu"], [role="listbox"]';
const typing = (e: KeyboardEvent) =>
  e.target instanceof Element &&
  e.target.closest(`input, textarea, select, [contenteditable="true"], ${LAYERS}`);

type Keys = { preview: boolean; setPreview: (on: boolean) => void };

function stepBack(e: KeyboardEvent, { preview, setPreview }: Keys) {
  if (e.defaultPrevented || document.querySelector(LAYERS)) return;
  if (preview) setPreview(false);
  else if (typing(e)) (e.target as HTMLElement).blur();
  else actions.select(null);
}

/** What ⌘ or Ctrl with this key does. */
function commandFor(key: string, shift: boolean, block: string | null): (() => void) | null {
  if (key === 's') return () => void saveNow();
  if (key === 'z') return shift ? actions.redo : actions.undo;
  return key === 'd' && block ? () => actions.duplicate(block) : null;
}

function blockKeyFor(key: string, alt: boolean, block: string): (() => void) | null {
  if (alt && key === 'arrowup') return () => actions.nudge(block, -1);
  if (alt && key === 'arrowdown') return () => actions.nudge(block, 1);
  return key === 'delete' || key === 'backspace' ? () => actions.remove(block) : null;
}

function plainFor(e: KeyboardEvent, key: string, { preview, setPreview }: Keys, block: string | null) {
  if (key === 'p' && !e.altKey) return () => setPreview(!preview);
  const take = preview || e.altKey ? undefined : readState().doc?.takes[Number(key) - 1];
  if (take) return () => actions.showTake(take.id);
  return block ? blockKeyFor(key, e.altKey, block) : null;
}

const commandOf = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
const isOurs = (e: KeyboardEvent, key: string) => !typing(e) || (commandOf(e) && key === 's');

function runFor(e: KeyboardEvent, key: string, keys: Keys) {
  const { selected } = readState();
  const block = keys.preview || selected === PAGE ? null : selected;
  return commandOf(e) ? commandFor(key, e.shiftKey, block) : plainFor(e, key, keys, block);
}

function useKeys(preview: boolean, setPreview: (on: boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'escape') return stepBack(e, { preview, setPreview });
      const run = isOurs(e, key) && runFor(e, key, { preview, setPreview });
      if (!run) return;
      e.preventDefault();
      run();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [preview, setPreview]);
}

/** The room the stage has, so a 1440px page can be drawn inside it. */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, room] as const;
}

const WIDE = '(min-width: 1024px)';
function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const read = () => setWide(query.matches);
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return wide;
}

/** Nothing typed here is lost by closing the window: it is written first, or the browser asks. */
function useKept(prototype: string) {
  const { saving } = useStore();
  useEffect(() => void actions.start(prototype), [prototype]);
  useEffect(() => {
    const hidden = () => void (document.visibilityState === 'hidden' && saveNow());
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
  useEffect(() => {
    if (saving === 'kept') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [saving]);
}

type Room = { w: number; h: number };
const scaleFor = (width: Width, room: Room) =>
  Math.min(1, room.w / WINDOWS[width].w, room.h / WINDOWS[width].h) || 1;
const shape = (width: Width, scale: number, room: Room): CSSProperties => {
  const { w, h } = WINDOWS[width];
  return { width: w, height: h, transform: `scale(${scale})`, left: Math.max(0, (room.w - w * scale) / 2) };
};
const fullSize = (width: Width, wide: boolean): CSSProperties => ({
  width: width === 'desktop' || !wide ? '100%' : WINDOWS[width].w,
  height: '100%',
  marginInline: 'auto',
});

type StageProps = { canvas: string; width: Width; wide: boolean; composing: boolean };
/** The website's page: to scale while composing, at its own size in preview. */
function Stage({ canvas, width, wide, composing }: StageProps) {
  const { site, doc } = useStore();
  const [tries, setTries] = useState(0);
  const [stage, room] = useRoom();
  const scale = composing ? scaleFor(width, room) : 1;
  return (
    <main className="stage" ref={stage}>
      <div className="stage-frame" style={composing ? shape(width, scale, room) : fullSize(width, wide)}>
        <SiteFrame
          key={`${composing}-${tries}`}
          canvas={canvas}
          editing={composing}
          scale={scale}
          onRetry={() => setTries(tries + 1)}
        />
      </div>
      {site && !doc ? (
        <div className="stage-wait stage-choose">
          <p>Open a page of the website, or start a blank one.</p>
          <PageMenu label="Choose a page" />
        </div>
      ) : null}
    </main>
  );
}

const Narrow = ({ when }: { when: boolean }) =>
  when ? (
    <p className="narrow">Composing needs a window at least 1024px wide. This is the page alone.</p>
  ) : null;

function Window({ prototype, canvas }: Props) {
  const work = workOf(useStore());
  const [width, setWidth] = useState<Width>('desktop');
  const [preview, setPreview] = useState(false);
  const wide = useWide();
  useKeys(preview, setPreview);
  useKept(prototype);
  const composing = wide && !preview;
  const shown = composing ? work : null;
  return (
    <div className="composer" data-composing={shown ? '' : undefined}>
      <h1 className="sr-only">Page composer</h1>
      {shown && <Bar work={shown} width={width} setWidth={setWidth} onPreview={() => setPreview(true)} />}
      {shown && <LeftPanel work={shown} />}
      <Narrow when={!wide} />
      <Stage canvas={canvas} width={width} wide={wide} composing={composing} />
      {shown && <RightPanel work={shown} />}
      {preview && wide ? (
        <Button size="sm" className="leave" label="Back to composing" onClick={() => setPreview(false)} />
      ) : null}
    </div>
  );
}

type Props = {
  /** The prototype's own folder, where its pages are kept. */
  prototype: string;
  /** The address of the website's compose page, `http://localhost:3000/compose`. */
  canvas: string;
};

export function Composer(props: Props) {
  if (!import.meta.env.DEV)
    return (
      <p className="composer-away">
        The composer runs on the computer that has this project and the website, with pnpm dev.
      </p>
    );
  return (
    <>
      <Window {...props} />
      <OverlayHost />
      <Toaster />
    </>
  );
}
