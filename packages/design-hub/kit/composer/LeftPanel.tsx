// The page on the left: its blocks in order, every block there is, and the website's media.
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { PAGE } from '../../core/composer/protocol.ts';
import { fieldProblems, kidsOf, labelOf, nameOf, problemsOf } from '../../core/composer/site.ts';
import { allBlocks, type Found } from '../../core/composer/tree.ts';
import { plural } from '../format';
import { Icon } from '../Icon';
import { Button, Segmented } from '../ui/Button';
import { MediaShelf } from './MediaShelf';
import { actions, type Place, readState, takers, useStore, type Work } from './store';
import { Tiles, Wire } from './Tiles';

type Edge = 'top' | 'bottom' | 'in';
const INDENT = 24;

/** Dropping on a row: inside it when it takes what is dragged, else above or below it. */
function useRowDrop(id: string, place: Place | undefined) {
  const [edge, setEdge] = useState<Edge | null>(null);
  const over = (e: DragEvent<HTMLElement>) => {
    const into = place ? takers() : [];
    const inside = into.includes(id);
    if (!place || (!inside && !into.includes(place.parent ?? PAGE))) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    setEdge(inside ? 'in' : e.clientY < box.top + box.height / 2 ? 'top' : 'bottom');
  };
  const drop = (e: DragEvent) => {
    if (!place || !edge) return;
    e.preventDefault();
    const beside = { parent: place.parent, index: place.index + (edge === 'bottom' ? 1 : 0) };
    actions.dropBlock(edge === 'in' ? { parent: id, index: 0 } : beside);
    if (edge === 'in') actions.fold([id], false);
    setEdge(null);
  };
  return { edge, handlers: { onDragOver: over, onDragLeave: () => setEdge(null), onDrop: drop } };
}

type RowProps = {
  id: string;
  label: string;
  name: string;
  wire?: Parameters<typeof Wire>[0]['spec'];
  depth?: number;
  place?: Place;
  problems: number;
  /** The blocks inside it, for a block that holds some. */
  inside?: string[];
};

function Fold({ id, title, folded }: { id: string; title: string; folded: boolean }) {
  return (
    <button
      type="button"
      className="row-fold"
      aria-expanded={!folded}
      aria-label={`Blocks in ${title}`}
      onClick={() => actions.fold([id], !folded)}
    >
      <Icon name="chevron-down" size={16} />
    </button>
  );
}

const startMove = (id: string) => (e: DragEvent) => {
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setData('text/plain', id);
  actions.startDrag({ kind: 'move', id });
};

