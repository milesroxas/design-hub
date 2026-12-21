// The open project: the chat on the left, where the person works, with the project's
// prototypes behind a switch in its header; the hub the project itself serves beside it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Claude, call, type Frame, type Opened, on, type Prototype } from './api.ts';
import { Chat } from './Chat.tsx';
import { Back, Forward, Home, Reload } from './icons.tsx';

type Props = {
  project: Opened;
  claude: Claude | null;
  onClaude: () => Promise<unknown>;
  onClose: () => void;
};

/** A milestone's slug as words: `sample-site` is Sample site. */
const words = (slug: string) => {
  const said = slug.replace(/[-_]+/g, ' ').trim();
  return said.charAt(0).toUpperCase() + said.slice(1);
};

/** The prototypes under their milestones, in the order the project lists them; tools last. */
function groups(prototypes: Prototype[]): { name: string; items: Prototype[] }[] {
  const by = new Map<string, Prototype[]>();
  for (const p of prototypes) {
    const name = p.feature ? words(p.feature) : p.kind === 'tool' ? 'Tools' : 'Other';
    by.set(name, [...(by.get(name) ?? []), p]);
  }
  const all = [...by].map(([name, items]) => ({ name, items }));
  return [...all.filter((g) => g.name !== 'Tools'), ...all.filter((g) => g.name === 'Tools')];
}

export function Workspace({ project, claude, onClaude, onClose }: Props) {
  const [prototypes, setPrototypes] = useState(project.prototypes);
  const [frame, setFrame] = useState<Frame | null>(null);
  // The frame's address as the app set it. The hub moves inside the frame on its own after
  // that; `frame` says where it is.
  const [src, setSrc] = useState(`${project.url}/`);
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
      const href = project.url + (path.startsWith('/') ? path : `/${path}`);
      const frame = element.current?.contentWindow;
      if (talks.current && frame) {
        frame.postMessage({ dh: 'to', href }, project.url);
      } else {
        setTrail({ list: [], at: -1 });
        setSrc(href);
        setLoads((n) => n + 1);
      }
    },
    [project.url],
  );

  const go = (delta: -1 | 1) => {
    moving.current = delta;
    element.current?.contentWindow?.postMessage({ dh: 'go', delta }, project.url);
  };

  useEffect(() => on('hub://show', show), [show]);

  // What the hub's frame says (src-tauri/src/frame.js): where it is, and links that leave it.
  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (event.origin !== project.url || event.source !== element.current?.contentWindow) return;
      const said = event.data;
      if (said?.dh === 'frame' && typeof said.href === 'string') {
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
            const list = had.list.with(to, next.href);
            return { list, at: to };
          }
          return { list: [...had.list.slice(0, had.at + 1), next.href], at: had.at + 1 };
        });
        moving.current = 0;
        call('set_frame', { frame: next });
      } else if (said?.dh === 'open' && typeof said.href === 'string') {
        call('open_web', { url: said.href });
      }
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  }, [project.url]);

  // A prototype the agent made shows in the list when the window is looked at again.
  useEffect(() => {
    const read = () => call('prototypes').then(setPrototypes);
    addEventListener('focus', read);
    return () => removeEventListener('focus', read);
  }, []);

  const reload = () => {
    // Reload where the hub is now, not where the app last sent it. A new frame: this works
    // when the page in it is one that cannot hear the app, such as an error page.
    talks.current = false;
    // A new frame has no past.
    setTrail({ list: [], at: -1 });
    if (frame) setSrc(frame.href);
    setLoads((n) => n + 1);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new frame starts the wait again
  useEffect(() => {
    setSilent(false);
    const wait = setTimeout(() => setSilent(!talks.current), 6000);
    return () => clearTimeout(wait);
  }, [loads]);

  const path = frame ? frame.href.slice(project.url.length) || '/' : '/';
  const current = path.split(/[/?#]/)[1] ?? '';
  const grouped = useMemo(() => groups(prototypes), [prototypes]);
  // The page in the frame, as words: the prototype's title, else what the page calls itself.
  const here = prototypes.find((p) => p.slug === current)?.title || frame?.title || path;

  return (
    <div className="workspace">
      <Chat
        project={project}
        claude={claude}
        onClaude={onClaude}
        onClose={onClose}
        prototypes={
          <nav className="list" aria-label="Prototypes">
            <button
              type="button"
              className="list__item"
              aria-current={path === '/' ? 'page' : undefined}
              onClick={() => show('/')}
            >
              <Home />
              <span>Hub</span>
            </button>
            {grouped.length === 0 && (
              <p className="list__empty">
                No prototypes yet. Ask Claude for one in the chat, and it shows here.
              </p>
            )}
            {grouped.map((group) => (
              <section key={group.name} className="list__group">
                <h3>{group.name}</h3>
                {group.items.map((p) => (
                  <button
                    key={p.slug}
                    type="button"
                    className="list__item"
                    aria-current={current === p.slug ? 'page' : undefined}
                    onClick={() => show(`/${p.slug}/`)}
                  >
                    <span>{p.title || p.slug}</span>
                  </button>
                ))}
              </section>
            ))}
          </nav>
        }
      />
      <section className="stage" aria-label="Hub">
        <header className="stage__bar" data-tauri-drag-region>
          <div className="stage__moves">
            <button
              type="button"
              className="icon-button"
              onClick={() => go(-1)}
              disabled={trail.at <= 0}
              aria-label="Back"
              data-tip="Back"
            >
              <Back />
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={() => go(1)}
              disabled={trail.at >= trail.list.length - 1}
              aria-label="Forward"
              data-tip="Forward"
            >
              <Forward />
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={reload}
              aria-label="Reload the hub"
              data-tip="Reload"
            >
              <Reload />
            </button>
          </div>
          <nav className="crumbs" aria-label="Where the hub is">
            <button
              type="button"
              className="crumbs__one"
              onClick={() => show('/')}
              aria-current={path === '/' ? 'page' : undefined}
            >
              {project.name}
            </button>
            {path !== '/' && (
              <>
                <span className="crumbs__gap" aria-hidden="true">
                  /
                </span>
                <span className="crumbs__here" aria-current="page">
                  {here}
                </span>
              </>
            )}
          </nav>
        </header>
        <div className="stage__hold">
          <iframe
            key={loads}
            ref={element}
            className="stage__frame"
            src={src}
            title={`${project.name} hub`}
            allow="clipboard-read; clipboard-write; fullscreen"
          />
          {silent && (
            <div className="stage__silent" role="alert">
              <h2>The hub did not answer</h2>
              <p>
                The project’s dev server may have stopped. Reload, or close the project and open it again.
              </p>
              <button type="button" className="button" onClick={reload}>
                Reload
              </button>
            </div>
          )}
        </div>
      </section>
      {/* The right rail is kept for slice 2: properties of the selected element. */}
    </div>
  );
}
