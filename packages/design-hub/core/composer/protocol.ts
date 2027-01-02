// What the composer window and the website's canvas page tell each other. The
// composer is in the hub; the canvas is a development-only page of the website
// (skills/miles-compose/payload-next), framed by the composer, which draws the
// page with the website's own components. They are two origins on one machine,
// so everything between them is a message, and everything in it is plain data.
// The site kit keeps its own copy of these types: a website never installs the hub.

/** When a field shows: the sibling fields it depends on, and the values of them that show it. */
export type Rule = { fields: string[]; pass: unknown[][] };

export type FieldKind =
  | 'text'
  | 'area'
  | 'rich'
  | 'number'
  | 'media'
  | 'select'
  | 'check'
  | 'items'
  | 'relation'
  | 'blocks';

/** One field of a block or a page, as its CMS config says it. `name` is a path: a field in a group is `hero.media`. */
export type ListedField = {
  name: string;
  label: string;
  /** Null for a field the composer cannot edit: it is kept and handed off as it is. */
  kind: FieldKind | null;
  /** The tab or collapsible it is under in the CMS. */
  group?: string;
  options?: { label: string; value: string }[];
  def?: unknown;
  hint?: string;
  req?: boolean;
  min?: number;
  max?: number;
  /** What one row of `items` is called. */
  one?: string;
  /** The fields of one row of `items`. */
  fields?: ListedField[];
  when?: Rule;
  /** Shown only on a block at the top of the page, not on one inside another. */
  topOnly?: boolean;
  /** The CMS works it out on read, so it is never handed off. */
  virtual?: boolean;
  /** The collection a `relation` or a `media` field points at. */
  to?: string;
  /** A `relation` that holds several, in order. */
  many?: boolean;
  /** The block types a `blocks` field takes. */
  types?: string[];
};

export type ListedBlock = { slug: string; label: string; group: string; fields: ListedField[] };

/** A kind of page the website has: a CMS collection whose documents hold blocks. */
export type ListedCollection = {
  slug: string;
  label: string;
  /** The field that names a document. */
  title: string;
  /** The `blocks` field the page is composed in. */
  layout: string;
  fields: ListedField[];
};

export type SiteList = { collections: ListedCollection[]; blocks: ListedBlock[] };

export type PageId = number | string;
export type PageItem = { collection: string; id: PageId; title: string; draft: boolean };
/** A document of the CMS a `relation` can point at. */
export type Option = { id: PageId; title: string };
export type Media = {
  id: PageId;
  name: string;
  /** Where the picture or video loads from; a path is the website's. */
  src: string;
  kind: 'image' | 'video';
  alt?: string;
  w?: number;
  h?: number;
  poster?: string;
};
export type MediaPage = { items: Media[]; total: number };

/** What the composer asks the website's CMS for. All of it is reading. */
export type Asks = {
  pages: { ask: object; answer: PageItem[] };
  page: { ask: { collection: string; id: PageId }; answer: Record<string, unknown> };
  media: { ask: { query: string; page: number }; answer: MediaPage };
  mediaById: { ask: { ids: PageId[] }; answer: Media[] };
  options: { ask: { collection: string }; answer: Option[] };
};
export type Ask = keyof Asks;

/** Where something being dragged would land, as the canvas reads it from the page. */
export type Spot = {
  /** The block under the pointer; null for the page's own part, outside every block. */
  id: string | null;
  edge: 'top' | 'bottom' | 'in';
  /** The picture under the pointer: which one of the block's own, in page order, and how many it has. */
  picture?: { index: number; of: number };
};

export type ToSite =
  | { type: 'hello' }
  | { type: 'page'; version: number; collection: string; id: PageId | null; data: Record<string, unknown> }
  /** A file added in the composer, which the CMS does not hold yet. */
  | { type: 'file'; name: string; blob: Blob; w?: number; h?: number; alt?: string }
  | { type: 'select'; id: string | null }
  | { type: 'over'; x: number; y: number; what: 'block' | 'media'; into: string[] }
  | { type: 'out' }
  | { [K in Ask]: { type: 'ask'; ticket: number; what: K; with: Asks[K]['ask'] } }[Ask];

export type FromSite =
  | ({ type: 'ready' } & SiteList)
  /** `marked` is false when the page drew another number of elements than it has blocks: none can be clicked. */
  | { type: 'drawn'; version: number; marked: boolean }
  | { type: 'problem'; version: number; error: string }
  /** A click: the block, and on a block already selected the words under the pointer, the closest element's first. */
  | { type: 'select'; id: string | null; words?: string[] }
  | { type: 'spot'; spot: Spot | null }
  | { type: 'key'; key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  | { type: 'answer'; ticket: number; value?: unknown; error?: string };

/** The id the page's own fields are selected by: its title, its hero, everything that is no block. */
export const PAGE = 'page';
