// PROTOTYPE. The work beside or behind the chat: the project's real page, or the app's own
// canvas when the person selects. Its tools are in one place, and only those that act now.
// The page is to use, the canvas is to select on: one switch where there were two.

import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CanvasView, nameOf } from '../../src/canvas/CanvasView.tsx';
import { SIZES, type Size, zoomedAt } from '../../src/canvas/layout.ts';
import { useBoards } from '../../src/canvas/useBoards.ts';
import type { Tell } from '../../src/contract.ts';
import { Close, Pointer } from '../../src/icons.tsx';
import { Controls, MovedDials } from '../../src/inspect/Controls.tsx';
import { Inspector } from '../../src/inspect/Inspector.tsx';
import { Pick } from '../../src/Pick.tsx';
import { selectionFor } from '../../src/screen.ts';
import { useBridge } from '../../src/useBridge.ts';
import { useKeys } from '../../src/useKeys.ts';
import { usePicture } from '../../src/usePicture.ts';
import { HUB, useStage } from '../../src/useStage.ts';
import { WholePage } from '../../src/WholePage.tsx';
import { acts, projectOf, protoOf, type Thread, viewOf } from './data.ts';
import { faceOf } from './faces.ts';
import { Dials, More } from './icons.tsx';
import { type Group, Menu } from './menu.tsx';
import { useRefocus } from './shared.tsx';

const PAGE = 'page';
/** What each prototype's page last said it has, kept while the page loads again. */
const known = new Map<string, { variants: string[]; panels: boolean }>();

function useSize(root: RefObject<HTMLElement | null>, on: unknown): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: another element when the work changes
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [root, on]);
  return size;
}

export function useWork(thread: Thread) {
  const project = projectOf(thread.project);
  const { url } = project;
  const { slug, look } = thread;
  const mode = slug === null ? 'hub' : look.mode;
  const root = useRef<HTMLDivElement>(null);
  const size = useSize(root, mode);
  const boards = useBoards(project.id, size);
  const heard = useRef<(id: string, said: Tell) => void>(() => {});
  const bridge = useBridge(
    url,
    useCallback((id: string, said: Tell) => heard.current(id, said), []),
  );
  const stage = useStage(boards, bridge, viewOf(thread));
  heard.current = stage.onTell;
  const [loads, setLoads] = useState(0);
  const [dials, setDials] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());

  const { open, canvas } = boards;
  useEffect(() => {
    if (mode === 'canvas' && slug) void open(slug);
  }, [mode, slug, open]);
  const { clear, setTool } = stage;
  useEffect(() => {
    // The canvas is to select on; the page beside the switch is to use.
    setTool('select');
    if (mode !== 'canvas') clear();
  }, [mode, clear, setTool]);

  const looked = mode === 'canvas' ? canvas?.boards.find((b) => b.id === canvas.active) : undefined;
  const whole = usePicture(looked ? [slug, looked.id, looked.variant, looked.width].join() : '', {
    state: JSON.stringify([stage.edits, stage.drafts]),
    unkept: stage.drafts.length > 0,
  });
  const covered = Boolean(looked && whole.picture);
  useKeys(mode === 'canvas' && !covered, boards, stage, size, thread.running);

  // What the page said, while it is still this prototype's page.
  const said = stage.pages[PAGE];
  const page = mode === 'page' && said?.url.includes(`/${slug}/`) ? said : undefined;
  if (slug && page) {
    // While it loads, a page says it has none.
    const had = known.get(slug);
    known.set(slug, {
      variants: page.variants?.length ? [...page.variants] : (had?.variants ?? []),
      panels: Boolean(page.panels?.length) || (had?.panels ?? false),
    });
  }
  const has = mode === 'page' && slug ? known.get(slug) : undefined;
  const covers = dials && Boolean(has?.panels);
  const picks =
    mode === 'canvas' &&
    !covered &&
    (stage.selected.length > 0 || Boolean(looked) || stage.drafts.length > 0);
  const shown = mode === 'canvas' && canvas?.slug === slug ? canvas : null;
  const selection = useMemo(
    () => (shown && slug ? selectionFor(slug, shown.boards, stage.selected) : null),
    [shown, slug, stage.selected],
  );
  return {
    thread,
    project,
    url,
    slug,
    mode,
    title: mode === 'hub' ? 'Hub' : (protoOf(slug)?.title ?? 'Hub'),
    variant: look.variant,
    page,
    root,
    size,
    boards,
    bridge,
    stage,
    loads,
    reload: () => setLoads((n) => n + 1),
    has,
    dials: covers,
    picks,
    /** Whether anything stands at the right of the work. */
    rail: covers || picks,
    setDials,
    folds: {
      folded,
      onFold: (key: string) =>
        setFolded((had) =>
          had.has(key) ? new Set([...had].filter((k) => k !== key)) : new Set([...had, key]),
        ),
    },
    looked,
    whole,
    covered,
    labels: selection?.labels ?? [],
  };
}
export type Work = ReturnType<typeof useWork>;

