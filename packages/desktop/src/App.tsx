// The app's one window. It opens on the last chat of any project. The list is the window's own paper,
// and the chat and the work are panels set into it. Pictures are a client's or a project's own page; the
// search holds all of it.

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Claude, call, type Known, type Offers, on, pickFolder, type View, words } from './api.ts';
import { Chat } from './Chat.tsx';
import { INTERNAL_SPACE } from './contract.ts';
import { Find } from './Find.tsx';
import { useRefocus } from './focus.ts';
import { Lead } from './Lead.tsx';
import { addsTo, clientsIn, List, type Page, type Place } from './List.tsx';
import {
  ALL,
  ago,
  besideOf,
  byNeed,
  clientId,
  clientsOf,
  type Found,
  isStudio,
  type Chat as Line,
  linkedTo,
  newDeckWords,
  ofClient,
  pageOf,
  placeOf,
  prototypeOf,
  prototypesOf,
  type State,
  shelfOf,
  studioOf,
  UNNAMED,
} from './library.ts';
import { Face, Sign } from './Marks.tsx';
import type { Act, Group } from './Menu.tsx';
import { News } from './News.tsx';
import { Notice } from './Notice.tsx';
import { Wait } from './PageFrame.tsx';
import { Pictures } from './Pictures.tsx';
import { giveRoom, SidePanel, setOpen, useOpen } from './panels.tsx';
import { Settings } from './Settings.tsx';
import { Steps } from './Steps.tsx';
import { leadsTo } from './screen.ts';
import { Update } from './Update.tsx';
import { type Asks, useAsks } from './useAsks.ts';
import { type Chats, useChats } from './useChats.ts';
import { useCommandKey } from './useCommandKey.ts';
import { type Desk, useDesk } from './useDesk.ts';
import { NEW, useDrafts, withRequest } from './useDrafts.ts';
import { useHubs } from './useHubs.ts';
import { type Library, useFaces, useLibrary } from './useLibrary.ts';
import { type Switch, useSwitch } from './useSwitch.ts';
import { useTree } from './useTree.ts';
import { useUpdate } from './useUpdate.ts';
import { LOOK, type Look, type Picks, WorkPanel } from './Work.tsx';

const BLANK: View = {
  title: UNNAMED,
  items: [],
  running: false,
  checkpoints: [],
  model: null,
  effort: null,
  about: null,
};

/** Under this width the list and the properties do not both fit beside the work. */
const NARROW = matchMedia('(max-width: 1279px)');
const useNarrow = () =>
  useSyncExternalStore(
    (tell) => {
      NARROW.addEventListener('change', tell);
      return () => NARROW.removeEventListener('change', tell);
    },
    () => NARROW.matches,
  );

/** Claude Code on this Mac, and what it offers in the open project. */
function useClaude(folder: string | null) {
  const [claude, setClaude] = useState<Claude | null>(null);
  const [offers, setOffers] = useState<Offers | null>(null);
  const read = useCallback(() => call('claude_state').then(setClaude), []);
  useEffect(() => void read(), [read]);
  const ready = Boolean(claude?.installed && (claude.signed_in || claude.has_key));
  useEffect(() => {
    if (ready && folder) call('claude_offers').then(setOffers, () => null);
  }, [ready, folder]);
  return { claude, offers, read };
}

/** Opens the app at what it was asked for: a link, or the folder it was started with. Else where the
 * person left it, at the newest chat. */
function useLaunch({ readKnown, readChats }: Library, go: Desk['go'], { launched: open, takeLink }: Asks) {
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current) return;
    launched.current = true;
    open.current = (async () => {
      const [folder, chats] = await Promise.all([call('launch_folder'), readChats(), readKnown()]);
      if (await takeLink()) return;
      if (folder) return go({ folder, chat: null });
      const [last] = [...chats].sort((a, b) => b.at - a.at);
      if (last) return go({ folder: last.folder, chat: last.id });
      const known = await call('projects');
      const [project] = [...known].sort((a, b) => b.opened - a.opened);
      if (project) await go({ folder: project.folder, chat: null });
    })();
  }, [readKnown, readChats, go, open, takeLink]);
}

/** The most time the window waits for what it opens on. */
const UP_MS = 1500;

