// The app's commands and events, as the Rust side (src-tauri/src/lib.rs) names them. Outside
// the app, in a browser on the dev server, the same calls answer from `mock.ts`, so the window
// can be looked at without a build.

import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import type { Kept } from './canvas/layout.ts';
import type { ConceptDo, ConceptDone, DeckDo, DeckDone, Edit, Listing, PrototypeDo } from './contract.ts';
import type { Answer, Step } from './steps.ts';
import type { Switch } from './useSwitch.ts';

export type Ask = 'waiting' | 'approved' | 'declined';

/** A picture Claude took of a prototype, kept with the chat. */
export type Shown = {
  file: string;
  title: string;
  variant?: string;
  width: number;
  height: number;
  /** The whole page, not one window of it. */
  full: boolean;
  /** The height of a page too tall for the picture. */
  page?: number;
};

/** A PNG or PDF a command of a turn wrote for the person. */
export type MadeFile = {
  file: string;
  name: string;
  /** A small picture of it, kept with the chat. */
  face?: string;
  width?: number;
  height?: number;
  pages?: number;
};

export type ItemKind =
  | { kind: 'user'; text: string; images?: string[]; model?: string; effort?: string; selected?: string[] }
  /** What the person changed by hand and kept: a line for each change, and the files. */
  | { kind: 'edited'; changes: string[]; files: string[] }
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool';
      name: string;
      summary: string;
      input: unknown;
      result?: { ok: boolean; output: string; picture?: Shown };
      ask?: Ask;
      /** What Always allow would allow, for `allowedWords`. None: it asks every time. */
      always?: string[];
    }
  | { kind: 'files'; files: MadeFile[] }
  | { kind: 'result'; ok: boolean; duration_ms: number; cost_usd_micros?: number }
  | { kind: 'stopped' }
  | { kind: 'error'; message: string }
  | { kind: 'reverted'; before: number };

export type Item = { id: string; turn: number; at: number; streaming?: boolean; local?: boolean } & ItemKind;

export type Change =
  | { change: 'item'; item: Item }
  | { change: 'delta'; id: string; text: string }
  | { change: 'gone'; id: string };

export type View = {
  /** What the chat is called: the first thing said in it. */
  title: string;
  items: Item[];
  running: boolean;
  /** The turns the person can revert. */
  checkpoints: number[];
  model: string | null;
  effort: string | null;
  /** The prototype it is about, by slug. */
  about: string | null;
};

export type Told = { told: 'changes'; changes: Change[] } | { told: 'view'; view: View };
/** What one of the project's chats says, with which one it is. */
export type ChatTold = Told & { chat: string };

/** A project's chats that are open, and the one that shows. */
export type Tabs = { open: { id: string; view: View }[]; active: string };

/** Where a chat stands: nothing runs, Claude works, or Claude waits for the person. */
export type Stands = 'idle' | 'working' | 'waiting';
/** A chat in the list of every project's. */
export type Listed = {
  id: string;
  folder: string;
  title: string;
  /** When something was last said in it. */
  at: number;
  stands: Stands;
  /** The prototype it is about, by slug. */
  about?: string | null;
  /** The start of what Claude said last. */
  gist: string;
};

export type Claude = {
  installed: boolean;
  version: string | null;
  signed_in: boolean;
  auth: string | null;
  has_key: boolean;
};

/** `mac` is the same as the Mac's own. */
export type Appearance = 'mac' | 'light' | 'dark';

export type Model = {
  id: string;
  name: string;
  description: string | null;
  /** The model this runs now, by its full id: `default` and `opus` name none. */
  runs: string | null;
  efforts: string[];
  /** The effort it runs at when the person picks none. */
  effort: string | null;
  default: boolean;
};
export type SlashCommand = { name: string; description: string; hint: string };
export type Offers = { models: Model[]; commands: SlashCommand[] };

