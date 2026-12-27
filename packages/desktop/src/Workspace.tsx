// The open project: the chat on the left, where the person works, with the project's
// prototypes behind a switch in its header; the stage beside it, which is the hub the project
// serves or a prototype's canvas; and, with the canvas, the properties on the right.

import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Claude, call, type Opened, on as onEvent, type Prototype, words } from './api.ts';
import { Chat, type PanelTab } from './Chat.tsx';
import { CanvasView, nameOf } from './canvas/CanvasView.tsx';
import { SIZES, type Size } from './canvas/layout.ts';
import { useBoards } from './canvas/useBoards.ts';
import type { Tell } from './contract.ts';
import { Inspector } from './inspect/Inspector.tsx';
import { Prototypes } from './Prototypes.tsx';
import { type Mode, StageBar } from './StageBar.tsx';
import { canvasBoard, deckBoard, hubBoard, selectionFor } from './screen.ts';
import { useBridge } from './useBridge.ts';
import { useChats } from './useChats.ts';
import { DECK, useDeck } from './useDeck.ts';
import { type Hub, useHub } from './useHub.ts';
import { useKeys } from './useKeys.ts';
import { usePicture } from './usePicture.ts';
import { useServer } from './useServer.ts';
import { HUB, useStage } from './useStage.ts';
import { WholePage } from './WholePage.tsx';

type Props = {
  project: Opened;
  claude: Claude | null;
  onClaude: () => Promise<unknown>;
  onClose: () => void;
};

/** Where `focus` points: a prototype, and maybe a variant of it and an element. */
type Wanted = { slug: string; variant: number | null; source: string | null };

/** The size of `root`, whenever it changes: read at once in a new `mode`, before a canvas is fitted to it. */
function useSize(root: RefObject<HTMLElement | null>, mode: Mode): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rail comes and goes with the mode
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [root, mode]);
  return size;
}

/** The project's prototypes: one the agent made shows when the window is looked at, or a turn ends. */
function usePrototypes(project: Opened, running: boolean) {
  const [prototypes, setPrototypes] = useState(project.prototypes);
  const read = useCallback(async () => {
    const all = await call('prototypes');
    setPrototypes(all);
    return all;
  }, []);
  useEffect(() => {
    if (!running) read();
    addEventListener('focus', read);
    return () => removeEventListener('focus', read);
  }, [running, read]);
  return { prototypes, read };
}