/** Whether the window has what it opens on. The list, the chat and the work then show together, once. */
function useUp({ desk, library, unread, away }: Window) {
  const [up, setUp] = useState(false);
  const none = library.known?.length === 0;
  const has = away || none || (desk.at !== null && !unread && library.shelves.length > 0);
  useEffect(() => {
    if (has) setUp(true);
    const wait = setTimeout(() => setUp(true), UP_MS);
    return () => clearTimeout(wait);
  }, [has]);
  return up;
}

/** How the work of each chat was left, by chat. */
function useLooks() {
  const [looks, setLooks] = useState<Record<string, Look>>({});
  const [beside, setBeside] = useState<Record<string, boolean>>({});
  return {
    looks,
    beside,
    look: useCallback(
      (chat: string, change: Partial<Look>) =>
        setLooks((had) => ({ ...had, [chat]: { ...(had[chat] ?? LOOK), ...change } })),
      [],
    ),
    show: useCallback((chat: string, to: boolean) => setBeside((had) => ({ ...had, [chat]: to })), []),
  };
}
type Looks = ReturnType<typeof useLooks>;

/** What Claude shows the person goes to the chat it is said in, whichever one they are in. */
function useShown(folder: string | null, current: string | null, chats: Chats, looks: Looks) {
  const now = useRef({ folder, current, chats });
  now.current = { folder, current, chats };
  const { look, show } = looks;
  useEffect(
    () =>
      on('hub://show', ({ path, source }) => {
        const { folder, current, chats } = now.current;
        if (!folder) return;
        const mine = Object.entries(chats.views).filter(([id]) => isBeside(id, current));
        const chat = mine.find(([, view]) => view.running)?.[0] ?? current;
        if (!chat) return;
        const { slug, variant, concept, at } = leadsTo(path);
        show(chat, true);
        if (!slug) return look(chat, { mode: 'project' });
        look(chat, {
          mode: source || concept ? 'select' : undefined,
          variant: variant ?? 1,
          at,
          wanted: source || concept ? { variant, source: source ?? null, concept } : undefined,
        });
        void chats.turnTo(chat, slug).catch(() => null);
      }),
    [look, show],
  );
}

/** A presentation Claude makes opens beside its chat at once. The list closes for it, so only the two
 * show, when the person is in that chat. */
function useMadeDeck(
  folder: string | null,
  current: string | null,
  away: boolean,
  chats: Chats,
  looks: Looks,
  readShelves: Library['readShelves'],
) {
  const now = useRef({ folder, current, away });
  now.current = { folder, current, away };
  const { turnTo } = chats;
  const { look, show } = looks;
  useEffect(() => {
    const open = async (chat: string, words: readonly string[]) => {
      const { folder } = now.current;
      if (!folder || !isBeside(chat, now.current.current)) return;
      const { prototypes } = shelfOf(await readShelves(), folder);
      const slug = words.find((w) => prototypes.some((p) => p.slug === w && p.context === 'deck'));
      if (!slug) return;
      look(chat, { ...LOOK, mode: undefined });
      show(chat, true);
      if (chat === now.current.current && !now.current.away) {
        setOpen('chat', true);
        setOpen('list', false);
      }
      await turnTo(chat, slug);
    };
    return on('chat://told', (said) => {
      if (said.told !== 'changes') return;
      const words = said.changes.flatMap((c) => (c.change === 'item' ? newDeckWords(c.item) : []));
      if (words.length > 0) void open(said.chat, words).catch(() => null);
    });
  }, [look, show, turnTo, readShelves]);
}

/** A chat's id starts with its project's, which the current one of that project shares. */
const isBeside = (id: string, current: string | null) =>
  current !== null && id.split('.')[0] === current.split('.')[0];

