// What a project's dev server and pages tell the desktop app (packages/desktop).
// Every project upgrades on its own schedule and the app updates on its own,
// so the app asks which number a project serves before it uses anything of the
// project's. This file is the whole contract: the paths, the messages between
// the app's window and a page in its frame (shell/desktop/bridge.ts), the
// edits the dev server writes (vite/desktop.ts), and the files a command tells
// the app's chat it wrote (scripts/lib/made.ts).
import type { Row } from './cascade.ts';
import type { Status } from './catalog.ts';
import type { DeckFor } from './review/decks.ts';

/**
 * The project's desktop API number: which of the things the desktop app talks
 * to this project's `design-hub dev` serves. It goes up only when one of them
 * changes shape or a new one arrives. 1: this answer, and nothing else. 2: the
 * source stamp, the bridge, the sheet and words reads, and the edit endpoint. 3: the
 * deck editor, and the endpoint it reads and writes a deck through.
 */
export const DESKTOP_API = 3;

/** Where `design-hub dev` answers it. `_dh` is never a prototype: a slug has no underscore. */
export const DESKTOP_PATH = '/_dh/desktop';
/** A stylesheet's rules as its source writes them: `?file=`. */
export const SHEET_PATH = '/_dh/sheet';
/** Where a prototype's fixtures hold some words: `?prototype=&text=`. */
export const WORDS_PATH = '/_dh/words';
/** Hand edits, written to source. Takes the app's token and never a web page's request. */
export const EDIT_PATH = '/_dh/edit';

/** A prototype's concepts (core/concepts.ts): a POST lists them or does something to one, and takes the app's token. */
export const CONCEPTS_PATH = '/_dh/concepts';
/** What the dev server tells its pages when a prototype's concepts come, go or are renamed: `{ prototype }`. */
export const CONCEPTS_CHANGED = 'design-hub:concepts';
/** A concept, as the canvas lists it. `behind`: the prototype changed since it was copied. */
export type Concept = { name: string; title: string; behind: boolean };
/** What the app asks of a prototype's concepts. */
export type ConceptDo = { prototype: string } & (
  | { do: 'list' }
  /** A copy of the prototype, or of its concept `from`. */
  | { do: 'make'; name: string; title: string; from?: string }
  | { do: 'rename'; name: string; title: string }
  | { do: 'remove'; name: string }
  /** Put it in the prototype's place. Refused when the prototype changed since the copy. */
  | { do: 'use'; name: string }
  /** Make it a prototype of its own. */
  | { do: 'explore'; name: string }
);
/** The prototype's concepts after it was done, the files it changed, and the prototype `explore` made. */
export type ConceptDone =
  | { ok: true; concepts: Concept[]; files: string[]; made?: string }
  | { ok: false; error: string };

/** A deck for its editor: `?prototype=` reads one. A POST does something to it, and takes the app's token. */
export const DECK_PATH = '/_dh/deck';
/** What the dev server tells its pages when a deck's files change: `{ prototype }`. */
export const DECK_CHANGED = 'design-hub:deck';
/** What the two windows of a presentation being given tell each other through the dev server (`Presenting`). */
export const DECK_PRESENT = 'design-hub:present';
/** The slide it is at, as its address, or null when it ends. */
export type Presenting = { prototype: string; at: string | null };
/** What opens a deck's page as its editor, in the app's window alone. */
export const EDITOR_PARAM = 'edit';

/** A deck as its files hold it. `hash` names what they said, so a write over anything newer is refused. */
export type DeckFiles = { deck: unknown; notes: Record<string, string>; hash: string };
export type DeckRead = DeckFiles & {
  title: string;
  /** The names in `media/`, and the address of that folder on this server. */
  media: string[];
  mediaAt: string;
  /** The project's other prototypes, which a slide can show. */
  prototypes: { slug: string; title: string }[];
  view: EditorView;
};
/** How the person has the editor on this Mac, for every deck: what is not here is as it is at first. */
export type EditorView = {
  /** Whether it shows its grid and snaps to it. */
  grid?: boolean;
  /** The widths of the slides down its side, and of the panel at the other. */
  slides?: number;
  panel?: number;
};
/** A kept version of a deck: when it was, as ms. */
export type DeckVersion = { id: string; at: number };

