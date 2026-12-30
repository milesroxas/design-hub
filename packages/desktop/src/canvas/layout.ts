// Where artboards stand on the canvas, and what of it the window shows. Pure: sizes and
// places in the canvas's own pixels, the view as an offset in the window's and a zoom.

export type Rect = { x: number; y: number; width: number; height: number };
/** One prototype's page, at one variant and one size. */
export type Board = Rect & {
  id: string;
  variant: number;
  /** The height of its page's window, when the artboard is taller to show the whole page. */
  window?: number;
};
export type View = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };

/** The least space between two artboards. */
export const GAP = 80;
/** Between rows, where an artboard's name stands too. */
const ROW_GAP = 160;
export const SMALLEST = 200;
export const LARGEST = 4000;
/** The tallest an artboard is made: a whole page is taller than any window. */
export const TALLEST = 20000;
const ZOOMS = { least: 0.05, most: 4 };
/** The space around what a fit shows, in the window's pixels. */
const MARGIN = 56;

export const SIZES = [
  { name: 'Phone', width: 390, height: 844 },
  { name: 'Tablet', width: 834, height: 1194 },
  { name: 'Laptop', width: 1280, height: 800 },
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'Wide', width: 1920, height: 1080 },
] as const;

/** A size's name, by its width: a page is laid out by width, whatever the height. */
export const sizeName = (width: number) => SIZES.find((s) => s.width === width)?.name ?? 'Custom';

const near = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

const free = (at: Rect, others: readonly Rect[]) => !others.some((o) => near(at, o, GAP));

/** The place nearest to where `rect` is that keeps the gap to every other artboard. */
export function settle(rect: Rect, others: readonly Rect[]): { x: number; y: number } {
  const at = { x: Math.round(rect.x), y: Math.round(rect.y) };
  if (free({ ...rect, ...at }, others)) return at;
  // Beside or above and below each other artboard: the nearest free place is on one of these lines.
  const xs = [at.x, ...others.flatMap((o) => [o.x + o.width + GAP, o.x - rect.width - GAP])];
  const ys = [at.y, ...others.flatMap((o) => [o.y + o.height + GAP, o.y - rect.height - GAP])];
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - at.x, p.y - at.y);
  return xs
    .flatMap((x) => ys.map((y) => ({ x, y })))
    .filter((p) => free({ ...rect, ...p }, others))
    .reduce((best, p) => (far(p) < far(best) ? p : best), {
      x: Math.max(...others.map((o) => o.x + o.width)) + GAP,
      y: at.y,
    });
}

/** The boards with one changed, and put where it overlaps none. */
export function changed(boards: readonly Board[], id: string, to: Partial<Rect>): Board[] {
  const others = boards.filter((b) => b.id !== id);
  return boards.map((b) => {
    if (b.id !== id) return b;
    const next = { ...b, ...to };
    // A height someone gives is the window's.
    if (to.height !== undefined) delete next.window;
    return { ...next, ...settle(next, others) };
  });
}

/**
 * The boards with one made as tall as its whole page. It stays where it is, and those under it
 * move down together, only as far as it needs.
 */
export function wholePage(boards: readonly Board[], id: string, page: number): Board[] {
  const board = boards.find((b) => b.id === id);
  const height = Math.min(TALLEST, Math.ceil(page));
  if (!board || height <= board.height) return [...boards];
  const end = board.y + board.height;
  const under = boards.filter((b) => b.y >= end);
  const down = Math.max(0, board.y + height + ROW_GAP - Math.min(...under.map((b) => b.y)));
  return boards.map((b) => {
    if (b.id === id) return { ...b, height, window: b.window ?? b.height };
    return under.includes(b) ? { ...b, y: b.y + down } : b;
  });
}

/** A new artboard beside `from`, or after the last. */
export function added(boards: readonly Board[], board: Omit<Board, 'x' | 'y'>, from?: Board): Board {
  const near = from ?? boards.at(-1);
  const at = near ? { x: near.x + near.width + GAP, y: near.y } : { x: 0, y: 0 };
  return { ...board, ...at, ...settle({ ...board, ...at }, boards) };
}