/** Everything the search finds, but for the actions. */
function usePlaces(
  { known, shelves, chats }: Library,
  go: { place: (to: Place) => void; chat: (c: Line) => void; prototype: (f: string, s: string) => void },
) {
  return useMemo(() => {
    const all = known ?? [];
    const clients = clientsOf(all, chats);
    const chat = (c: Line): Found => ({
      id: `t-${c.id}`,
      group: 'Chats',
      label: c.title,
      note: placeOf(all, c.folder),
      words: `${c.gist} ${prototypeOf(shelves, c.folder, c.about)?.title ?? ''}`,
      when: ago(c.at),
      state: c.state,
      does: () => go.chat(c),
    });
    const places: Found[] = [
      ...clients.map((c) => ({
        id: `c-${c.id}`,
        group: 'Clients',
        label: c.name,
        note: all
          .filter((k) => clientId(k) === c.id)
          .map((k) => k.label)
          .join(', '),
        does: () => go.place({ client: c.id, project: '' }),
      })),
      ...all.map((k) => ({
        id: `j-${k.folder}`,
        group: 'Projects',
        label: k.label,
        note: k.client ?? '',
        words: k.name,
        does: () => go.place(pageOf(all, k)),
      })),
      ...all.flatMap((k) =>
        prototypesOf(shelves, k.folder).map((p) => ({
          id: `p-${k.folder}/${p.slug}`,
          group: 'Prototypes',
          label: p.title || p.slug,
          note: placeOf(all, k.folder),
          words: p.slug,
          does: () => go.prototype(k.folder, p.slug),
        })),
      ),
    ];
    return { places, chats: [...chats].sort(byNeed).map(chat) };
  }, [known, shelves, chats, go]);
}

/** Opens the chat again, from the bar of the work that has its room. */
function ShowChat({ state }: { state: State | undefined }) {
  const says = { waiting: '. Claude needs you', working: '. Claude is working', done: '. Claude is done' };
  const now = state && state !== 'quiet' ? says[state] : '';
  return (
    <button
      type="button"
      className="button show-chat"
      data-focus="chat"
      onClick={() => setOpen('chat', true)}
      aria-label={`Show the chat${now}`}
      aria-keyshortcuts="Meta+J"
      data-tip={`Show the chat (⌘J)${now}`}
      data-tip-align="start"
    >
      Show chat
      {state && state !== 'quiet' && <Sign state={state} />}
    </button>
  );
}

const Welcome = ({ onFolder, onChat }: { onFolder: () => void; onChat: () => void }) => (
  <section className="panel" aria-label="Welcome">
    <header className="bar" data-tauri-drag-region />
    <div className="welcome">
      <h1>Open a Design Hub project</h1>
      <p>
        Choose a project’s folder. Its prototypes show here, beside a chat with your own Claude Code. No
        project yet? Start a chat, and Claude sets one up with you.
      </p>
      <div className="welcome__ways">
        <button type="button" className="button button--primary" onClick={onFolder}>
          Open a folder
        </button>
        <button type="button" className="button" onClick={onChat}>
          Start a chat
        </button>
      </div>
    </div>
  </section>
);

/** The work of a project that is still starting, or did not start: the last picture of it. */
function Starting({
  title,
  face,
  step,
  stuck,
  first,
}: {
  title: string;
  face: Parameters<typeof Face>[0]['of'];
  step: string | null;
  /** It did not start: the chat says why. */
  stuck: boolean;
  first: ReactNode;
}) {
  return (
    <section className="panel" aria-label={title}>
      <header className={first ? 'bar bar--first' : 'bar'} data-tauri-drag-region>
        {first}
        <h2 className="bar__title" data-tauri-drag-region>
          {title}
        </h2>
      </header>
      <div className="starting">
        {stuck ? (
          <Face of={face} className="work__face" />
        ) : (
          <div className="cover">
            <Face of={face} className="cover__face" />
            {step && <Wait>{first ? step : `${step}. You can write now.`}</Wait>}
          </div>
        )}
      </div>
    </section>
  );
}