export type Known = {
  id: string;
  /** The folder's name. */
  name: string;
  folder: string;
  opened: number;
  /** Whose it is, or null: not a client's. */
  client: string | null;
  /** What it is called beside its client's name. */
  label: string;
  /** Its place in a studio, by short names, or null for a project that is linked to none. */
  link: { id: string; client: string; project: string } | null;
  /** The id of the studio the person put it in, in this app alone, or null. Its link comes first. */
  studio: string | null;
  /** The Design Hub it has from npm, or null: not installed yet, or on a checkout of its own. */
  version: string | null;
};
/** A studio this Mac works in. */
export type Studio = {
  id: string;
  name: string;
  /** Its own page's address. */
  host: string;
  /** Its folder is here, so this Mac can add clients to it and update it. */
  owned: boolean;
  /** The Design Hub in its folder, for one that is owned. */
  version: string | null;
};
/** A prototype, as its README names it. */
export type Prototype = Listing & {
  /** What it stands on: `space`, `app`, `board` or `deck`. */
  context: string;
};
/** A prototype with its last picture, and when that was drawn. */
export type Framed = Prototype & { face: string | null; drawn: number };
/** A project's prototypes, and its milestones that have a guide. */
export type Shelf = { folder: string; prototypes: Framed[]; guides: string[] };

export type Opened = {
  id: string;
  name: string;
  folder: string;
  /** Its hub, or empty for the chats of no project. */
  url: string;
  version: string;
  adopted: boolean;
  chats: Tabs;
};

/** How a project's dev server stands: `replaced` once Design Hub was updated under it. */
export type Standing = 'runs' | 'replaced' | 'stopped';

export type OpenError =
  | { why: 'update-design-hub'; version: string | null }
  | { why: 'update-app'; version: string }
  | { why: 'not-a-project'; message: string }
  | { why: 'failed'; message: string };

/** An image or a PDF that goes with a message. */
export type Picture = { name: string; media_type: string; data: string };

/** What is selected, for a turn: each thing's name, and the note that says where it is written. */
export type Selection = { labels: string[]; note: string };

type Commands = {
  claude_state: { args: undefined; answer: Claude };
  claude_offers: { args: undefined; answer: Offers | null };
  launch_folder: { args: undefined; answer: string | null };
  projects: { args: undefined; answer: Known[] };
  /** Put a project that is linked to no studio in one, in this app's list alone, or in none. */
  put_in_studio: { args: { folder: string; studio: string | null }; answer: null };
  forget_project: { args: { folder: string }; answer: null };
  open_project: { args: { folder: string }; answer: Opened };
  /** The chats of every project this Mac knows, newest first. */
  chats_everywhere: { args: undefined; answer: Listed[] };
  /** The prototypes of every project this Mac knows, open or not. */
  prototypes_everywhere: { args: undefined; answer: Shelf[] };
  /** Draw the open project's prototypes that changed. It answers once that is done. */
  draw_faces: { args: undefined; answer: null };
  hub_standing: { args: undefined; answer: Standing };
  restart_hub: { args: undefined; answer: null };
  upgrade_project: { args: { folder: string }; answer: null };
  set_screen: { args: { screen: unknown }; answer: null };
  /** Open the file on card `n` of a row in the Mac's own app for it, or show it in the Finder. */
  open_file: { args: { chat: string; id: string; n: number; reveal: boolean }; answer: null };
  /** Open a page of an open project's hub in the person's own browser. */
  open_browser: { args: { folder: string; path: string }; answer: null };
  canvas_read: { args: { folder: string }; answer: unknown };
  canvas_write: { args: { folder: string; canvas: Kept }; answer: null };
  keep_edits: { args: { chat: string; edits: Edit[]; said: string[] }; answer: null };
  /** List a prototype's concepts, or do something to one that the prototype does not feel. */
  concept_do: { args: { folder: string; ask: ConceptDo }; answer: Extract<ConceptDone, { ok: true }> };
  /** Use, explore or delete a concept, as one step of the chat that the person can revert. */
  concept_keep: { args: { chat: string; ask: ConceptDo; said: string }; answer: null };
  /** Have something done to the open deck by the project's dev server. */
  deck_do: { args: { folder: string; ask: DeckDo }; answer: DeckDone };
  /** Have something done to a prototype, or asked of its studio, by the project's dev server. */
  prototype_do: { args: { folder: string; ask: PrototypeDo }; answer: DeckDone };
  /** Open a file the project exported in the Mac's own app for it. */
  open_export: { args: { file: string }; answer: null };
  /** Give a presentation: its slides over a whole screen, its notes in a window of their own. */
  present: { args: { slug: string; at: string }; answer: null };
  present_end: { args: undefined; answer: null };
  chat_send: {
    args: {
      chat: string;
      text: string;
      images: Picture[];
      model: string | null;
      effort: string | null;
      selection: Selection | null;
    };
    answer: null;
  };
  chat_stop: { args: { chat: string }; answer: null };
  /** `answers` is what the person said to each of Claude's questions, by its words. */
  chat_answer: {
    args: { chat: string; id: string; allow: boolean; always?: boolean; answers?: Record<string, string> };
    answer: null;
  };
  chat_revert: { args: { chat: string; turn: number }; answer: number };
  chat_new: { args: undefined; answer: Tabs };
  chat_show: { args: { chat: string }; answer: Tabs };
  /** A chat as it is kept, while its project is still starting. */
  chat_peek: { args: { folder: string; chat: string }; answer: View | null };
  /** The window shows this prototype beside the chat from now on. */
  chat_about: { args: { chat: string; slug: string | null }; answer: null };
  /** What the person always allows Claude, by a project's folder. */
  allowed: { args: undefined; answer: Record<string, string[]> };
  allowed_remove: { args: { folder: string; rule: string }; answer: null };
  appearance: { args: undefined; answer: Appearance };
  appearance_set: { args: { appearance: Appearance }; answer: null };
  /** Keep an API key in the Keychain. No command gives it back. */
  key_set: { args: { key: string }; answer: null };
  key_clear: { args: undefined; answer: null };
  /** The link the app was opened with, once. */
  link_take: { args: undefined; answer: string | null };
  /** The folder whose chats are of no project, and whether `host` is a studio of this Mac's. */
  studio: { args: { host: string }; answer: { folder: string; known: boolean } };
  studios: { args: undefined; answer: Studio[] };
  /** A studio's own page, in the person's browser, where they are signed in to it. */
  open_studio: { args: { host: string }; answer: null };
  /** The newest Design Hub on npm, or null when npm does not answer. */
  newest_hub: { args: undefined; answer: string | null };
  /** One step of what a studio page asked for. A refusal is a `Stopped`. */
  studio_step: { args: { host: string; step: Step }; answer: Answer };
  open_web: { args: { url: string }; answer: null };
};