/** What the editor asks to have done to its deck. The app adds its token and passes it on. */
export type DeckDo = { prototype: string } & (
  | { do: 'save'; from: string; deck: unknown; notes: Record<string, string> }
  /** Copy files of this Mac into `media/`. The app alone names them, from its own file picker. */
  | { do: 'media'; files: string[] }
  | { do: 'rename'; title: string }
  | { do: 'duplicate' }
  | { do: 'remove' }
  | { do: 'versions' }
  | { do: 'version'; id: string }
  /** Keep the deck as it is now as a version. */
  | { do: 'keep' }
  /** Keep how the person has the editor: only what is given changes. */
  | ({ do: 'view' } & EditorView)
  | { do: 'comments' }
  | { do: 'resolve'; id: string; resolved: boolean }
  | { do: 'reply'; thread: string; body: string }
  /** Who can see it once it is shared, set to `for` first when that is given (design-hub audience): a `DeckAudience`. */
  | { do: 'audience'; for?: DeckFor; password?: string }
  /** The same, then the whole project shared, this deck in it. */
  | { do: 'share'; for: DeckFor; password?: string }
  | { do: 'export' }
);
/** What `design-hub audience` answers of a deck. */
export type DeckAudience = {
  /** The client's name, or null for a project of the studio's own. */
  client: string | null;
  project: string;
  repo: boolean;
  /** Who shared the project last, or null before anyone has. */
  shared: { by: string; at: string; mine: boolean } | null;
  who: { for: DeckFor; by: string | null; mine: boolean; url: string };
  /** The prototypes on its slides. */
  shows: { prototype: string; for: DeckFor }[];
};
/** What the editor asks its app's window: something for its deck, or for the window itself. */
export type EditorAsk =
  | DeckDo
  /** Let the person choose files of this Mac, and copy them into the deck's `media/`. */
  | { do: 'pick'; prototype: string }
  /** Send words to the chat, as the person's own. */
  | { do: 'say'; text: string }
  /** Open another prototype, or with null the hub. */
  | { do: 'open'; prototype: string | null }
  /** Give the presentation from a slide: the slides fill one screen, the notes go in a window of their own. */
  | { do: 'present'; prototype: string; at: string }
  | { do: 'present-end'; prototype: string }
  /** Open a file the last `export` wrote in the Mac's own app for it. */
  | { do: 'show'; file: string };
/** What came of it: an `error` in words, or what the doing answers. */
export type DeckDone = { ok: true; [field: string]: unknown } | { ok: false; error: string; fix?: string };

/** Something the app does to one prototype, or asks of it. It takes the app's token, and is a POST. */
export const PROTOTYPE_PATH = '/_dh/prototype';
/** What the app asks there. A `DeckDone` says what came of it. */
export type PrototypeDo = { prototype: string } & (
  | { do: 'status'; status: Status }
  /** Who can see it in the studio, set to `for` first when that is given. Answers what `design-hub audience` does. */
  | { do: 'audience'; for?: 'internal' | 'client' }
  /** One request of its review panel, answered by the studio (design-hub review). */
  | { do: 'review'; request: ReviewRequest }
);
export type ReviewRequest = { op: string; [field: string]: unknown };

/** The answer: the number, the Design Hub version that serves, and the project's folder, so the app knows the server on the port is this project's. */
export type DesktopAnswer = { api: number; version: string; root: string };

export const desktopAnswer = (version: string, root: string): DesktopAnswer => ({
  api: DESKTOP_API,
  version,
  root,
});

/**
 * Set for a turn of the app's chat: the file a command adds a line to for each PNG or PDF it
 * wrote (`Made`, as JSON), so the chat shows the person a card and not a path. A project on a
 * Design Hub that does not know it writes no line, and the chat shows no card.
 */
export const MADE_ENV = 'DESIGN_HUB_MADE';
/** A file a command wrote: its whole path, and a picture's size in px or a document's pages. */
export type Made = { file: string } & ({ width: number; height: number } | { pages: number });