function useWindow() {
  const chats = useChats();
  const desk = useDesk(chats);
  const { at, go, step, refused, opened } = desk;
  const folder = at?.folder ?? null;
  const [place, setPlace] = useState<Place | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const away = place !== null || page !== null;
  const current = away ? null : (at?.chat ?? null);
  const library = useLibrary(current);
  const { known, studios, chats: lines, readKnown, readShelves, readChats } = library;
  const tree = useTree(known, studios, place?.project || folder);
  const { show: showStudio } = tree;
  const looks = useLooks();
  const drafts = useDrafts();
  const [failed, setFailed] = useState<{ chat: string | null; text: string } | null>(null);
  const project = opened.find((o) => o.folder === folder);
  const claude = useClaude(project ? folder : null);
  const line = lines.find((c) => c.id === at?.chat);
  const view = (at?.chat && chats.views[at.chat]) || (line ? { ...BLANK, ...told(line) } : BLANK);
  // It has rows that are not read yet: it is not a new chat.
  const unread = Boolean(at?.chat && !chats.views[at.chat] && !refused);
  const working = lines.find((c) => c.folder === folder && c.id !== at?.chat && c.state === 'working');
  const busy = view.running || lines.some((c) => c.folder === folder && isBusy(c));
  useFaces(project?.url && !step ? project.folder : null, busy);
  useShown(folder, at?.chat ?? null, chats, looks);
  useMadeDeck(folder, at?.chat ?? null, away, chats, looks, readShelves);

  // A project that just opened is new in the list, or has moved in it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a project opens
  useEffect(() => {
    void readKnown();
    void readShelves();
    void readChats();
  }, [opened, readKnown, readShelves, readChats]);

  const goTo = useCallback(
    (to: Parameters<Desk['go']>[0]) => {
      setPlace(null);
      setPage(null);
      setFailed(null);
      showStudio((k) => k.folder === to.folder);
      return go(to);
    },
    [showStudio, go],
  );
  const goPlace = useCallback(
    (to: Place) => {
      setPlace(to);
      setPage(null);
      showStudio((k) => (to.project ? k.folder === to.project : clientId(k) === to.client));
    },
    [showStudio],
  );
  /** Pressed again, the button goes back to what the page was opened over. */
  const goPage = useCallback((to: Page) => setPage((had) => (had === to ? null : to)), []);
  const goChat = useCallback(
    (c: Line) => {
      // Its question is in the chat.
      if (c.state === 'waiting') setOpen('chat', true);
      return goTo({ folder: c.folder, chat: c.id });
    },
    [goTo],
  );
  const { looks: left, look, show } = looks;
  const goPrototype = useCallback(
    (folder: string, slug: string) => {
      giveRoom();
      const [one] = lines.filter((c) => c.folder === folder && c.about === slug).sort(byNeed);
      // It may have been left at the project's page or a guide.
      const mode = one && left[one.id]?.mode;
      if (mode === 'project' || mode === 'guide') look(one.id, { mode: undefined });
      if (one) return goChat(one);
      return goTo({ folder, chat: null, fresh: { about: slug } });
    },
    [lines, left, look, goChat, goTo],
  );
  const goGuide = useCallback(
    async (folder: string, guide: string, slug: string) => {
      const chat = await goPrototype(folder, slug);
      if (!chat) return;
      look(chat, { mode: 'guide', guide });
      show(chat, true);
    },
    [goPrototype, look, show],
  );
  // Where the person is, or was last in the client they look at.
  const target = useMemo(() => {
    const wanted = place?.client ?? ALL;
    if (place?.project) return place.project;
    const all = known ?? [];
    if (folder && (wanted === ALL || clientId(all.find((k) => k.folder === folder)) === wanted))
      return folder;
    const [last] = ofClient(lines, all, wanted).sort((a, b) => b.at - a.at);
    return last?.folder ?? all.find((k) => wanted === ALL || clientId(k) === wanted)?.folder ?? folder;
  }, [place, folder, lines, known]);
  /** A new chat of no project. */
  const freshLoose = useCallback(async () => {
    try {
      // No studio is asked about: only the folder those chats run in.
      const { folder } = await call('studio', { host: '' });
      await goTo({ folder, chat: null, fresh: { about: null } });
    } catch (why) {
      setFailed({ chat: null, text: words(why) });
    }
  }, [goTo]);
  const fresh = useCallback(() => {
    void (target ? goTo({ folder: target, chat: null, fresh: { about: null } }) : freshLoose());
  }, [target, goTo, freshLoose]);
  const openFolder = useCallback(async () => {
    const picked = await pickFolder();
    if (picked) void goTo({ folder: picked, chat: null });
  }, [goTo]);

  /** A project's own page, never the chat it was left at. One new to this Mac opens first: the page
   * is for its work, and with none yet it starts at a new chat. */
  const goProject = useCallback(
    async (folder: string) => {
      const isNew = !known?.some((k) => k.folder === folder);
      if (isNew && !(await goTo({ folder, chat: null }))) return;
      const [all, shelves] = await Promise.all([readKnown(), readShelves()]);
      const its = all.find((k) => k.folder === folder);
      if (!its || (isNew && shelfOf(shelves, folder).prototypes.length === 0)) return;
      goPlace(pageOf(all, its));
    },
    [known, goTo, goPlace, readKnown, readShelves],
  );

  const { change } = drafts;
  const start = useCallback(
    (to: string, text: string) => {
      change(NEW, (had) => withRequest(had, text));
      setOpen('chat', true);
      return goTo({ folder: to, chat: null, fresh: { about: null } });
    },
    [change, goTo],
  );
  const { views } = chats;
  /** Goes on in a project with what Claude passed on. What could not be sent stands in the message box. */
  const switchTo = useCallback(
    async ({ chat: from, folder, message }: Switch) => {
      if (!message) return goProject(folder);
      const { model, effort } = views[from] ?? BLANK;
      const chat = await goTo({ folder, chat: null, fresh: { about: null } });
      try {
        if (!chat) throw null;
        await call('chat_send', { chat, text: message, images: [], model, effort, selection: null });
      } catch (why) {
        change(NEW, (had) => withRequest(had, message));
        if (chat) setFailed({ chat, text: words(why) });
      }
    },
    [views, goProject, goTo, change],
  );
  useSwitch(current, view, !unread && !view.running && !(line && isBusy(line)), switchTo);
  const asks = useAsks(opened, start);
  useLaunch(library, go, asks);

  const { ready } = desk;
  const chat = at?.chat ?? null;
  const run = useCallback(
    async (does: (chat: string) => Promise<unknown>) => {
      setFailed(null);
      const id = await ready();
      if (!id) return;
      await does(id).catch((why) => setFailed({ chat: id, text: words(why) }));
    },
    [ready],
  );
  return {
    chats,
    desk,
    library,
    looks,
    drafts,
    claude,
    place,
    page,
    away,
    tree,
    current,
    project,
    view,
    unread,
    chat,
    folder,
    working: working !== undefined,
    busy,
    failed: failed && (failed.chat === null || failed.chat === chat) ? failed.text : null,
    setFailed,
    refused: refused && refused.to.folder === folder ? refused : null,
    run,
    goTo,
    goPlace,
    goProject,
    goPage,
    goChat,
    goPrototype,
    goGuide,
    fresh,
    freshLoose,
    openFolder,
    asks,
  };
}
type Window = ReturnType<typeof useWindow>;