type Events = {
  'chat://told': ChatTold;
  /** Claude in a chat of no project moves the person to a project. */
  'chat://switch': Switch;
  'open://progress': string;
  /** The app was opened with a link, which `link_take` gives. */
  'link://came': null;
  /** A new picture of a prototype, by slug. */
  'faces://drawn': string;
  'hub://show': { path: string; source?: string };
};

type Dropped = (files: string[], on: Element | null) => void;
/** What files are held over, and null once they are not. */
type Held = (on: Element | null) => void;

export type Call = <K extends keyof Commands>(
  name: K,
  args?: Commands[K]['args'],
) => Promise<Commands[K]['answer']>;
export type On = <K extends keyof Events>(name: K, heard: (said: Events[K]) => void) => () => void;
export type Backend = {
  call: Call;
  on: On;
  pick: () => Promise<string | null>;
  pickMedia: () => Promise<string[]>;
  pickFile: (title: string) => Promise<string | null>;
  dropped: (heard: Dropped, held?: Held) => () => void;
  file: (path: string) => string;
};

/** What a slide can show (`PLACED` in the package's vite/deck.ts, which has the last word). */
const MEDIA = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'mp4', 'webm'];

const inApp = '__TAURI_INTERNALS__' in window;

const app: Backend = {
  call: (name, args) => invoke(name, args as Record<string, unknown> | undefined),
  on: (name, heard) => {
    const stop = listen(name, (event) => heard(event.payload as never));
    return () => {
      stop.then((off) => off());
    };
  },
  pick: async () => {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const folder = await open({ directory: true, title: 'Open a Design Hub project' });
    return typeof folder === 'string' ? folder : null;
  },
  pickFile: async (title) => {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const file = await open({ title });
    return typeof file === 'string' ? file : null;
  },
  pickMedia: async () => {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const files = await open({
      multiple: true,
      title: 'Add to the presentation',
      filters: [{ name: 'Pictures and videos', extensions: MEDIA }],
    });
    return files ?? [];
  },
  dropped: (heard, held) => {
    // Only the first event of a drag says whether it holds files: text can be dragged too.
    let files = false;
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'leave') return held?.(null);
      if (payload.type === 'enter') files = payload.paths.length > 0;
      if (!files) return;
      // Tauri calls these physical pixels, but on a Mac they are the page's own.
      const on = document.elementFromPoint(payload.position.x, payload.position.y);
      held?.(payload.type === 'drop' ? null : on);
      if (payload.type === 'drop') heard(payload.paths, on);
    });
    return () => {
      stop.then((off) => off());
    };
  },
  file: (path) => convertFileSrc(path),
};

