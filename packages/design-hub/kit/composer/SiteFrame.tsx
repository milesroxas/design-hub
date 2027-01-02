// The website's own page in a frame, drawn by the website from the page as it stands here.
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { connect, tell } from './link';
import { actions, drawPage, hear, takers, useStore, workOf } from './store';

/** Takes what is dragged over the page: the frame is another origin, so the canvas is told where it is. */
function DropLayer({ scale, files, onDone }: { scale: number; files: boolean; onDone: () => void }) {
  const { drag } = useStore();
  const block = !files && drag !== null && drag.kind !== 'media';
  const over = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    tell({
      type: 'over',
      x: (e.clientX - box.left) / scale,
      y: (e.clientY - box.top) / scale,
      what: block ? 'block' : 'media',
      into: block ? takers() : [],
    });
  };
  const leave = () => {
    tell({ type: 'out' });
    onDone();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; Blocks, Layers and Media do the same by keyboard
    <div
      className="stage-drop"
      onDragOver={over}
      onDragLeave={leave}
      onDrop={(e) => {
        e.preventDefault();
        void actions.dropOnPage(e.dataTransfer.files);
        leave();
      }}
    />
  );
}

/** Whether a file from outside the browser is over the window. */
function useFilesOver() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const enter = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) setOver(true);
    };
    // A file let go beside the page would otherwise open in place of the composer.
    const keep = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const done = (e: globalThis.DragEvent) => {
      keep(e);
      setOver(false);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragover', keep);
    addEventListener('drop', done);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragover', keep);
      removeEventListener('drop', done);
    };
  }, []);
  return [over, () => setOver(false)] as const;
}

/** Calls the page in the frame until it answers: the website may still be building it. */
function useSite(canvas: string) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const site = frame.current?.contentWindow;
    if (!site) return;
    const calling = setInterval(() => tell({ type: 'hello' }), 400);
    const hangUp = connect(site, new URL(canvas).origin, (message) => {
      if (message.type === 'ready') {
        clearInterval(calling);
        setConnected(true);
      }
      hear(message);
    });
    return () => {
      clearInterval(calling);
      hangUp();
    };
  }, [canvas]);
  return [frame, connected] as const;
}

const WAIT_MS = 8000;
function Waiting({ canvas, onRetry }: { canvas: string; onRetry: () => void }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="stage-wait">
      <p>{`Waiting for the website at ${new URL(canvas).host}.`}</p>
      {long ? (
        <>
          <p className="note">
            Start the website’s own dev server. If it is running, it may not have its compose page yet: ask
            Claude to set up the composer on the website.
          </p>
          <Button size="sm" label="Try again" onClick={onRetry} />
        </>
      ) : null}
    </div>
  );
}

const previewOf = (canvas: string) => `${canvas}${canvas.includes('?') ? '&' : '?'}preview`;

/** Keeps the page in the frame as the page here: what is on it, and what is selected. */
function usePage(connected: boolean, editing: boolean) {
  const store = useStore();
  const { site, selected, open } = store;
  const work = workOf(store);
  const data = work?.data;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the page is drawn when its data changes, and `work` is new on every render
  useEffect(() => {
    if (connected && work) drawPage(work);
  }, [connected, data, open?.key, site]);

  useEffect(() => {
    if (connected) tell({ type: 'select', id: editing ? selected : null });
  }, [connected, editing, selected]);
}

/** What lies over the page while composing: where a drop would go, and why a page did not draw. */
function Over({ scale }: { scale: number }) {
  const { drag, problem } = useStore();
  const [files, filesGone] = useFilesOver();
  return (
    <>
      {drag || files ? <DropLayer scale={scale} files={files} onDone={filesGone} /> : null}
      {problem ? (
        <p className="stage-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </>
  );
}

type Props = { canvas: string; editing: boolean; scale: number; onRetry: () => void };
export function SiteFrame({ canvas, editing, scale, onRetry }: Props) {
  const [frame, connected] = useSite(canvas);
  usePage(connected, editing);
  return (
    <>
      <iframe ref={frame} title="The page on the website" src={editing ? canvas : previewOf(canvas)} />
      {connected && editing ? <Over scale={scale} /> : null}
      {connected ? null : <Waiting canvas={canvas} onRetry={onRetry} />}
    </>
  );
}