const isBusy = (c: Line) => c.state === 'working' || c.state === 'waiting';
/** What the list knows of a chat that is not read yet. */
const told = (c: Line) => ({ title: c.title, about: c.about });

/** Send the message being written, once its project runs. One that did not go stays in its box. */
async function send(w: Window, model: string | null, effort: string | null, selection: Picks['selection']) {
  const key = w.view.items.length === 0 ? NEW : (w.chat ?? NEW);
  const { text, images } = w.drafts.of(key);
  w.drafts.change(key, () => ({ waits: true }));
  await w.run(async (chat) => {
    const pictures = images.map(({ name, media_type, data }) => ({ name, media_type, data }));
    await call('chat_send', { chat, text, images: pictures, model, effort, selection });
    w.drafts.change(key, () => ({
      text: '',
      images: [],
      model: undefined,
      effort: undefined,
      asked: undefined,
    }));
  });
  w.drafts.change(key, () => ({ waits: false }));
}

function actsOf(w: Window, folder: string): Group[] {
  const runs = w.desk.opened.some((o) => o.folder === folder);
  const known = w.library.known?.find((k) => k.folder === folder);
  const link = known?.link;
  const { studios } = w.library;
  const studio = linkedTo(known, studios);
  const put = async (to: string | null) => {
    try {
      await call('put_in_studio', { folder, studio: to });
      await w.library.readKnown();
    } catch (why) {
      w.setFailed({ chat: null, text: words(why) });
    }
  };
  const now = studioOf(known, studios);
  const acts: Act[] = [
    {
      label: 'New presentation',
      does: async () => {
        await w.goTo({ folder, chat: null, fresh: { about: null } });
        const text = '/miles-deck Set up a new presentation with me.';
        await w.run((chat) =>
          call('chat_send', { chat, text, images: [], model: null, effort: null, selection: null }),
        );
      },
    },
    {
      label: 'Open in the browser',
      off: !runs,
      note: runs ? undefined : 'Open a chat in it first',
      does: () => void call('open_browser', { folder, path: '/' }),
    },
    ...(link && studio
      ? [
          {
            label: 'Get the latest from GitHub',
            does: () =>
              w.asks.ask({ do: 'work', studio: studio.host, client: link.client, project: link.project }),
          },
        ]
      : []),
    {
      label: 'Remove from the list',
      does: async () => {
        try {
          await call('forget_project', { folder });
          w.desk.leave(folder);
          w.goPlace({ client: ALL, project: '' });
          await Promise.all([w.library.readKnown(), w.library.readShelves(), w.library.readChats()]);
        } catch (why) {
          w.setFailed({ chat: null, text: words(why) });
        }
      },
    },
  ];
  // One that is linked to a studio is that studio's.
  if (!known || studio || studios.length === 0) return [{ acts }];
  const places: Act[] = [
    ...studios.map((s) => ({ label: s.name, on: s === now, does: () => void put(s.id) })),
    { label: 'None', on: !now, does: () => void put(null) },
  ];
  return [{ acts }, { name: 'Studio', acts: places }];
}