/** The attribute `design-hub dev` puts on every element a project's file writes: `<file>:<line>:<column>`. */
export const STAMP = 'data-dh-src';

/** The hub's own parts on a prototype's page: never picked, and hidden on the canvas. */
export const HARNESS =
  '[data-harness], .dialkit-root, .dial-hint, .proto-picker, .proto-picker-note, [data-lapse-panel], .rv-menu';

/** The comments on a prototype's page, one of those parts. */
export const COMMENTS = '[data-harness="review-root"], [data-harness="review"], .rv-menu';

/** The windows a page takes the bridge's messages from: the app's own, built and in dev. */
export const APP_ORIGINS: readonly string[] = ['tauri://localhost', 'http://localhost:3099'];

export type Box = { x: number; y: number; width: number; height: number };

/** One hand edit. `from` is what the source must still say, or nothing is written. */
export type Edit =
  | {
      kind: 'css';
      file: string;
      /** Where the rule starts, and its selector as written, so a file that moved on is refused. */
      line: number;
      column: number;
      selector: string;
      prop: string;
      /** The value the rule has now, or null to add the declaration. */
      from: string | null;
      to: string;
    }
  | { kind: 'fixture'; file: string; path: (string | number)[]; from: string; to: string };

export type EditAnswer = { ok: true; files: string[] } | { ok: false; error: string };

/** A place in the project's CSS. */
export type Place = { file: string; line: number; column: number; selector: string };

/** A custom property the page has from the project's CSS, as its source writes it and as it resolves. */
export type Token = Place & { name: string; value: string; resolved: string };

/** An element, as the app and the agent read it. */
export type Picked = {
  /** The page's own number for it, good until the page reloads. */
  ref: number;
  tag: string;
  /** `h3.card__title`. */
  label: string;
  /** Its words, cut short. */
  words: string;
  /** Where the project wrote it, or null for one the kit or a library drew. */
  src: string | null;
  /** The stamped elements around it, nearest first. */
  chain: string[];
  /** A path to it that finds it again after a reload. */
  selector: string;
  box: Box;
  /** The project's rules that match it, weakest first. */
  rules: Place[];
  /** What the inspector shows, field by field. */
  rows: Row[];
  /** The rule a new declaration for this element goes in, or null when it has none of its own. */
  home: Place | null;
  /** Its words when they are one piece of text a person can type over, and the fixture that holds them. */
  text: { value: string; fixture: { file: string; path: (string | number)[] } | null } | null;
};

/** What the page shows without writing: put back when the list no longer holds it. */
export type Preview =
  | { kind: 'rule'; match: string; conditions: Condition[]; prop: string; value: string; important: boolean }
  | { kind: 'element'; ref: number; prop: string; value: string }
  | { kind: 'words'; ref: number; value: string };

/** What a rule sits in. The page asks the browser whether each holds. */
export type Condition = { kind: 'media' | 'supports' | 'layer' | 'container'; params: string };

/** A dial a person moved: its panel and name, what it says now and what the prototype opened with. */
export type Moved = { panel: string; name: string; value: unknown; initial: unknown };

/** One control of a prototype's Controls panel, as the app draws it. */
export type Dial = {
  /** Its key in its panel's values: `gap`, or `card.gap` in a folder. */
  path: string;
  label: string;
  hint?: string;
  type:
    | 'slider'
    | 'toggle'
    | 'transition'
    | 'folder'
    | 'action'
    | 'select'
    | 'color'
    | 'image'
    | 'text'
    | 'pad';
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  /** A pad's two axes. */
  axes?: Record<'x' | 'y', { label: string; min: number; max: number; step: number }>;
  /** A folder's own. */
  dials?: Dial[];
};
export type DialPanel = { name: string; dials: Dial[] };

