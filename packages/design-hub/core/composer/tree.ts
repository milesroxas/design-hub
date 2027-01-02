// The page's blocks as a tree: where one is, and every way to move one.

import { type Data, getPath, setPath } from './paths.ts';
import type { ListedCollection } from './protocol.ts';
import { type Block, kidsOf, layoutField, type Site } from './site.ts';

/** A page being composed: a document of one collection, saved or not, as the CMS holds it. */
export type Tree = { site: Site; collection: ListedCollection };
export type Place = { parent: string | null; index: number };
export type Found = Place & { block: Block; siblings: Block[] };

export const layoutOf = ({ collection }: Tree, data: Data): Block[] => getPath(data, collection.layout) ?? [];

/** Every block, in page order, with the block it is in. */
export function allBlocks(tree: Tree, data: Data): Found[] {
  const walk = (siblings: Block[], parent: string | null): Found[] =>
    siblings.flatMap((block, index) => [
      { block, parent, index, siblings },
      ...walk(kidsOf(tree.site, block) ?? [], block.id),
    ]);
  return walk(layoutOf(tree, data), null);
}

export const find = (tree: Tree, data: Data, id: string | null): Found | null =>
  (id && allBlocks(tree, data).find((f) => f.block.id === id)) || null;

function editSiblings(tree: Tree, data: Data, parent: string | null, edit: (list: Block[]) => Block[]): Data {
  const within = (list: Block[]): Block[] =>
    list.map((b) => {
      const kids = kidsOf(tree.site, b);
      const holds = tree.site.specs.get(b.blockType)?.holds;
      if (!kids || !holds) return b;
      const next = b.id === parent ? edit(kids) : within(kids);
      // A block nothing changed in stays the same object, so the panels know it.
      return next.every((k, i) => k === kids[i]) && next.length === kids.length
        ? b
        : setPath(b, holds.name, next);
    });
  const top = layoutOf(tree, data);
  return setPath(data, tree.collection.layout, parent === null ? edit(top) : within(top));
}

export function replace(tree: Tree, data: Data, id: string, next: Block): Data {
  const at = find(tree, data, id);
  return at ? editSiblings(tree, data, at.parent, (list) => list.map((b) => (b.id === id ? next : b))) : data;
}

export const insert = (tree: Tree, data: Data, place: Place, block: Block): Data =>
  editSiblings(tree, data, place.parent, (list) => list.toSpliced(place.index, 0, block));

export function remove(tree: Tree, data: Data, id: string): Data {
  const at = find(tree, data, id);
  return at ? editSiblings(tree, data, at.parent, (list) => list.filter((b) => b.id !== id)) : data;
}

/** The block types a place takes: the page's own, or those of the block it is in. */
function typesAt(tree: Tree, data: Data, parent: string | null): string[] {
  if (parent === null) return layoutField(tree.collection)?.types ?? [];
  const block = find(tree, data, parent)?.block;
  return (block && tree.site.specs.get(block.blockType)?.holds?.types) ?? [];
}
export const takes = (tree: Tree, data: Data, parent: string | null, type: string) =>
  typesAt(tree, data, parent).includes(type);

/** The types that could stand where this block stands. */
export const typesFor = (tree: Tree, data: Data, id: string) =>
  typesAt(tree, data, find(tree, data, id)?.parent ?? null);

/** The blocks around this one, from the closest out. */
function parentsOf(tree: Tree, data: Data, id: string | null): string[] {
  const at = find(tree, data, id);
  return at?.parent ? [at.parent, ...parentsOf(tree, data, at.parent)] : [];
}

export function move(tree: Tree, data: Data, id: string, to: Place): Data {
  const from = find(tree, data, id);
  if (!from || to.parent === id || parentsOf(tree, data, to.parent).includes(id)) return data;
  if (!takes(tree, data, to.parent, from.block.blockType)) return data;
  const index = from.parent === to.parent && from.index < to.index ? to.index - 1 : to.index;
  return insert(tree, remove(tree, data, id), { parent: to.parent, index }, from.block);
}

/** One step up or down in reading order: past its parent's edge, a block goes into the next one that takes it. */
export function nudge(tree: Tree, data: Data, id: string, by: 1 | -1): Data {
  const at = find(tree, data, id);
  if (!at) return data;
  const next = at.index + by;
  if (next >= 0 && next < at.siblings.length)
    return move(tree, data, id, { parent: at.parent, index: by > 0 ? next + 1 : next });
  const parent = find(tree, data, at.parent);
  if (!parent) return data;
  const ahead =
    by > 0 ? parent.siblings.slice(parent.index + 1) : parent.siblings.slice(0, parent.index).reverse();
  const beside = ahead.find((b) => takes(tree, data, b.id, at.block.blockType));
  const end = beside ? (kidsOf(tree.site, beside) ?? []).length : 0;
  return beside ? move(tree, data, id, { parent: beside.id, index: by > 0 ? 0 : end }) : data;
}

/** Where a new block goes when nobody says: in the selected block, after it, or at the end of the page; null when nowhere takes it. */
export function placeFor(tree: Tree, data: Data, selected: string | null, type: string): Place | null {
  const ok = (parent: string | null) => takes(tree, data, parent, type);
  const at = find(tree, data, selected);
  if (at && ok(at.block.id)) return { parent: at.block.id, index: kidsOf(tree.site, at.block)?.length ?? 0 };
  for (let beside = at; beside; beside = find(tree, data, beside.parent))
    if (ok(beside.parent)) return { parent: beside.parent, index: beside.index + 1 };
  const top = layoutOf(tree, data);
  const last = top.findLast((b) => ok(b.id));
  if (last) return { parent: last.id, index: kidsOf(tree.site, last)?.length ?? 0 };
  return ok(null) ? { parent: null, index: top.length } : null;
}