/** The work of every project that is open, of which the person's own shows. */
function Works({
  w,
  shown,
  title,
  first,
  onPicks,
}: {
  w: Window;
  shown: boolean;
  title: string;
  first: ReactNode;
  onPicks: (picks: Picks) => void;
}) {
  const { desk, library, looks, chat, view, busy, folder } = w;
  const { model, effort, about } = view;
  const asked = useMemo(
    () => ({ id: chat ?? '', running: busy, model, effort }),
    [chat, busy, model, effort],
  );
  const { look, show } = looks;
  const { turnTo } = w.chats;
  const { readShelves } = w.library;
  const onLook = useCallback((change: Partial<Look>) => chat && look(chat, change), [chat, look]);
  const onSlug = useCallback(
    async (slug: string) => {
      if (!chat) return;
      // A copy the editor just made is not in the list yet, and one the list lacks shows the project's page.
      await readShelves().catch(() => null);
      await turnTo(chat, slug);
    },
    [chat, turnTo, readShelves],
  );
  const onClose = useCallback(() => chat && show(chat, false), [chat, show]);
  const { setFailed } = w;
  const now = useRef(w);
  now.current = w;
  const acts = useCallback((of: string) => actsOf(now.current, of), []);
  const say = useCallback(
    async (text: string) => {
      if (!chat) return;
      setFailed(null);
      try {
        await call('chat_send', { chat, text, images: [], model, effort, selection: null });
      } catch (why) {
        setFailed({ chat, text: words(why) });
        throw why;
      }
    },
    [chat, model, effort, setFailed],
  );
  return (
    <>
      {desk.opened.map((project) => {
        if (!project.url) return null;
        const mine = project.folder === folder;
        const known = library.known?.find((k) => k.folder === project.folder);
        const link = known?.link;
        return (
          <WorkPanel
            key={`${project.folder} ${project.url}`}
            project={project}
            name={known?.label ?? project.name}
            linked={Boolean(link)}
            client={link && link.client !== INTERNAL_SPACE ? known.client : null}
            onChanged={readShelves}
            shelf={shelfOf(library.shelves, project.folder)}
            chats={library.chats}
            actsOf={acts}
            front={mine && desk.step === null && chat !== null}
            shown={mine && shown && chat !== null}
            chat={asked}
            slug={about}
            look={(chat && looks.looks[chat]) || LOOK}
            first={first}
            onLook={onLook}
            onSlug={onSlug}
            onClose={onClose}
            onPicks={onPicks}
            say={say}
          />
        );
      })}
      {shown && !w.project && (
        <Starting
          title={title}
          face={prototypeOf(library.shelves, folder ?? '', about)}
          step={desk.step}
          stuck={w.refused !== null}
          first={first}
        />
      )}
    </>
  );
}