// The mock is a dev-only stand-in: a build never carries it.
const backend: Promise<Backend> =
  inApp || !import.meta.env.DEV ? Promise.resolve(app) : import('./mock.ts').then((m) => m.mock);

export const call: Call = async (name, args) => (await backend).call(name, args);

export const on: On = (name, heard) => {
  let off = () => {};
  let gone = false;
  backend.then((b) => {
    if (!gone) off = b.on(name, heard);
  });
  return () => {
    gone = true;
    off();
  };
};

export const pickFolder = async () => (await backend).pick();
/** One file of this Mac, by its path: the window never reads it. */
export const pickFile = async (title: string) => (await backend).pickFile(title);
export const pickMedia = async () => (await backend).pickMedia();

/** Files of this Mac dropped on the window, and what they were dropped on. The page's own drop events
 *  never come: Tauri takes them, for the files' paths. */
export const onDropped = (heard: Dropped, held?: Held): (() => void) => {
  let off = () => {};
  let gone = false;
  backend.then((b) => {
    if (!gone) off = b.dropped(heard, held);
  });
  return () => {
    gone = true;
    off();
  };
};

/** The address the window shows a kept file at (a chat's image). One that is drawn again under the
 *  same name says when, so the old picture does not stay. */
export const fileSrc = (path: string, drawn?: number) =>
  inApp ? `${convertFileSrc(path)}${drawn ? `?${drawn}` : ''}` : path;

/** An image or a PDF dropped on the window, which is what lets the page read it. Any other file comes
 *  empty and with no type, so a long video is never read to be refused. */
export async function droppedFile(path: string): Promise<File> {
  const name = path.split('/').pop() ?? path;
  if (!/\.(png|jpe?g|gif|webp|pdf)$/i.test(name)) return new File([], name);
  const answer = await fetch(fileSrc(path));
  if (!answer.ok) throw new Error(`${name} could not be read.`);
  const file = await answer.blob();
  return new File([file], name, { type: /\.pdf$/i.test(name) ? 'application/pdf' : file.type });
}

export type Newer = { version: string; notes: string; restart: () => Promise<void> };

/**
 * A newer app, if there is one: it is downloaded and installed, and `restart` starts it. It throws
 * when there is no release to read or no network. A dev run never looks: it has no bundle to replace.
 * In a browser, `?update` shows the mock's, and `?update=fails` a look that does not work.
 */
export async function update(): Promise<Newer | null> {
  if (import.meta.env.DEV) {
    const wanted = inApp ? null : new URLSearchParams(location.search).get('update');
    if (wanted === 'fails') throw new Error('No network');
    return wanted === null ? null : (await import('./mock.ts')).newer;
  }
  if (!inApp) return null;
  const { check } = await import('@tauri-apps/plugin-updater');
  const found = await check();
  if (!found) return null;
  await found.downloadAndInstall();
  return {
    version: found.version,
    notes: found.body ?? '',
    restart: async () => {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}

/** Why a project did not open. */
export const refusal = (why: unknown): OpenError =>
  typeof why === 'object' && why !== null && 'why' in why
    ? (why as OpenError)
    : { why: 'failed', message: words(why) };

/** What a refused command said, as words. */
export const words = (why: unknown) =>
  typeof why === 'string' ? why : why instanceof Error ? why.message : 'That did not work.';
