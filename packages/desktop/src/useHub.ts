// The hub's own frame: where it is, where it has been, and how the app moves it. The hub
// moves inside the frame on its own. Until `on` there is no frame yet; `frame.js` (src-tauri/src/) says where it went.

import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type Frame } from './api.ts';

/** How long the hub has to say where it is before the app says it is not answering. */
const SILENT_MS = 6000;

export function useHub(url: string, on: boolean) {
  const [frame, setFrame] = useState<Frame | null>(null);
  // The frame's address as the app set it.
  const [src, setSrc] = useState(`${url}/`);
  const [loads, setLoads] = useState(0);
  const element = useRef<HTMLIFrameElement>(null);
  // The frame was loaded and never said where it is: the hub is not answering.
  const [silent, setSilent] = useState(false);

  // Whether the frame has said where it is: then it takes messages, and moves as a browser
  // tab does, so Back leads out of a prototype.
  const talks = useRef(false);

  // Where the frame has been, as a browser tab keeps it, so Back and Forward are offered only
  // when there is somewhere to go. `moving` is the step the app just asked for.
  const [trail, setTrail] = useState<{ list: string[]; at: number }>({ list: [], at: -1 });
  const moving = useRef<-1 | 0 | 1>(0);

  const show = useCallback(
    (path: string) => {
      const href = url + (path.startsWith('/') ? path : `/${path}`);
      const frame = element.current?.contentWindow;
      if (talks.current && frame) {
        frame.postMessage({ dh: 'to', href }, url);
      } else {
        setTrail({ list: [], at: -1 });
        setSrc(href);
        setLoads((n) => n + 1);
      }
    },
    [url],
  );

  const go = useCallback(
    (delta: -1 | 1) => {
      moving.current = delta;
      element.current?.contentWindow?.postMessage({ dh: 'go', delta }, url);
    },
    [url],
  );

  // What the frame says: where it is.
  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (event.origin !== url || event.source !== element.current?.contentWindow) return;
      const said = event.data;
      if (said?.dh !== 'frame' || typeof said.href !== 'string') return;
      const next: Frame = {
        href: said.href,
        width: said.width,
        height: said.height,
        title: said.title ?? '',
      };
      talks.current = true;
      setSilent(false);
      setFrame(next);
      const step = moving.current;
      setTrail((had) => {
        if (had.list[had.at] === next.href) return had;
        const to = had.at + step;
        if (step !== 0 && had.list[to] !== undefined) {
          // A step back or forward: the list holds; a page that sent us elsewhere is kept.
          return { list: had.list.with(to, next.href), at: to };
        }
        return { list: [...had.list.slice(0, had.at + 1), next.href], at: had.at + 1 };
      });
      moving.current = 0;
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  }, [url]);

  // A link that leaves the hub, from any frame of it: a window of its own.
  useEffect(() => {
    const heard = (event: MessageEvent) => {
      const { data, origin } = event;
      if (origin === url && data?.dh === 'open' && typeof data.href === 'string')
        call('open_web', { url: data.href });
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  }, [url]);

  const reload = useCallback(() => {
    // Reload where the hub is now, not where the app last sent it. A new frame: this works
    // when the page in it is one that cannot hear the app, such as an error page.
    talks.current = false;
    // A new frame has no past.
    setTrail({ list: [], at: -1 });
    if (frame) setSrc(frame.href);
    setLoads((n) => n + 1);
  }, [frame]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new frame starts the wait again
  useEffect(() => {
    setSilent(false);
    if (!on) return;
    const wait = setTimeout(() => setSilent(!talks.current), SILENT_MS);
    return () => clearTimeout(wait);
  }, [loads, on]);

  return {
    element,
    src,
    loads,
    frame,
    silent,
    path: frame ? frame.href.slice(url.length) || '/' : '/',
    canBack: trail.at > 0,
    canForward: trail.at < trail.list.length - 1,
    show,
    go,
    reload,
  };
}
export type Hub = ReturnType<typeof useHub>;