function Search({ w, onClose }: { w: Window; onClose: () => void }) {
  const list = useOpen('list');
  const chat = useOpen('chat');
  const { goPlace, goChat, goPrototype, current } = w;
  const go = useMemo(
    () => ({ place: goPlace, chat: goChat, prototype: goPrototype }),
    [goPlace, goChat, goPrototype],
  );
  const { places, chats } = usePlaces(w.library, go);
  const actions: Found[] = [
    { id: 'a-new', group: 'Actions', label: 'New chat', note: '', does: w.fresh },
    { id: 'a-loose', group: 'Actions', label: 'New chat without a project', note: '', does: w.freshLoose },
    { id: 'a-open', group: 'Actions', label: 'Open a folder…', note: '', does: w.openFolder },
    {
      id: 'a-list',
      group: 'Actions',
      label: `${list ? 'Hide' : 'Show'} the project list`,
      note: '⌘B',
      does: () => setOpen('list', !list),
    },
    {
      id: 'a-chat',
      group: 'Actions',
      label: `${chat ? 'Hide' : 'Show'} the chat`,
      note: '⌘J',
      does: () => setOpen('chat', !chat),
    },
    { id: 'a-settings', group: 'Actions', label: 'Settings', note: '', does: () => w.goPage('settings') },
    { id: 'a-news', group: 'Actions', label: 'What’s new', note: '', does: () => w.goPage('news') },
  ];
  const recent = chats.filter((c) => c.id !== `t-${current}`).slice(0, 6);
  return <Find all={[...chats, ...places, ...actions]} first={[...recent, ...actions]} onClose={onClose} />;
}

/** As many of a prototype's other chats as its chat's menu lists. The search has them all. */
const OTHERS_SHOWN = 10;

/** The chat and the work beside it. */
function Talking({ w, onRail }: { w: Window; onRail: (rail: boolean) => void }) {
  const { library, desk, looks, drafts, view, chat, folder, away } = w;
  const known = library.known ?? [];
  const [picks, setPicks] = useState<Picks | null>(null);
  const chatOpen = useOpen('chat');
  const about = prototypeOf(library.shelves, folder ?? '', view.about);
  const name = about ? about.title || about.slug : view.about;
  const beside = (chat !== null && looks.beside[chat]) ?? view.about !== null;
  const shown = beside && !away;
  const mine = picks?.folder === folder && w.project ? picks : null;
  const rail = shown && Boolean(mine?.rail);
  useEffect(() => onRail(rail), [rail, onRail]);
  const key = view.items.length === 0 ? NEW : (chat ?? NEW);
  const title = name ?? known.find((k) => k.folder === folder)?.label ?? 'the project';
  const state = library.chats.find((c) => c.id === chat)?.state;
  const others = besideOf(library.chats, { folder: folder ?? '', chat, about: view.about })
    .slice(0, OTHERS_SHOWN)
    .map((c) => ({ label: c.title, note: ago(c.at), does: () => void w.goChat(c) }));
  const first = useMemo(() => (chatOpen ? null : <ShowChat state={state} />), [chatOpen, state]);
  useRefocus(chatOpen, 'chat');
  useCommandKey('j', () => shown && setOpen('chat', !chatOpen));
  // What went wrong is said in the chat, and so is what to do about it.
  const wrong = Boolean(w.refused || w.failed);
  useEffect(() => {
    if (wrong) setOpen('chat', true);
  }, [wrong]);
  return (
    <>
      {folder && !away && (
        <SidePanel id="chat" name="the chat" folds={shown}>
          <Chat
            id={chat}
            folder={folder}
            view={view}
            unread={w.unread}
            known={known}
            about={name}
            claude={w.claude.claude}
            offers={w.claude.offers}
            work={{ title, shown, none: isStudio(folder) }}
            picks={mine}
            draft={drafts.of(key)}
            elsewhere={w.working}
            failed={w.failed}
            refused={w.refused}
            onClaude={w.claude.read}
            onDraft={(to) => drafts.change(key, to)}
            run={w.run}
            onSend={(model, effort) => void send(w, model, effort, mine?.selection ?? null)}
            others={others}
            onPlace={() => {
              const one = known.find((k) => k.folder === folder);
              w.goPlace(one ? pageOf(known, one) : { client: ALL, project: isStudio(folder) ? '' : folder });
            }}
            onProject={(to) => void w.goTo({ folder: to, chat: null, fresh: { about: null } })}
            onLoose={() => void w.freshLoose()}
            onAbout={() => void w.goTo({ folder, chat: null, fresh: { about: view.about } })}
            onShow={() => {
              // The chat was the page: it stays, with the work beside it.
              setOpen('chat', true);
              if (chat) looks.show(chat, true);
            }}
            onAgain={() => void desk.go(w.refused?.to ?? { folder, chat })}
            onUpgrade={() => void desk.upgrade(w.refused?.to ?? { folder, chat })}
          />
        </SidePanel>
      )}
      <Works w={w} shown={shown} title={title} first={first} onPicks={setPicks} />
    </>
  );
}