/** The page, the canvas, and the properties when something has them. */
export function WorkView({ work }: { work: Work }) {
  const { url, slug, mode, boards, bridge, stage, page } = work;
  const { canvas } = boards;
  const at = mode === 'hub' ? `${url}/` : `${url}/${slug}/?v=${work.variant}`;
  // Its last picture stands in until the page draws, so nothing opens on white.
  const [seen, setSeen] = useState('');
  const told = Boolean(page);
  useEffect(() => {
    const wait = setTimeout(() => setSeen(at), told ? 300 : 3500);
    return () => clearTimeout(wait);
  }, [at, told]);
  const drawn = mode !== 'page' || seen === at;
  return (
    <div className="work">
      <div className="stage__hold">
        <div className="stage__hub" data-hidden={mode === 'canvas' || undefined}>
          {!drawn && <img className="work__face" src={faceOf(slug)} alt="" />}
          <iframe
            data-coming={!drawn || undefined}
            key={`${at}${work.loads}`}
            ref={bridge.attach(mode === 'hub' ? HUB : PAGE)}
            className="stage__frame"
            src={at}
            title={work.title}
            allow="clipboard-read; clipboard-write; fullscreen"
          />
        </div>
        <CanvasView
          url={url}
          title={work.title}
          hidden={mode !== 'canvas'}
          covered={work.covered}
          boards={boards}
          stage={stage}
          bridge={bridge}
          size={work.size}
          root={work.root}
        />
        {work.looked && work.whole.picture && (
          <WholePage
            picture={work.whole.picture}
            title={nameOf(stage.pages[work.looked.id], work.title)}
            old={work.whole.old}
            onAgain={work.whole.take}
            onClose={work.whole.close}
          />
        )}
      </div>
      {work.picks && canvas && (
        <Inspector stage={stage} boards={boards} running={work.thread.running} onWhole={work.whole.take} />
      )}
      {work.dials && slug && (
        <aside className="rail" aria-label="Controls">
          <header className="rail__head rail__head--plain">
            <h2>Controls</h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Close controls"
              onClick={() => work.setDials(false)}
            >
              <Close />
            </button>
          </header>
          <div className="rail__scroll">
            <Controls slug={slug} id={PAGE} page={page} stage={stage} folds={work.folds} />
          </div>
          <MovedDials slug={slug} id={PAGE} page={page} stage={stage} running={work.thread.running} />
        </aside>
      )}
    </div>
  );
}

/** The work's variants, by name, when it has more than one. */
export function Variants({ work }: { work: Work }) {
  const names = work.has?.variants ?? [];
  if (names.length < 2) return null;
  const go = (variant: number) => acts.look(work.thread.id, { variant });
  if (names.length > 3)
    return (
      <Pick
        label="Variant"
        value={String(work.variant)}
        options={names.map((name, n) => ({ value: String(n + 1), label: name }))}
        onPick={(v) => go(Number(v))}
      />
    );
  return (
    <div className="segments segments--small" role="toolbar" aria-label="Variant">
      {names.map((name, n) => (
        <button
          key={name}
          type="button"
          className="segments__one"
          aria-pressed={work.variant === n + 1}
          onClick={() => go(n + 1)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** What acts on the work now: at most three buttons, and the rest in the last one. */
export function Tools({ work, more = [], hub = true }: { work: Work; more?: Group[]; hub?: boolean }) {
  const { mode, slug, boards, size, thread } = work;
  useRefocus(work.dials, 'dials');
  const look = (to: 'page' | 'canvas' | 'hub') => acts.look(thread.id, { mode: to });
  const groups: Group[] = [
    ...(mode === 'canvas'
      ? [
          {
            acts: [
              { label: 'Show all', keys: '⌘1', does: () => boards.fit() },
              {
                label: 'Actual size',
                keys: '⌘0',
                does: () => boards.setView((v) => zoomedAt(v, 1 / v.zoom, size.width / 2, size.height / 2)),
              },
            ],
          },
          {
            name: 'Add a size',
            acts: SIZES.map((s) => ({
              label: s.name,
              note: `${s.width} × ${s.height}`,
              does: () => boards.add({ width: s.width, height: s.height }),
            })),
          },
        ]
      : [
          {
            acts: [
              { label: 'Reload', does: work.reload },
              ...(hub && slug && mode === 'page'
                ? [{ label: 'Show the project’s hub', does: () => look('hub') }]
                : []),
            ],
          },
        ]),
    ...more,
  ];
  return (
    <div className="tools-now">
      {work.has?.panels && (
        <button
          type="button"
          className="icon-button"
          data-focus="dials"
          aria-pressed={work.dials}
          aria-label="Controls"
          data-tip="The prototype’s controls"
          data-tip-align="end"
          onClick={() => work.setDials((o) => !o)}
        >
          <Dials />
        </button>
      )}
      {mode === 'hub' && slug && (
        <button type="button" className="button button--small" onClick={() => look('page')}>
          Back to {protoOf(slug)?.title}
        </button>
      )}
      {mode !== 'hub' && (
        <button
          type="button"
          className="icon-button"
          aria-pressed={mode === 'canvas'}
          aria-label="Select on the canvas"
          data-tip={mode === 'canvas' ? 'Back to using it' : 'Select an element, compare sizes'}
          data-tip-align="end"
          onClick={() => look(mode === 'canvas' ? 'page' : 'canvas')}
        >
          <Pointer />
        </button>
      )}
      <Menu label="More" icon={<More />} groups={groups} />
    </div>
  );
}