const foldByKey = (id: string, folds: boolean) => (e: KeyboardEvent) => {
  if (!folds || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  actions.fold([id], e.key === 'ArrowLeft');
};

/** Whether a row's blocks can be folded, are, and hide the selected one. */
function foldOf(id: string, inside: string[] = []) {
  const { selected, closed } = readState();
  const folds = inside.length > 0;
  const folded = folds && closed.includes(id);
  return {
    folds,
    folded,
    count: folded ? inside.length : 0,
    holds: folded && inside.includes(selected ?? ''),
  };
}

function RowName({ label, name }: { label: string; name: string }) {
  return (
    <>
      <span className="row-name">{name || label}</span>
      {name ? <span className="sr-only">{label}</span> : null}
    </>
  );
}

function RowEnd({ count, problems, place }: { count: number; problems: number; place: boolean }) {
  return (
    <>
      {count ? <span className="row-count">{count}</span> : null}
      {problems ? (
        <span className="row-problem" title={`${plural(problems, 'thing')} missing`}>
          <Icon name="alert-triangle" size={12} label="Something is missing" />
        </span>
      ) : null}
      {place ? <Icon name="grip" size={16} className="icon row-grip" /> : null}
    </>
  );
}

function Row({ id, label, name, wire, depth = 0, place, problems, inside }: RowProps) {
  const { selected } = useStore();
  const { edge, handlers } = useRowDrop(id, place);
  const { folds, folded, count, holds } = foldOf(id, inside);
  const section = inside && '';
  return (
    <li className="layer" data-section={section}>
      <button
        type="button"
        className={`row row-${edge}`}
        style={{ paddingLeft: 8 + depth * INDENT }}
        title={name && `${label}: ${name}`}
        data-row={id}
        data-section={section}
        data-holds={holds || undefined}
        aria-current={selected === id || undefined}
        draggable={Boolean(place)}
        onClick={() => actions.select(id)}
        onKeyDown={foldByKey(id, folds)}
        onDragStart={startMove(id)}
        onDragEnd={() => actions.startDrag(null)}
        {...handlers}
      >
        {inside ? <span className="row-slot" /> : <Wire spec={wire} />}
        <RowName label={label} name={name} />
        <RowEnd count={count} problems={problems} place={Boolean(place)} />
      </button>
      {folds ? (
        <span className="row-fold-at" style={{ left: depth * INDENT }}>
          <Fold id={id} title={name || label} folded={folded} />
        </span>
      ) : null}
    </li>
  );
}

/** The blocks on show in Layers, each with how deep it is: what is inside a folded one is left out. */
function rowsOf({ at, data }: Work, closed: string[]): (Found & { depth: number })[] {
  const seen = new Map<string, number>();
  return allBlocks(at, data).flatMap((found) => {
    const above = found.parent === null ? -1 : seen.get(found.parent);
    if (above === undefined) return [];
    const depth = above + 1;
    if (!closed.includes(found.block.id)) seen.set(found.block.id, depth);
    return [{ ...found, depth }];
  });
}

function Layers({ work }: { work: Work }) {
  const { selected, closed } = useStore();
  const list = useRef<HTMLUListElement>(null);
  const { site, data, collection, at } = work;
  const all = allBlocks(at, data);
  const folding = all.filter(({ block }) => kidsOf(site, block)?.length).map(({ block }) => block.id);
  const allFolded = folding.length > 0 && folding.every((id) => closed.includes(id));
  useEffect(() => {
    if (selected)
      list.current
        ?.querySelector(`[data-row="${CSS.escape(selected)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <>
      <div className="layers-head">
        <h3>{plural(all.length, 'block')}</h3>
        {folding.length ? (
          <Button
            size="sm"
            kind="tertiary"
            label={allFolded ? 'Expand all' : 'Collapse all'}
            onClick={() => actions.fold(folding, !allFolded)}
          />
        ) : null}
      </div>
      <ul ref={list} className="outline" aria-label="Layers">
        <Row id={PAGE} label="Page" name="" problems={fieldProblems(collection.fields, data).length} />
        {rowsOf(work, closed).map(({ block, parent, index, depth }) => {
          const kids = kidsOf(site, block);
          return (
            <Row
              key={block.id}
              id={block.id}
              label={labelOf(site, block)}
              name={nameOf(site, block) || (kids?.[0] ? nameOf(site, kids[0]) : '')}
              wire={site.specs.get(block.blockType)}
              depth={depth}
              place={{ parent, index }}
              problems={problemsOf(site, block, parent !== null).length}
              inside={kids?.map((k) => k.id)}
            />
          );
        })}
      </ul>
    </>
  );
}

type Tab = 'layers' | 'blocks' | 'media';
export function LeftPanel({ work }: { work: Work }) {
  const { selected } = useStore();
  const [tab, setTab] = useState<Tab>('layers');
  return (
    <aside className="panel panel-left" aria-label="Page">
      <h2 className="sr-only">Page</h2>
      <Segmented<Tab>
        label="Page panel"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'layers', label: 'Layers' },
          { value: 'blocks', label: 'Blocks' },
          { value: 'media', label: 'Media' },
        ]}
      />
      <div className="panel-body">
        {tab === 'layers' ? <Layers work={work} /> : null}
        {tab === 'blocks' ? (
          <>
            <p className="note">Click to add after the selection, or drag onto the page.</p>
            <Tiles work={work} draggable onPick={(type) => actions.add(type)} />
          </>
        ) : null}
        {tab === 'media' ? (
          <>
            <p className="note">Drag onto any picture on the page, or click to fill the selected block.</p>
            <MediaShelf onPick={(ref) => actions.giveMedia(selected, ref)} />
          </>
        ) : null}
      </div>
    </aside>
  );
}