/** The dialog of a studio page's request that the app does itself. */
function Doing({ w }: { w: Window }) {
  const { doing, own, setBusy, toClaude } = w.asks;
  if (!doing) return null;
  const close = () => {
    w.asks.close();
    // What was done may be a new project, or a newer Design Hub.
    void w.library.readKnown();
  };
  const { known, studios } = w.library;
  const studio = studios.find((s) => s.host === doing.studio);
  const ownClients = own && studio ? clientsIn(known ?? [], studio) : [];
  return (
    <Steps
      key={JSON.stringify(doing)}
      ask={doing}
      clients={ownClients}
      onBusy={setBusy}
      onClose={close}
      onClaude={(text) => void toClaude(doing, text)}
      onOpen={(folder) => {
        close();
        void w.goProject(folder);
      }}
    />
  );
}

const NONE: readonly Known[] = [];

export function App() {
  const w = useWindow();
  const { library, current, place, page, goPage, tree } = w;
  const up = useUp(w);
  const updating = useUpdate();
  const hubs = useHubs(library);
  const { known, studios, shelves, chats } = library;
  const [finding, setFinding] = useState(false);
  const [rail, setRail] = useState(false);
  // In a narrow window the properties need the list's room, and give it back.
  const held = useNarrow() && rail;
  const list = useOpen('list') && !held;
  useCommandKey('b', () => setOpen('list', !list));
  useCommandKey('k', () => setFinding((f) => !f));
  useCommandKey(',', () => goPage('settings'));
  const find = useCallback(() => setFinding(true), []);
  const all = known ?? NONE;
  const lost = known !== null && w.folder === null;
  const { ask } = w.asks;
  const acts = useMemo(
    () => (tree.studio ? addsTo(tree.studio, clientsIn(all, tree.studio), tree.at, ask) : null),
    [tree.studio, tree.at, all, ask],
  );
  const { folder, view } = w;
  const here = useMemo(
    () => (folder && !w.away ? { folder, chat: current, about: view.about } : null),
    [folder, w.away, current, view.about],
  );
  return (
    <main className="window" aria-label="Design Hub" data-coming={!up || undefined}>
      <div className="frame" data-tauri-drag-region>
        <SidePanel id="list" name="the project list" held={held}>
          <List
            known={all}
            studios={studios}
            shelves={shelves}
            chats={chats}
            tree={tree}
            here={here}
            place={page ? null : place}
            page={page}
            behind={hubs.behind}
            adds={acts}
            onPage={goPage}
            onChat={w.goChat}
            onPlace={w.goPlace}
            onPrototype={w.goPrototype}
            onFolder={w.openFolder}
          />
        </SidePanel>
        {page === 'settings' && (
          <Settings
            updating={updating}
            hubs={hubs}
            onStudio={(s) => ask({ do: 'update', studio: s.host })}
            claude={w.claude.claude}
            onClaude={w.claude.read}
          />
        )}
        {page === 'news' && <News />}
        {place && !page && (
          <Pictures
            place={place}
            known={all}
            shelves={shelves}
            chats={chats}
            failed={w.failed}
            onPlace={w.goPlace}
            onNew={w.fresh}
            onPrototype={w.goPrototype}
            onGuide={w.goGuide}
            acts={place.project ? actsOf(w, place.project) : []}
          />
        )}
        {!w.away && lost && all.length === 0 && (
          <Welcome onFolder={w.openFolder} onChat={() => void w.freshLoose()} />
        )}
        <Talking w={w} onRail={setRail} />
      </div>
      <Lead
        list={list}
        held={held}
        needs={chats.some((c) => c.state === 'waiting' && c.id !== current)}
        onNew={w.fresh}
        onFind={find}
      />
      {finding && <Search w={w} onClose={() => setFinding(false)} />}
      <Update updating={updating} />
      <Doing w={w} />
      {w.asks.refused && <Notice text={w.asks.refused} onClose={w.asks.dismiss} />}
    </main>
  );
}
