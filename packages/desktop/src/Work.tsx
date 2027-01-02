// The work beside the chat: the prototype's own page, the app's canvas when the person selects on it,
// a presentation in its editor, a milestone's guide, or the project's own page, which lists them all. A page is to use, the canvas is to select on:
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
import { call, type Framed, type Opened, type Prototype, type Selection, type Shelf, words } from './api.ts';
import { CanvasView } from './canvas/CanvasView.tsx';
import { SIZES, type Size, zoomedAt } from './canvas/layout.ts';
import { Removing } from './canvas/Removing.tsx';
import { useBoards } from './canvas/useBoards.ts';
import { useConcepts } from './canvas/useConcepts.ts';
import { type DeckDone, featureTitle, type Tell } from './contract.ts';
import { useRefocus } from './focus.ts';
import { Close, Dials, More, Pointer } from './icons.tsx';
import { Controls, MovedDials } from './inspect/Controls.tsx';
import { Inspector } from './inspect/Inspector.tsx';
import type { Chat } from './library.ts';
import { type Group, Menu } from './Menu.tsx';
import { Notice } from './Notice.tsx';
import { PageFrame } from './PageFrame.tsx';
import { Pick as Choice } from './Pick.tsx';
import { ProjectPage } from './ProjectPage.tsx';
import { giveRoom, SidePanel } from './panels.tsx';
import {
  canvasBoard,
  conceptSaid,
  deckBoard,
  guideBoard,
  leadsTo,
  pageBoard,
  selectionFor,
} from './screen.ts';
import { useBridge } from './useBridge.ts';
import type { Asked } from './useChats.ts';
import { DECK, useDeck } from './useDeck.ts';
import { useKeys } from './useKeys.ts';
import { useManage } from './useManage.ts';
import { useServer } from './useServer.ts';
import { GUIDE, PAGE, useStage } from './useStage.ts';

/** How the person, or Claude, left the work of a chat. */
export type Look = {
  /** Undefined until chosen: a presentation opens in its editor, and anything else as its page. */
  mode?: 'page' | 'select' | 'project' | 'guide';
  /** The milestone whose guide shows. */
  guide?: string;
  variant: number;
  /** The place in the page, as the end of its address. */
  at: string;
  /** What Claude pointed at on the canvas. A new one each time. */
  wanted?: { variant: number | null; source: string | null; concept: string | null };
};
export const LOOK: Look = { variant: 1, at: '' };