export type PageState = {
  url: string;
  title: string;
  /** The prototype's variants in order, empty for one with none. */
  variants: string[];
  /** The open variant, counted from 1. */
  variant: number;
  /** The whole page's height, whatever the frame shows of it. */
  height: number;
  /**
   * How tall its content is, when that is less than its frame too. A project from before it does not
   * say, and does not hold the page to one window either: its frames keep the height they are given.
   */
  content?: number;
  dials: Record<string, Record<string, unknown>>;
  /** What sets each of them. Empty for a project whose own kit/dials cannot say; 0.19.0 does not send it. */
  panels?: DialPanel[];
  moved: Moved[];
  /** Whether it has comments the app can show. A project from before this does not say. */
  comments?: boolean;
};

/** What the app's window asks a page. */
export type Ask =
  /** `comments` leaves the comments alone in view. A project from before it hides them too. */
  | {
      ask: 'harness';
      show: boolean;
      comments?: boolean;
      /** The comments are the studio's: the page asks the app for them (`review`), not its own server. */
      studio?: boolean;
    }
  /** What came of a request of the review panel, by its number. */
  | { ask: 'review'; id: number; done: DeckDone }
  /**
   * The frame is as tall as the whole page: what the page sizes by its window's height is as in a
   * window this tall. Null: the frame is the window. A project from before it does not hear it.
   */
  | { ask: 'window'; height: number | null }
  /** Which element is at a point, in the page's own pixels. */
  | { ask: 'at'; n: number; x: number; y: number }
  /** The element's whole record. */
  | { ask: 'pick'; n: number; x: number; y: number }
  | { ask: 'find'; n: number; src?: string; selector?: string; scroll?: boolean }
  /** Say where these are whenever they move. */
  | { ask: 'track'; refs: number[] }
  | { ask: 'preview'; previews: Preview[] }
  /** Let the person type over an element's words in place. */
  | { ask: 'type'; ref: number }
  | { ask: 'dial'; panel: string; path: string; value: unknown }
  /** Press a dial that is a button. */
  | { ask: 'press'; panel: string; path: string }
  | { ask: 'reset-dials' }
  /** What came of something the deck editor asked, by its number. */
  | { ask: 'deck'; id: number; done: DeckDone }
  /** Files the person dropped on the window, now in the deck's `media/`. */
  | { ask: 'deck-added'; names: string[] }
  | { ask: 'deck-refused'; why: string }
  /** Take one thing out of the selection, by its place in it. */
  | { ask: 'deck-unpick'; at: number };

/** What a page tells the app's window. */
export type Tell =
  /** The bridge listens, first or again after a reload: every number it gave out before is void. */
  | { tell: 'ready' }
  /** The review panel asks the studio for something. */
  | { tell: 'review'; id: number; prototype: string; request: ReviewRequest }
  | { tell: 'state'; state: PageState }
  | { tell: 'tokens'; tokens: Token[] }
  | { tell: 'at'; n: number; hit: { label: string; box: Box; src: string | null } | null }
  | { tell: 'picked'; n: number; picked: Picked | null }
  | { tell: 'boxes'; boxes: Record<number, Box | null> }
  /** Tracked elements read again, after the source changed. */
  | { tell: 'read'; picked: Picked[] }
  | { tell: 'typed'; ref: number; from: string; to: string | null }
  /** A key of the app's that was pressed in the page, where the app cannot hear it. */
  | { tell: 'key'; key: string; meta: boolean }
  | { tell: 'deck'; id: number; ask: EditorAsk }
  /** What is selected on a slide, for the chat: each thing's name, and the note that says where it is. */
  | { tell: 'deck-selected'; selection: { labels: string[]; note: string } | null }
  /** The prototype's concepts came, went or were renamed. */
  | { tell: 'concepts' }
  /** Source files that just changed, and where the page draws them. */
  | { tell: 'touched'; files: string[]; boxes: Box[] };

/** Every message carries the number, so neither side reads one of another shape. */
export type Sealed<T> = T & { dh: 'bridge'; api: number };
export const seal = <T extends object>(message: T): Sealed<T> => ({
  ...message,
  dh: 'bridge',
  api: DESKTOP_API,
});
export const isSealed = (data: unknown): data is Sealed<object> =>
  typeof data === 'object' &&
  data !== null &&
  (data as { dh?: unknown }).dh === 'bridge' &&
  (data as { api?: unknown }).api === DESKTOP_API;
