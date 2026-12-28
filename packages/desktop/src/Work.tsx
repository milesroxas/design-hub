// The work beside the chat: the prototype's own page, the app's canvas when the person selects on it,
// a presentation in its editor, or the project's hub. The page is to use, the canvas is to select on:
// one switch where there were two. A project keeps its pages, and what is not kept yet on its canvas,
// while the person is in another one.

import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { call, type Framed, type Opened, type Prototype, type Selection } from './api.ts';
import { CanvasView, nameOf } from './canvas/CanvasView.tsx';
import { SIZES, type Size, zoomedAt } from './canvas/layout.ts';
import { useBoards } from './canvas/useBoards.ts';
import type { Tell } from './contract.ts';
import { useRefocus } from './focus.ts';
import { Back, Close, Dials, Forward, More, Pointer } from './icons.tsx';
import { Controls, MovedDials } from './inspect/Controls.tsx';
import { Inspector } from './inspect/Inspector.tsx';
import { Face } from './Marks.tsx';
import { type Group, Menu } from './Menu.tsx';
import { Pick as Choice } from './Pick.tsx';
import { SidePanel } from './panels.tsx';
import { canvasBoard, deckBoard, hubBoard, pageBoard, selectionFor } from './screen.ts';
import { useBridge } from './useBridge.ts';
import type { Asked } from './useChats.ts';
import { DECK, useDeck } from './useDeck.ts';
import { type Hub, useHub } from './useHub.ts';
import { useKeys } from './useKeys.ts';
import { usePicture } from './usePicture.ts';
import { useServer } from './useServer.ts';
import { HUB, PAGE, useStage } from './useStage.ts';
import { WholePage } from './WholePage.tsx';

/** How the person, or Claude, left the work of a chat. */
export type Look = {
  /** Undefined until chosen: a presentation opens in its editor, and anything else as its page. */
  mode?: 'page' | 'select' | 'hub';
  variant: number;
  /** The place in the page, as the end of its address. */
  at: string;
  /** What Claude pointed at on the canvas. A new one each time. */
  wanted?: { variant: number | null; source: string | null };
};
export const LOOK: Look = { variant: 1, at: '' };

type Mode = 'hub' | 'page' | 'canvas' | 'deck';
const isDeck = (one: Prototype | undefined) => one?.context === 'deck';
function modeOf(look: Look, proto: Framed | undefined): Mode {
  if (!proto || look.mode === 'hub') return 'hub';
  if (look.mode === 'page') return 'page';
  if (isDeck(proto)) return 'deck';
  return look.mode === 'select' ? 'canvas' : 'page';
}

/** What the chat and the window need of the work. */
export type Picks = {
  folder: string;
  selection: Selection | null;
  unpick: (n: number) => void;
  point: (n: number | null) => void;
  /** Whether the properties stand at the right of the work. */
  rail: boolean;
};

type Props = {
  project: Opened;
  prototypes: readonly Framed[];
  /** The person is in this project, and the core has it in front: its commands act on it. */
  front: boolean;
  /** Whether it stands beside the chat. */
  shown: boolean;
  chat: Asked;
  slug: string | null;
  look: Look;
  /** What stands before the title once the chat is hidden. */
  first: ReactNode;
  onLook: (change: Partial<Look>) => void;
  onSlug: (slug: string | null) => Promise<void>;
  onClose: () => void;
  onPicks: (picks: Picks) => void;
  /** Say something for the person, where they see the answer. */
  say: (text: string) => Promise<void>;
};

/** The size of an element, whenever it changes: read at once for a new `on`. */
function useSize(on: unknown) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the room changes with what shows
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [on]);
  return { root, size };
}