type Mode = 'project' | 'guide' | 'page' | 'canvas' | 'deck';
const isDeck = (one: Prototype | undefined) => one?.context === 'deck';
/** A composer is a canvas of its own: its pages are laid out in it, and not in artboards around it. */
const hasCanvas = (one: Prototype | undefined) => one !== undefined && one.context !== 'composer';
function modeOf(look: Look, proto: Framed | undefined): Mode {
  if (look.mode === 'guide') return 'guide';
  if (!proto || look.mode === 'project') return 'project';
  if (look.mode === 'page') return 'page';
  if (isDeck(proto)) return 'deck';
  return look.mode === 'select' && hasCanvas(proto) ? 'canvas' : 'page';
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
  /** What it is called beside its client's name. */
  name: string;
  shelf: Shelf;
  /** It is in a studio, whose comments its prototypes show. */
  linked: boolean;
  /** Its client there, or null for none. */
  client: string | null;
  /** The list reads the prototypes again. */
  onChanged: () => Promise<unknown>;
  /** Every project's. */
  chats: readonly Chat[];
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
  onSlug: (slug: string) => Promise<void>;
  /** What can be done with the project. */
  actsOf: (folder: string) => Group[];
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

/** A link that leaves the hub, from any frame of it: a window of its own. */
function useWebLinks(url: string) {
  useEffect(() => {
    const heard = ({ data, origin }: MessageEvent) => {
      if (origin === url && data?.dh === 'open' && typeof data.href === 'string')
        call('open_web', { url: data.href });
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  }, [url]);
}

function useWork(given: Props) {
  const { project, name, shelf, front, shown, chat, slug, look, onLook, onSlug, say } = given;
  const { url, folder } = project;
  const { prototypes, guides } = shelf;
  useWebLinks(url);
  const proto = prototypes.find((p) => p.slug === slug);
  const mode = modeOf(look, proto);
  const { root: hold, size } = useSize(`${mode} ${shown}`);
  const boards = useBoards(folder, size);
  const { canvas, open, fit, activate, add } = boards;
  const concepts = useConcepts(folder, slug, front && shown && mode === 'canvas', boards, chat);
  /** The artboard the person is asked about before it goes. */
  const [removing, setRemoving] = useState<string | null>(null);

  // The pages' messages reach the stage, which asks the pages things through the bridge.
  const heard = useRef<(id: string, said: Tell) => void>(() => {});
  const bridge = useBridge(
    url,
    useCallback((id: string, said: Tell) => heard.current(id, said), []),
  );
  const stage = useStage(boards, bridge, chat, given.linked);
  const { pages, selected, seek, clear, setTool } = stage;

  const openPrototype = useCallback(
    async (one: string, variant = 1, at = '') => {
      await onSlug(one);
      onLook({ mode: undefined, variant, at });
    },
    [onSlug, onLook],
  );
  /** A link in a guide moved its frame: what it leads to opens in the guide's place. */
  const follow = (path: string) => {
    const to = leadsTo(path);
    if (to.guide === look.guide) return;
    if (to.guide) {
      if (guides.includes(to.guide)) onLook({ guide: to.guide });
    } else if (!to.slug) onLook({ mode: 'project' });
    else if (prototypes.some((p) => p.slug === to.slug))
      void openPrototype(to.slug, to.variant ?? 1, to.at).catch(() => null);
  };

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
        else onLook({ mode: 'project' });
      },
      [onSlug, onLook],
    ),
  });
  /** The page's comments are the studio's: its dev server asks there, and the page is told. */
  const review = async ({ id, prototype, request }: Extract<Tell, { tell: 'review' }>) => {
    const ask = { prototype, do: 'review', request } as const;
    const done = await call('prototype_do', { folder, ask }).catch(
      (why): DeckDone => ({ ok: false, error: words(why) }),
    );
    bridge.tell(PAGE, { ask: 'review', id, done });
  };
  const manage = useManage({ folder, proto, client: given.client, onChanged: given.onChanged });
  heard.current = (id, said) => {
    if (id === PAGE && said.tell === 'review' && said.prototype === slug) void review(said);
    stage.onTell(id, said);
    if (said.tell === 'concepts') concepts.refresh();
    if (id === DECK) editor.onTell(said);
    if (id === GUIDE && said.tell === 'state') follow(said.state.url);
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
    const concept = wanted.concept ?? undefined;
    const its = canvas.boards.filter((b) => b.concept === concept);
    const board = its.find((b) => variant === null || b.variant === variant);
    if (board) {
      activate(board.id);
      fit(board.id);
      if (source) seek(board.id, source);
      setWanted(undefined);
      // Else its variants are not laid out yet, or the next run finds the one added here.
      // A concept that has no artboard yet gets one once the list of them is read.
    } else if (!canvas.fresh && (!concept || its.length > 0)) add(SIZES[2], variant ?? 1, concept);
  }, [wanted, mode, slug, canvas, activate, fit, add, seek]);

  const looked = mode === 'canvas' ? canvas?.boards.find((b) => b.id === canvas.active) : undefined;
  const lookedTitle = concepts.of(looked)?.title;
  useKeys(front && shown && mode === 'canvas', boards, stage, size, chat.running, {
    duplicate: concepts.duplicate,
    remove: setRemoving,
  });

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
  const picks = mode === 'canvas' && (selected.length > 0 || Boolean(looked) || stage.drafts.length > 0);

  // The canvas on the stage, without its view: a pan changes nothing the agent reads.
  const on = mode === 'canvas' && canvas?.slug === slug ? canvas : null;
  const [layout, active] = [on?.boards, on?.active];
  const selection = useMemo(() => {
    if (mode === 'deck') return editor.selection;
    return slug && layout ? selectionFor(slug, layout, selected, looked, lookedTitle) : null;
  }, [mode, editor.selection, slug, layout, selected, looked, lookedTitle]);

  // What the agent's tools read of the window.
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
          return {
            ...picked,
            artboard: {
              prototype: slug,
              variant: b?.variant,
              width: b?.width,
              ...conceptSaid(slug, b?.concept),
            },
          };
        }),
      };
    if (mode === 'page' && slug)
      return { mode, artboards: [pageBoard(slug, look.variant, size, page)], selection: [] };
    const artboards = mode === 'guide' && look.guide ? [guideBoard(look.guide, size)] : [];
    return { mode, artboards, selection: [] };
  }, [pages, page, slug, layout, active, selected, mode, look.variant, look.guide, size, editor.selection]);
  useEffect(() => {
    if (front) call('set_screen', { screen }).catch(() => null);
  }, [front, screen]);

  /** With nothing selected, what the chat is about is the artboard's concept. */
  const letGo = useCallback(() => activate(null), [activate]);
  const [loads, setLoads] = useState(0);
  // The editor and the artboards load again only with the server: a reload of the page is not theirs.
  const [starts, setStarts] = useState(0);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  return {
    url,
    folder,
    proto,
    slug,
    mode,
    look,
    /** The project's name. */
    name,
    title: titleOf(mode, look, proto) || name,
    hold,
    size,
    boards,
    concepts,
    removing: canvas?.boards.find((b) => b.id === removing),
    setRemoving,
    bridge,
    stage,
    page,
    guides,
    manage,
    openPrototype,
    deck,
    deckTitle: prototypes.find((p) => p.slug === deck?.slug)?.title ?? '',
    unpick: mode === 'deck' ? editor.unpick : selected.length > 0 ? stage.unpick : letGo,
    has: own,
    dials: covers,
    setDials,
    picks,
    selection,
    loads,
    reload: () => setLoads((n) => n + 1),
    starts,
    restart: () => setStarts((n) => n + 1),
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

const guideTitle = (feature: string) => `${featureTitle(feature)} guide`;
/** What shows, in words, or nothing for the project's own page. */
function titleOf(mode: Mode, { guide }: Look, proto: Prototype | undefined): string {
  if (mode === 'project') return '';
  return mode === 'guide' ? guideTitle(guide ?? '') : proto?.title || proto?.slug || '';
}

/** The prototype's own page. */
function OwnPage({ work }: { work: Work }) {
  const { url, slug, look, mode, loads, bridge, proto, title } = work;
  const at = `${url}/${slug}/?v=${look.variant}${look.at}`;
  return (
    <PageFrame
      bridge={bridge}
      id={PAGE}
      load={`${at} ${loads}`}
      src={at}
      title={title}
      hidden={mode !== 'page'}
      onReload={work.reload}
      // It is of the first variant's start.
      of={look.variant === 1 && !look.at ? proto : undefined}
    />
  );
}

/** A milestone's guide, as the project's own page draws it. */
function GuideFrame({ work, feature }: { work: Work; feature: string }) {
  const src = `${work.url}/guide/${feature}/`;
  return (
    <PageFrame
      bridge={work.bridge}
      id={GUIDE}
      load={`${src} ${work.loads}`}
      src={src}
      title={work.title}
      hidden={false}
      onReload={work.reload}
    />
  );
}

/** Over the work, whatever it shows: its pages stand still without their server. */
function Stopped({ onStarted }: { onStarted: () => void }) {
  const { standing, starting, refused, start } = useServer();
  const stopped = standing !== 'runs';
  const was = useRef(false);
  const back = useRef(onStarted);
  back.current = onStarted;
  useEffect(() => {
    // Back, by this button or by the person's own terminal.
    if (was.current && !stopped) back.current();
    was.current = stopped;
  }, [stopped]);
  if (!stopped) return null;
  const updated = standing === 'replaced';
  return (
    <div className="stage__silent" role="alert">
      <h2>{updated ? 'Design Hub was updated' : 'The project’s dev server stopped'}</h2>
      <p>
        {refused ??
          (updated
            ? 'The project’s dev server starts again on the new version.'
            : 'Your changes that are not kept yet are still here.')}
      </p>
      <button type="button" className="button button--primary" onClick={start} disabled={starting}>
        {starting ? 'Starting…' : 'Start it again'}
      </button>
    </div>
  );
}

/** The page, the canvas, and the properties when something has them. */
function WorkView({
  work,
  shelf,
  chats,
  front,
  shown,
  running,
  onLook,
}: {
  work: Work;
  front: boolean;
  shown: boolean;
  running: boolean;
} & Pick<Props, 'shelf' | 'chats' | 'onLook'>) {
  const { url, slug, mode, look, boards, bridge, stage, page, deck } = work;
  return (
    <div className="work">
      <div className="stage__hold" ref={work.hold}>
        {mode === 'project' && (
          <ProjectPage
            shelf={shelf}
            chats={chats}
            onPrototype={(one) => {
              giveRoom();
              void work.openPrototype(one).catch(() => null);
            }}
            onGuide={(guide) => {
              giveRoom();
              onLook({ mode: 'guide', guide });
            }}
          />
        )}
        {mode === 'guide' && look.guide && <GuideFrame work={work} feature={look.guide} />}
        {slug && mode !== 'deck' && <OwnPage work={work} />}
        {deck && (
          // The presentation's editor is a page of the project's own.
          <PageFrame
            bridge={bridge}
            id={DECK}
            load={`${deck.slug} ${work.starts}`}
            src={`${url}/${deck.slug}/?edit${deck.at}`}
            title={`${work.deckTitle} editor`}
            hidden={mode !== 'deck'}
            onReload={work.restart}
          />
        )}
        <Canvas work={work} />
        {work.removing && (
          <Removing
            board={work.removing}
            boards={boards}
            concepts={work.concepts}
            onClose={() => work.setRemoving(null)}
          />
        )}
        {front && (
          <Stopped
            onStarted={() => {
              work.reload();
              work.restart();
            }}
          />
        )}
      </div>
      {work.picks && boards.canvas && (
        <SidePanel id="rail" name="the properties" folds={shown} closing="never">
          <Inspector
            stage={stage}
            boards={boards}
            concepts={work.concepts}
            running={running}
            onRemove={work.setRemoving}
          />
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
      folder={work.folder}
      title={work.title}
      hidden={work.mode !== 'canvas'}
      boards={work.boards}
      concepts={work.concepts}
      stage={work.stage}
      bridge={work.bridge}
      starts={work.starts}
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

function canvasGroups({ boards, stage, size }: Work): Group[] {
  return [
    {
      acts: [
        { label: 'Show all', keys: '⇧1', does: () => boards.fit() },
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
      name: 'Add a page size',
      acts: SIZES.map((s) => ({
        label: s.name,
        note: `${s.width} × ${s.height}`,
        does: () => boards.add({ width: s.width, height: s.height }),
      })),
    },
  ];
}

/** What acts on the work now: at most three buttons, and the rest in the last one. */
function Tools({
  work,
  project,
  onLook,
  actsOf,
}: Pick<Props, 'project' | 'onLook' | 'actsOf'> & { work: Work }) {
  const { mode, look, proto, stage, page } = work;
  const { folder } = project;
  useRefocus(work.dials, 'dials');
  const selects = mode === 'canvas' || mode === 'deck';
  const target = mode === 'page' || selects ? proto : undefined;
  const edits = isDeck(target);
  // A tool is to use: it has a canvas only to redesign it.
  const offered = mode === 'page' && target?.kind === 'tool' && hasCanvas(target);
  const switches = !edits && !offered && hasCanvas(target);
  const press = () => onLook({ mode: selects ? 'page' : 'select', at: '' });
  const guide = target && work.guides.includes(target.feature) ? target.feature : null;
  const path = target ? (mode === 'page' && page?.url) || `/${target.slug}/` : `/guide/${look.guide}/`;
  const groups: Group[] =
    mode === 'project'
      ? actsOf(folder)
      : [
          ...(mode === 'canvas' ? canvasGroups(work) : []),
          {
            acts: [
              ...(mode === 'page' && page?.comments
                ? [
                    {
                      label: stage.comments ? 'Hide comments' : 'Show comments',
                      does: () => stage.setComments((had) => !had),
                    },
                  ]
                : []),
              ...(guide ? [{ label: 'Guide', does: () => onLook({ mode: 'guide', guide }) }] : []),
              ...(offered ? [{ label: 'Open on the canvas', does: press }] : []),
              ...(mode === 'page' ? [{ label: 'Reload', does: work.reload }] : []),
              { label: 'Open in the browser', does: () => void call('open_browser', { folder, path }) },
            ],
          },
          ...(mode === 'page' || mode === 'deck' ? work.manage.groups : []),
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
      {switches && (
        <div className="segments" role="toolbar" aria-label="What the work is for">
          {[false, true].map((canvas) => (
            <button
              key={String(canvas)}
              type="button"
              className="segments__one"
              aria-pressed={selects === canvas}
              onClick={selects === canvas ? undefined : press}
            >
              {canvas ? 'Canvas' : 'Use'}
            </button>
          ))}
        </div>
      )}
      {edits && (
        <button
          type="button"
          className="icon-button"
          aria-pressed={selects}
          aria-label="Edit the slides"
          data-tip={selects ? 'Back to using it' : 'Edit the slides'}
          data-tip-align="end"
          onClick={press}
        >
          <Pointer />
        </button>
      )}
      <Menu
        label="More"
        icon={<More />}
        groups={groups}
        onOpen={mode === 'page' ? work.manage.onOpen : undefined}
      />
    </div>
  );
}

export const WorkPanel = memo(
  function WorkPanel(given: Props) {
    // In another project, it stays as the person left it.
    const held = useRef(given);
    if (given.shown || given.front) held.current = given;
    const props = { ...held.current, shown: given.shown, front: given.front };
    const { project, shelf, chats, front, shown, chat, first, onLook, onClose, onPicks, actsOf } = props;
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
          <h2 className="bar__title crumbs" data-tauri-drag-region>
            {work.mode !== 'project' && (
              <>
                <button type="button" onClick={() => onLook({ mode: 'project' })}>
                  {work.name}
                </button>
                <span aria-hidden="true">/</span>
              </>
            )}
            {work.title}
          </h2>
          <Variants work={work} onLook={onLook} />
          <Tools work={work} project={project} onLook={onLook} actsOf={actsOf} />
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
        <WorkView
          work={work}
          shelf={shelf}
          chats={chats}
          front={front}
          shown={shown}
          running={chat.running}
          onLook={onLook}
        />
        {shown && work.manage.failed && <Notice text={work.manage.failed} onClose={work.manage.dismiss} />}
      </section>
    );
  },
  (a, b) => {
    if (!(a.shown || a.front || b.shown || b.front)) return a.project === b.project;
    return (Object.keys(b) as (keyof Props)[]).every((k) => Object.is(a[k], b[k]));
  },
);
