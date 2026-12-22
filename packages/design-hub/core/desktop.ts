// What a project's dev server and pages tell the desktop app (packages/desktop).
// Every project upgrades on its own schedule and the app updates on its own,
// so the app asks which number a project serves before it uses anything of the
// project's. This file is the whole contract: the paths, the messages between
// the app's window and a page in its frame (shell/desktop/bridge.ts), the
// edits the dev server writes (vite/desktop.ts), and the files a command tells
// the app's chat it wrote (scripts/lib/made.ts).
import type { Row } from './cascade.ts';

/**
 * The project's desktop API number: which of the things the desktop app talks
 * to this project's `design-hub dev` serves. It goes up only when one of them
 * changes shape or a new one arrives. 1: this answer, and nothing else. 2: the
 * source stamp, the bridge, the sheet and words reads, and the edit endpoint.
 */
export const DESKTOP_API = 2;

/** Where `design-hub dev` answers it. `_dh` is never a prototype: a slug has no underscore. */
export const DESKTOP_PATH = '/_dh/desktop';
/** A stylesheet's rules as its source writes them: `?file=`. */
export const SHEET_PATH = '/_dh/sheet';
/** Where a prototype's fixtures hold some words: `?prototype=&text=`. */
export const WORDS_PATH = '/_dh/words';
/** Hand edits, written to source. Takes the app's token and never a web page's request. */
export const EDIT_PATH = '/_dh/edit';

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
  dials: Record<string, Record<string, unknown>>;
  /** What sets each of them. Empty for a project whose own kit/dials cannot say; 0.19.0 does not send it. */
  panels?: DialPanel[];
  moved: Moved[];
};

/** What the app's window asks a page. */
export type Ask =
  | { ask: 'harness'; show: boolean }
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
  | { ask: 'reset-dials' };

/** What a page tells the app's window. */
export type Tell =
  /** The bridge listens, first or again after a reload: every number it gave out before is void. */
  | { tell: 'ready' }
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