function useWork({ project, prototypes, front, shown, chat, slug, look, onLook, onSlug, say }: Props) {
  const { url, folder } = project;
  const proto = prototypes.find((p) => p.slug === slug);
  const mode = modeOf(look, proto);
  const { root: hold, size } = useSize(`${mode} ${shown}`);
  const boards = useBoards(folder, size);
  const { canvas, open, fit, activate, add } = boards;

  // The pages' messages reach the stage, which asks the pages things through the bridge.
  const heard = useRef<(id: string, said: Tell) => void>(() => {});
  const bridge = useBridge(
    url,
    useCallback((id: string, said: Tell) => heard.current(id, said), []),
  );
  const stage = useStage(boards, bridge, chat);
  const { pages, selected, seek, clear, setTool } = stage;

  // The hub's frame is made the first time it is wanted, and then kept.
  const [hubbed, setHubbed] = useState(false);
  useEffect(() => {
    if (shown && mode === 'hub') setHubbed(true);
  }, [shown, mode]);
  const hub = useHub(url, hubbed);
  const inHub = hub.path.split(/[/?#]/)[1] ?? '';

  // The presentation in the editor stays while another prototype shows, so its undo does too.
  const [deck, setDeck] = useState<{ slug: string; at: string } | null>(null);
  useEffect(() => {
    if (mode === 'deck' && slug)
      setDeck((had) => (had?.slug === slug && !look.at ? had : { slug, at: look.at }));
  }, [mode, slug, look.at]);
  const editor = useDeck(bridge, {
    folder,
    slug: deck?.slug ?? null,
    shown: front && shown && mode === 'deck',
    say,
    open: useCallback(
      async (one: string | null) => {
        if (one) await onSlug(one);
        else onLook({ mode: 'hub' });
      },
      [onSlug, onLook],
    ),
  });
  heard.current = (id, said) => {
    stage.onTell(id, said);
    if (id === DECK) editor.onTell(said);
  };

  // After the layout, so a canvas is fitted to the room it has.
  useEffect(() => {
    if (shown && mode === 'canvas' && slug) void open(slug);
  }, [shown, mode, slug, open]);
  useEffect(() => {
    // The canvas is to select on; the page beside the switch is to use.
    setTool('select');
    if (mode !== 'canvas') clear();
  }, [mode, clear, setTool]);

  // What Claude shows the person on the canvas.
  const [wanted, setWanted] = useState(look.wanted);
  const [last, setLast] = useState(look.wanted);
  if (last !== look.wanted) {
    setLast(look.wanted);
    setWanted(look.wanted);
  }
  useEffect(() => {
    if (!wanted || mode !== 'canvas' || canvas?.slug !== slug || !canvas || canvas.boards.length === 0)
      return;
    const { variant, source } = wanted;
    const board = canvas.boards.find((b) => variant === null || b.variant === variant);
    if (board) {
      activate(board.id);
      fit(board.id);
      if (source) seek(board.id, source);
      setWanted(undefined);
      // Else its variants are not laid out yet, or the next run finds the one added here.
    } else if (!canvas.fresh) add(SIZES[2], variant ?? 1);
  }, [wanted, mode, slug, canvas, activate, fit, add, seek]);

  const looked = mode === 'canvas' ? canvas?.boards.find((b) => b.id === canvas.active) : undefined;
  const whole = usePicture(
    looked ? [slug, looked.id, looked.variant, looked.width, looked.height].join() : '',
    {
      state: JSON.stringify([stage.edits, looked && pages[looked.id]?.moved, stage.drafts]),
      unkept: stage.drafts.length > 0,
    },
  );
  // Under the picture the canvas takes no keys.
  const covered = Boolean(looked && whole.picture);
  useKeys(front && shown && mode === 'canvas' && !covered, boards, stage, size, chat.running);

  // What the prototype's page said, while it is still that page.
  const said = pages[PAGE];
  const page = slug && said?.url.includes(`/${slug}/`) ? said : undefined;
  // While it loads again, a page says it has none.
  const [has, setHas] = useState<Record<string, { variants: string[]; panels: boolean }>>({});
  useEffect(() => {
    if (!slug || !page) return;
    setHas((all) => {
      const had = all[slug];
      const variants = page.variants.length > 0 ? page.variants : (had?.variants ?? []);
      const panels = Boolean(page.panels?.length) || (had?.panels ?? false);
      if (had && had.panels === panels && had.variants.join() === variants.join()) return all;
      return { ...all, [slug]: { variants, panels } };
    });
  }, [slug, page]);
  const own = mode === 'page' && slug ? has[slug] : undefined;
  const [dials, setDials] = useState(false);
  const covers = dials && Boolean(own?.panels);
  const picks =
    mode === 'canvas' && !covered && (selected.length > 0 || Boolean(looked) || stage.drafts.length > 0);

  // The canvas on the stage, without its view: a pan changes nothing the agent reads.
  const on = mode === 'canvas' && canvas?.slug === slug ? canvas : null;
  const [layout, active] = [on?.boards, on?.active];
  const selection = useMemo(() => {
    if (mode === 'deck') return editor.selection;
    return slug && layout ? selectionFor(slug, layout, selected) : null;
  }, [mode, editor.selection, slug, layout, selected]);

  // What the agent's tools read of the window.
  const slugs = useMemo(() => prototypes.map((p) => p.slug), [prototypes]);
  const screen = useMemo(() => {
    if (mode === 'deck' && slug)
      return {
        mode,
        artboards: [deckBoard(slug, pages[DECK])],
        selection: editor.selection ? [editor.selection.note] : [],
      };
    if (mode === 'canvas' && slug)
      return {
        mode,
        artboards: (layout ?? []).map((b) => canvasBoard(slug, b, pages[b.id], b.id === active)),
        selection: selected.map(({ board, picked }) => {
          const b = layout?.find((one) => one.id === board);
          return { ...picked, artboard: { prototype: slug, variant: b?.variant, width: b?.width } };
        }),
      };
    if (mode === 'page' && slug)
      return { mode, artboards: [pageBoard(slug, look.variant, size, page)], selection: [] };
    return { mode: 'hub', artboards: [hubBoard(url, slugs, hub.frame, pages[HUB])], selection: [] };
  }, [
    url,
    slugs,
    hub.frame,
    pages,
    page,
    slug,
    layout,
    active,
    selected,
    mode,
    look.variant,
    size,
    editor.selection,
  ]);
  useEffect(() => {
    if (front) call('set_screen', { screen }).catch(() => null);
  }, [front, screen]);

  const [loads, setLoads] = useState(0);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  return {
    url,
    proto,
    slug,
    mode,
    look,
    title:
      mode === 'hub' ? (hub.path === '/' ? 'Hub' : hub.frame?.title || 'Hub') : proto?.title || slug || 'Hub',
    hold,
    size,
    boards,
    bridge,
    stage,
    page,
    /** The prototype whose page the hub is on. */
    inHub: prototypes.find((p) => p.slug === inHub),
    hub,
    hubbed,
    deck,
    deckTitle: prototypes.find((p) => p.slug === deck?.slug)?.title ?? '',
    unpick: mode === 'deck' ? editor.unpick : stage.unpick,
    has: own,
    dials: covers,
    setDials,
    picks,
    selection,
    looked,
    whole,
    covered,
    loads,
    reload: () => setLoads((n) => n + 1),
    folds: {
      folded,
      onFold: (key: string) =>
        setFolded((had) =>
          had.has(key) ? new Set([...had].filter((k) => k !== key)) : new Set([...had, key]),
        ),
    },
  };
}
type Work = ReturnType<typeof useWork>;

function HubFrame({ work, name }: { work: Work; name: string }) {
  const { hub, bridge, mode } = work;
  const { element } = hub;
  const attach = useCallback(
    (el: HTMLIFrameElement | null) => {
      element.current = el;
      bridge.attach(HUB)(el);
    },
    [element, bridge],
  );
  return (
    <div className="stage__hub" data-hidden={mode !== 'hub' || undefined}>
      <iframe
        key={hub.loads}
        ref={attach}
        className="stage__frame"
        src={hub.src}
        title={`${name} hub`}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
      {hub.silent && (
        <div className="stage__silent" role="alert">
          <h2>The hub did not answer</h2>
          <p>The project’s dev server may have stopped. Reload it to try again.</p>
          <button type="button" className="button" onClick={hub.reload}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

/** The most time the last picture stands in for a page that does not say it is there. */
const COMING_MS = 3500;

/** The prototype's own page. Its last picture stands in until it draws, so nothing opens on white. */
function PageFrame({ work }: { work: Work }) {
  const { url, slug, look, mode, page, loads, bridge, proto, title } = work;
  const at = `${url}/${slug}/?v=${look.variant}${look.at}`;
  const [seen, setSeen] = useState('');
  const told = Boolean(page);
  useEffect(() => {
    const wait = setTimeout(() => setSeen(at), told ? 300 : COMING_MS);
    return () => clearTimeout(wait);
  }, [at, told]);
  const drawn = seen === at;
  return (
    <div className="stage__hub" data-hidden={mode !== 'page' || undefined}>
      {!drawn && <Face of={proto} className="work__face" />}
      <iframe
        data-coming={(!drawn && Boolean(proto?.face)) || undefined}
        key={`${at} ${loads}`}
        ref={bridge.attach(PAGE)}
        className="stage__frame"
        src={at}
        title={title}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
    </div>
  );
}

/** Over the work, whatever it shows: its pages stand still without their server. */
function Stopped({ onStarted }: { onStarted: () => void }) {
  const { stopped, starting, refused, start } = useServer();
  const was = useRef(false);
  const back = useRef(onStarted);
  back.current = onStarted;
  useEffect(() => {
    // Back, by this button or by the person's own terminal.
    if (was.current && !stopped) back.current();
    was.current = stopped;
  }, [stopped]);
  if (!stopped) return null;
  return (
    <div className="stage__silent" role="alert">
      <h2>The project’s dev server stopped</h2>
      <p>{refused ?? 'Your changes that are not kept yet are still here.'}</p>
      <button type="button" className="button button--primary" onClick={start} disabled={starting}>
        {starting ? 'Starting…' : 'Start it again'}
      </button>
    </div>
  );
}

/** The page, the canvas, and the properties when something has them. */
function WorkView({
  work,
  project,
  front,
  shown,
  running,
}: {
  work: Work;
  project: Opened;
  front: boolean;
  shown: boolean;
  running: boolean;
}) {
  const { url, slug, mode, boards, bridge, stage, page, deck, whole, looked } = work;
  return (
    <div className="work">
      <div className="stage__hold" ref={work.hold}>
        {work.hubbed && <HubFrame work={work} name={project.name} />}
        {slug && mode !== 'deck' && <PageFrame work={work} />}
        {deck && (
          <div className="stage__hub" data-hidden={mode !== 'deck' || undefined}>
            {/* The presentation's editor is a page of the project's own. */}
            <iframe
              key={deck.slug}
              ref={bridge.attach(DECK)}
              className="stage__frame"
              src={`${url}/${deck.slug}/?edit${deck.at}`}
              title={`${work.deckTitle} editor`}
              allow="clipboard-read; clipboard-write; fullscreen"
            />
          </div>
        )}
        <Canvas work={work} />
        {looked && whole.picture && (
          <WholePage
            picture={whole.picture}
            title={nameOf(stage.pages[looked.id], work.title)}
            old={whole.old}
            onAgain={whole.take}
            onClose={whole.close}
          />
        )}
        {front && (
          <Stopped
            onStarted={() => {
              if (work.hubbed) work.hub.reload();
              work.reload();
            }}
          />
        )}
      </div>
      {work.picks && boards.canvas && (
        <SidePanel id="rail" name="the properties" folds={shown} closing="never">
          <Inspector stage={stage} boards={boards} running={running} onWhole={whole.take} />
        </SidePanel>
      )}
      {work.dials && slug && (
        <SidePanel id="rail" name="the controls" folds={shown} closing={() => work.setDials(false)}>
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
            <MovedDials slug={slug} id={PAGE} page={page} stage={stage} running={running} />
          </aside>
        </SidePanel>
      )}
    </div>
  );
}

function Canvas({ work }: { work: Work }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <CanvasView
      url={work.url}
      title={work.title}
      hidden={work.mode !== 'canvas'}
      covered={work.covered}
      boards={work.boards}
      stage={work.stage}
      bridge={work.bridge}
      size={work.size}
      root={root}
    />
  );
}

/** The prototype's variants, by name, when it has more than one. */
function Variants({ work, onLook }: { work: Work; onLook: Props['onLook'] }) {
  const names = work.has?.variants ?? [];
  const { variant } = work.look;
  if (names.length < 2) return null;
  // Another variant opens at its own start.
  const go = (to: number) => onLook({ variant: to, at: '' });
  if (names.length > 3 || names.join('').length > 30)
    return (
      <Choice
        label="Variant"
        value={String(variant)}
        options={names.map((name, n) => ({ value: String(n + 1), label: name }))}
        onPick={(v) => go(Number(v))}
      />
    );
  return (
    <div className="segments" role="toolbar" aria-label="Variant">
      {names.map((name, n) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: a variant is its place in the list
          key={n}
          type="button"
          className="segments__one"
          aria-pressed={variant === n + 1}
          onClick={() => go(n + 1)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function HubMoves({ hub }: { hub: Hub }) {
  return (
    <>
      <button
        type="button"
        className="icon-button"
        onClick={() => hub.go(-1)}
        disabled={!hub.canBack}
        aria-label="Back"
        data-tip="Back"
      >
        <Back />
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={() => hub.go(1)}
        disabled={!hub.canForward}
        aria-label="Forward"
        data-tip="Forward"
      >
        <Forward />
      </button>
    </>
  );
}

function canvasGroups({ boards, stage, size }: Work): Group[] {
  return [
    {
      acts: [
        { label: 'Show all', keys: '⌘1', does: () => boards.fit() },
        {
          label: 'Actual size',
          note: boards.canvas ? `Now ${Math.round(boards.canvas.view.zoom * 100)}%` : undefined,
          keys: '⌘0',
          does: () => boards.setView((v) => zoomedAt(v, 1 / v.zoom, size.width / 2, size.height / 2)),
        },
      ],
    },
    {
      name: 'The pointer',
      acts: [
        { label: 'Selects', keys: 'V', on: stage.tool === 'select', does: () => stage.setTool('select') },
        { label: 'Uses the page', keys: 'U', on: stage.tool === 'use', does: () => stage.setTool('use') },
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
  ];
}

/** What acts on the work now: at most three buttons, and the rest in the last one. */
function Tools({ work, onLook, onSlug }: Pick<Props, 'onLook' | 'onSlug'> & { work: Work }) {
  const { mode, hub, proto, inHub } = work;
  useRefocus(work.dials, 'dials');
  const selects = mode === 'canvas' || mode === 'deck';
  // From a prototype's page in the hub, its own canvas or editor.
  const target = mode === 'hub' ? inHub : proto;
  const edits = isDeck(target);
  const press = async () => {
    if (mode === 'hub' && inHub) await onSlug(inHub.slug);
    onLook({ mode: selects ? 'page' : 'select', at: '' });
  };
  const groups: Group[] = [
    ...(mode === 'canvas' ? canvasGroups(work) : []),
    {
      acts: [
        ...(mode === 'page' ? [{ label: 'Reload', does: work.reload }] : []),
        ...(mode === 'hub' ? [{ label: 'Reload', does: hub.reload }] : []),
        ...(mode === 'hub' && proto
          ? [{ label: `Back to ${proto.title || proto.slug}`, does: () => onLook({ mode: undefined }) }]
          : []),
        ...(mode !== 'hub' ? [{ label: 'Open the hub', does: () => onLook({ mode: 'hub' }) }] : []),
      ],
    },
  ];
  return (
    <div className="tools-now">
      {mode === 'hub' && <HubMoves hub={hub} />}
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
      {target && (
        <button
          type="button"
          className="icon-button"
          aria-pressed={selects}
          aria-label={edits ? 'Edit the slides' : 'Select on the canvas'}
          data-tip={
            selects ? 'Back to using it' : edits ? 'Edit the slides' : 'Select an element, compare sizes'
          }
          data-tip-align="end"
          onClick={press}
        >
          <Pointer />
        </button>
      )}
      <Menu label="More" icon={<More />} groups={groups} />
    </div>
  );
}

export const WorkPanel = memo(
  function WorkPanel(given: Props) {
    // In another project, it stays as the person left it.
    const held = useRef(given);
    if (given.shown || given.front) held.current = given;
    const props = { ...held.current, shown: given.shown, front: given.front };
    const { project, front, shown, chat, first, onLook, onSlug, onClose, onPicks } = props;
    const work = useWork(props);
    const { selection, unpick, picks, dials } = work;
    const { setPointed } = work.stage;
    const rail = shown && (picks || dials);
    useEffect(() => {
      if (front)
        onPicks({
          folder: project.folder,
          selection: shown ? selection : null,
          unpick,
          point: setPointed,
          rail,
        });
    }, [front, shown, project.folder, selection, unpick, setPointed, rail, onPicks]);
    return (
      <section className="panel" aria-label={work.title} hidden={!shown}>
        <header className={first ? 'bar bar--first' : 'bar'} data-tauri-drag-region>
          {first}
          <h2 className="bar__title" data-tauri-drag-region>
            {work.title}
          </h2>
          <Variants work={work} onLook={onLook} />
          <Tools work={work} onLook={onLook} onSlug={onSlug} />
          <button
            type="button"
            className="icon-button"
            data-focus="beside"
            onClick={onClose}
            aria-label={`Close ${work.title}`}
            data-tip="Close"
            data-tip-align="end"
          >
            <Close />
          </button>
        </header>
        <WorkView work={work} project={project} front={front} shown={shown} running={chat.running} />
      </section>
    );
  },
  (a, b) => {
    if (!(a.shown || a.front || b.shown || b.front)) return a.project === b.project;
    return (Object.keys(b) as (keyof Props)[]).every((k) => Object.is(a[k], b[k]));
  },
);