function HubFrame({
  hub,
  name,
  hidden,
  attach,
}: {
  hub: Hub;
  name: string;
  hidden: boolean;
  attach: (el: HTMLIFrameElement | null) => void;
}) {
  return (
    <div className="stage__hub" data-hidden={hidden || undefined}>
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
          <p>The project’s dev server may have stopped. Reload, or close the project and open it again.</p>
          <button type="button" className="button" onClick={hub.reload}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

/** A presentation in its editor, which is a page of the project's own (`?edit`). */
function DeckFrame({
  url,
  deck,
  title,
  hidden,
  attach,
}: {
  url: string;
  deck: { slug: string; at: string };
  title: string;
  hidden: boolean;
  attach: (el: HTMLIFrameElement | null) => void;
}) {
  return (
    <div className="stage__hub" data-hidden={hidden || undefined}>
      <iframe
        key={deck.slug}
        ref={attach}
        className="stage__frame"
        src={`${url}/${deck.slug}/?edit${deck.at}`}
        title={`${title} editor`}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
    </div>
  );
}

const isDeck = (prototypes: readonly Prototype[], slug: string | null) =>
  prototypes.some((p) => p.slug === slug && p.context === 'deck');

/** Over the stage, whatever it shows: its pages stand still without their server. */
function Stopped({ onStarted }: { onStarted: () => void }) {
  const { stopped, starting, refused, start } = useServer();
  const was = useRef(false);
  useEffect(() => {
    // Back, by this button or by the person's own terminal.
    if (was.current && !stopped) onStarted();
    was.current = stopped;
  }, [stopped, onStarted]);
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

export function Workspace({ project, claude, onClaude, onClose }: Props) {
  const { url } = project;
  const chats = useChats(project.chats);
  const { chat, start } = chats;
  const { prototypes, read } = usePrototypes(project, chats.running);
  const [panel, setPanel] = useState<PanelTab>('chat');
  /** Why the last thing asked of the chat was not done. */
  const [refused, setRefused] = useState<string | null>(null);
  const hub = useHub(url);
  const [onHub, setOnHub] = useState(true);
  const [slug, setSlug] = useState<string | null>(null);
  const mode: Mode = onHub ? 'hub' : isDeck(prototypes, slug) ? 'deck' : 'canvas';
  // The presentation in the editor, and the slide it was last sent to: it stays while another
  // prototype shows, so its undo does too.
  const [deck, setDeck] = useState<{ slug: string; at: string } | null>(null);
  useEffect(() => {
    if (mode === 'deck' && slug) setDeck((had) => (had?.slug === slug ? had : { slug, at: '' }));
  }, [mode, slug]);
  const root = useRef<HTMLDivElement>(null);
  const size = useSize(root, mode);
  const boards = useBoards(project.folder, size);
  const { canvas, open, fit, activate, add } = boards;
  // The pages' messages reach the stage, which asks the pages things through the bridge.
  const heard = useRef<(id: string, said: Tell) => void>(() => {});
  const bridge = useBridge(
    url,
    useCallback((id: string, said: Tell) => heard.current(id, said), []),
  );
  const stage = useStage(boards, bridge, chat);
  const { seek } = stage;
  const looked = mode === 'canvas' ? canvas?.boards.find((b) => b.id === canvas.active) : undefined;
  const whole = usePicture(
    looked ? [slug, looked.id, looked.variant, looked.width, looked.height].join() : '',
    {
      state: JSON.stringify([stage.edits, looked && stage.pages[looked.id]?.moved, stage.drafts]),
      unkept: stage.drafts.length > 0,
    },
  );
  // Under the picture the canvas takes no keys.
  const covered = Boolean(looked && whole.picture);
  useKeys(mode === 'canvas' && !covered, boards, stage, size, chat.running);

  const { element } = hub;
  const attachHub = useCallback(
    (el: HTMLIFrameElement | null) => {
      element.current = el;
      bridge.attach(HUB)(el);
    },
    [element, bridge],
  );

  const inHub = hub.path.split(/[/?#]/)[1] ?? '';
  const known = useCallback((one: string) => prototypes.some((p) => p.slug === one), [prototypes]);
  const slugs = useMemo(() => prototypes.map((p) => p.slug), [prototypes]);
  const titleOf = (one: string) => prototypes.find((p) => p.slug === one)?.title || one;

  const toOwn = useCallback((one: string) => {
    setSlug(one);
    setOnHub(false);
  }, []);
  const { show } = hub;
  const toHub = useCallback(() => {
    setOnHub(true);
    show('/');
  }, [show]);
  // From a prototype's page in the hub, its own canvas or editor; else the one that was open.
  const own = onHub && known(inHub) ? inHub : (slug ?? prototypes[0]?.slug ?? null);
  const onMode = (to: Mode) => {
    if (to === 'hub') setOnHub(true);
    else if (own) toOwn(own);
  };

  const { id: chatId, model, effort } = chat;
  /** Say something for the person, where they see the answer. */
  const say = useCallback(
    async (text: string, to = chatId) => {
      setPanel('chat');
      setRefused(null);
      try {
        await call('chat_send', { chat: to, text, images: [], model, effort, selection: null });
      } catch (why) {
        setRefused(words(why));
        throw why;
      }
    },
    [chatId, model, effort],
  );
  const newDeck = useCallback(async () => {
    const fresh = await start();
    await say('/miles-deck Set up a new presentation with me.', fresh).catch(() => {});
  }, [start, say]);
  const editor = useDeck(bridge, {
    slug: deck?.slug ?? null,
    shown: mode === 'deck',
    say,
    open: useCallback(
      async (one: string | null) => {
        await read();
        if (one) toOwn(one);
        else toHub();
      },
      [read, toOwn, toHub],
    ),
  });
  heard.current = (id, said) => {
    stage.onTell(id, said);
    if (id === DECK) editor.onTell(said);
  };

  // After the layout, so a canvas is fitted to the room it has.
  useEffect(() => {
    if (mode === 'canvas' && slug) void open(slug);
  }, [mode, slug, open]);

  // What the agent shows the person.
  const [wanted, setWanted] = useState<Wanted | null>(null);
  useEffect(
    () =>
      onEvent('hub://show', ({ path, source }) => {
        const to = new URL(path, url);
        const one = to.pathname.split('/')[1] ?? '';
        if (!one) return toHub();
        toOwn(one);
        // One Claude just made is not in the list yet.
        void read().then((all) => {
          if (isDeck(all, one)) setDeck({ slug: one, at: to.hash });
        });
        setWanted({ slug: one, variant: Number(to.searchParams.get('v')) || null, source: source ?? null });
      }),
    [url, toHub, toOwn, read],
  );
  useEffect(() => {
    if (!wanted || canvas?.slug !== wanted.slug || canvas.boards.length === 0) return;
    const { variant, source } = wanted;
    const board = canvas.boards.find((b) => variant === null || b.variant === variant);
    if (board) {
      activate(board.id);
      fit(board.id);
      if (source) seek(board.id, source);
    } else if (canvas.fresh) {
      // Its variants are not laid out yet.
      return;
    } else {
      add(SIZES[2], variant ?? 1);
      // The next run finds it.
      return;
    }
    setWanted(null);
  }, [wanted, canvas, activate, fit, add, seek]);

  // The canvas on the stage, without its view: a pan changes nothing the agent reads.
  const on = mode === 'canvas' ? canvas : null;
  const [shown, layout, active] = [on?.slug, on?.boards, on?.active];
  const { pages, selected } = stage;
  const onDeck = mode === 'deck';
  const selection = useMemo(() => {
    if (onDeck) return editor.selection;
    return shown && layout ? selectionFor(shown, layout, selected) : null;
  }, [onDeck, editor.selection, shown, layout, selected]);

  // What the agent's tools read of the window.
  const screen = useMemo(() => {
    if (onDeck && slug)
      return {
        mode: 'deck',
        artboards: [deckBoard(slug, pages[DECK])],
        selection: editor.selection ? [editor.selection.note] : [],
      };
    if (!shown || !layout)
      return { mode: 'hub', artboards: [hubBoard(url, slugs, hub.frame, pages[HUB])], selection: [] };
    return {
      mode: 'canvas',
      artboards: layout.map((b) => canvasBoard(shown, b, pages[b.id], b.id === active)),
      selection: selected.map(({ board, picked }) => {
        const b = layout.find((one) => one.id === board);
        return { ...picked, artboard: { prototype: shown, variant: b?.variant, width: b?.width } };
      }),
    };
  }, [url, slugs, hub.frame, pages, shown, layout, active, selected, onDeck, slug, editor.selection]);
  useEffect(() => {
    call('set_screen', { screen });
  }, [screen]);

  const onOpen = toOwn;
  const current = mode !== 'hub' ? slug : known(inHub) ? inHub : null;
  const list = useMemo(
    () => (
      <Prototypes
        prototypes={prototypes}
        current={current}
        onHub={toHub}
        onOpen={onOpen}
        onDeck={chats.running ? null : newDeck}
      />
    ),
    [prototypes, current, toHub, onOpen, chats.running, newDeck],
  );

  return (
    <div className="workspace" data-mode={mode}>
      <Chat
        project={project}
        claude={claude}
        onClaude={onClaude}
        onClose={onClose}
        chats={chats}
        tab={panel}
        onTab={setPanel}
        failed={refused}
        onFailed={setRefused}
        selection={selection}
        onUnpick={onDeck ? editor.unpick : stage.unpick}
        onPoint={stage.setPointed}
        prototypes={list}
      />
      <section className="stage" aria-label={{ hub: 'Hub', canvas: 'Canvas', deck: 'Presentation' }[mode]}>
        <StageBar
          mode={mode}
          onMode={onMode}
          beside={own === null ? null : isDeck(prototypes, own) ? 'deck' : 'canvas'}
          here={
            mode !== 'hub' && slug
              ? titleOf(slug)
              : known(inHub)
                ? titleOf(inHub)
                : hub.path === '/'
                  ? project.name
                  : hub.frame?.title || hub.path
          }
          hub={hub}
          boards={boards}
          stage={stage}
          size={size}
          covered={covered}
        />
        <div className="stage__hold">
          <HubFrame hub={hub} name={project.name} hidden={mode !== 'hub'} attach={attachHub} />
          {deck && (
            <DeckFrame
              url={url}
              deck={deck}
              title={titleOf(deck.slug)}
              hidden={!onDeck}
              attach={bridge.attach(DECK)}
            />
          )}
          <CanvasView
            url={url}
            title={canvas ? titleOf(canvas.slug) : ''}
            hidden={mode !== 'canvas'}
            covered={covered}
            boards={boards}
            stage={stage}
            bridge={bridge}
            size={size}
            root={root}
          />
          {looked && whole.picture && (
            <WholePage
              picture={whole.picture}
              title={nameOf(stage.pages[looked.id], titleOf(slug ?? ''))}
              old={whole.old}
              onAgain={whole.take}
              onClose={whole.close}
            />
          )}
          <Stopped onStarted={hub.reload} />
        </div>
      </section>
      {mode === 'canvas' && (
        <Inspector stage={stage} boards={boards} running={chat.running} onWhole={whole.take} />
      )}
    </div>
  );
}