/** A prototype's first canvas: its variants side by side, on a laptop above and a phone below. */
export function laidOut(variants: number, id: () => string): Board[] {
  const rows = [SIZES[2], SIZES[0]];
  const column = rows[0].width + GAP;
  let y = 0;
  return rows.flatMap(({ width, height }) => {
    const row = Array.from({ length: Math.max(1, variants) }, (_, n) => ({
      id: id(),
      variant: n + 1,
      x: n * column,
      y,
      width,
      height,
    }));
    y += height + ROW_GAP;
    return row;
  });
}

export const clampZoom = (zoom: number) => Math.min(ZOOMS.most, Math.max(ZOOMS.least, zoom));

/** The view zoomed by `factor`, with the point of the window at `x`, `y` staying where it is. */
export function zoomedAt(view: View, factor: number, x: number, y: number): View {
  const zoom = clampZoom(view.zoom * factor);
  const by = zoom / view.zoom;
  return { zoom, x: x - (x - view.x) * by, y: y - (y - view.y) * by };
}

export function around(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}

/** The view that shows all of `rects`, never larger than life. */
export function fitted(rects: readonly Rect[], window: Size): View {
  if (rects.length === 0) return { x: MARGIN, y: MARGIN, zoom: 1 };
  const all = around(rects);
  const zoom = clampZoom(
    Math.min(1, (window.width - 2 * MARGIN) / all.width, (window.height - 2 * MARGIN) / all.height),
  );
  return {
    zoom,
    x: (window.width - all.width * zoom) / 2 - all.x * zoom,
    y: (window.height - all.height * zoom) / 2 - all.y * zoom,
  };
}

/** Whether any of `rect` is in the window. */
export const inView = (rect: Rect, view: View, window: Size) =>
  rect.x * view.zoom + view.x < window.width &&
  (rect.x + rect.width) * view.zoom + view.x > 0 &&
  rect.y * view.zoom + view.y < window.height &&
  (rect.y + rect.height) * view.zoom + view.y > 0;

/**
 * The artboards whose pages run, newest seen first: every one in view, and those seen last up
 * to `most`, so a page just out of view is still there when the person comes back to it.
 */
export function running(
  had: readonly string[],
  boards: readonly Board[],
  view: View,
  window: Size,
  most: number,
): string[] {
  const seen = boards.filter((b) => inView(b, view, window)).map((b) => b.id);
  const rest = had.filter((id) => !seen.includes(id) && boards.some((b) => b.id === id));
  return [...seen, ...rest].slice(0, Math.max(most, seen.length));
}

// --- The canvas as its file keeps it (`.design-hub/canvas.json`) ---

export type Kept = { version: 1; prototypes: Record<string, { boards: Board[]; view: View | null }> };
export const NOTHING: Kept = { version: 1, prototypes: {} };

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const isBoard = (v: unknown): v is Board =>
  isObject(v) &&
  typeof v.id === 'string' &&
  [v.x, v.y, v.variant].every(isNumber) &&
  [v.width, v.height, v.window ?? SMALLEST].every((n) => isNumber(n) && n >= SMALLEST) &&
  Number(v.width) <= LARGEST &&
  Number(v.height) <= TALLEST;

const isView = (v: unknown): v is View =>
  isObject(v) && isNumber(v.x) && isNumber(v.y) && isNumber(v.zoom) && clampZoom(v.zoom) === v.zoom;

/** The file's canvas, with what does not read left out: a file a person edited never stops the app. */
export function readKept(file: unknown): Kept {
  if (!isObject(file) || file.version !== 1 || !isObject(file.prototypes)) return NOTHING;
  const prototypes: Kept['prototypes'] = {};
  for (const [slug, one] of Object.entries(file.prototypes)) {
    if (!isObject(one) || !Array.isArray(one.boards)) continue;
    const boards: Board[] = [];
    for (const board of one.boards.filter(isBoard)) boards.push({ ...board, ...settle(board, boards) });
    if (boards.length > 0) prototypes[slug] = { boards, view: isView(one.view) ? one.view : null };
  }
  return { version: 1, prototypes };
}
