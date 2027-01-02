// What is selected, on the right: every field the CMS has for it, by the CMS's own groups.
import { useEffect, useRef, useState } from 'react';
import { type ListedField, PAGE } from '../../core/composer/protocol.ts';
import { fieldProblems, isShown, labelOf } from '../../core/composer/site.ts';
import { type Found, find, typesFor } from '../../core/composer/tree.ts';
import { Button } from '../ui/Button';
import { Controls } from './Controls';
import { actions, useStore, type Work } from './store';
import { Tiles } from './Tiles';

type Owner = { id: string; fields: ListedField[]; data: Record<string, any>; nested: boolean };

function Fields({ id, fields, data, nested }: Owner) {
  const shown = fields.filter((f) => f.kind && f.kind !== 'blocks' && isShown(f, data, nested));
  const kept = fields.filter((f) => !f.kind && !f.virtual && data[f.name] != null);
  const problems = fieldProblems(fields, data, nested);
  const groups = [...new Set(shown.map((f) => f.group ?? 'Content'))];
  return (
    <>
      {problems.length ? (
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {groups.map((group) => (
        <section key={group} className="group">
          <h3>{group}</h3>
          <Controls
            fields={shown.filter((f) => (f.group ?? 'Content') === group)}
            data={data}
            set={(name, value) => actions.edit(id, name, value)}
          />
        </section>
      ))}
      {kept.length ? (
        <p className="note">{`Kept as it is, and edited in the CMS: ${kept.map((f) => f.label).join(', ')}.`}</p>
      ) : null}
    </>
  );
}

const NAME: ListedField = {
  name: 'blockName',
  label: 'Name in the CMS',
  kind: 'text',
  hint: 'For Layers only. It never shows on the page.',
};

function Tools({
  id,
  label,
  swapping,
  onSwap,
}: {
  id: string;
  label: string;
  swapping: boolean;
  onSwap?: () => void;
}) {
  const tool = (
    icon: 'arrow-up' | 'arrow-down' | 'copy-01' | 'trash-01',
    [does, title]: [string, string],
    onClick: () => void,
  ) => (
    <Button
      size="sm"
      kind="tertiary"
      icon={icon}
      iconSize={16}
      aria-label={does}
      title={title}
      onClick={onClick}
    />
  );
  return (
    <div className="actions">
      <span>
        {onSwap ? (
          <Button
            size="sm"
            icon="swap"
            iconSize={16}
            label="Swap"
            aria-expanded={swapping}
            onClick={onSwap}
          />
        ) : null}
      </span>
      {tool('arrow-up', [`Move ${label} up`, 'Move up (Alt ↑)'], () => actions.nudge(id, -1))}
      {tool('arrow-down', [`Move ${label} down`, 'Move down (Alt ↓)'], () => actions.nudge(id, 1))}
      {tool('copy-01', [`Duplicate ${label}`, 'Duplicate (⌘ D)'], () => actions.duplicate(id))}
      {tool('trash-01', [`Delete ${label}`, 'Delete'], () => actions.remove(id))}
    </div>
  );
}

function BlockPanel({ work, found }: { work: Work; found: Found }) {
  const [swapping, setSwapping] = useState(false);
  const { block, parent } = found;
  const { id, blockType } = block;
  const spec = work.site.specs.get(blockType);
  const types = typesFor(work.at, work.data, id).filter((type) => !work.site.specs.get(type)?.holds);
  const canSwap = Boolean(spec && !spec.holds && types.length > 1);
  return (
    <>
      <Tools
        id={id}
        label={labelOf(work.site, block)}
        swapping={swapping}
        onSwap={canSwap ? () => setSwapping(!swapping) : undefined}
      />
      {swapping ? (
        <>
          <p className="note">
            Copy and pictures come along. Anything the new block has no place for is kept, and comes back when
            a later swap has one.
          </p>
          <Tiles
            work={work}
            only={types}
            current={blockType}
            onPick={(type) => {
              actions.swap(id, type);
              setSwapping(false);
            }}
          />
        </>
      ) : (
        <>
          {spec ? (
            <Fields id={id} fields={spec.fields} data={block} nested={parent !== null} />
          ) : (
            <p className="note">The website did not list this block. It keeps its place and its content.</p>
          )}
          <section className="group">
            <h3>Note</h3>
            <Controls fields={[NAME]} data={block} set={(name, value) => actions.edit(id, name, value)} />
          </section>
        </>
      )}
    </>
  );
}

const KEYS = [
  ['Click twice', 'Edit the words under the pointer'],
  ['Alt ↑ ↓', 'Move the block'],
  ['⌘ D', 'Duplicate'],
  ['Delete', 'Remove'],
  ['⌘ Z', 'Undo'],
  ['⇧ ⌘ Z', 'Redo'],
  ['1 to 9', 'Show a take'],
  ['← →', 'Fold a block in Layers'],
  ['P', 'Preview'],
  ['Esc', 'Deselect, or leave preview'],
];

function Nothing() {
  return (
    <>
      <p className="note">Pick something on the page or in Layers to change its layout, copy and pictures.</p>
      <dl className="keys">
        {KEYS.map(([keys, what]) => (
          <div key={what}>
            <dt>{keys}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Puts the cursor in the field whose words were clicked on the page. */
function useFocus(panel: { current: HTMLElement | null }) {
  const { focus } = useStore();
  useEffect(() => {
    if (!focus) return;
    const el = panel.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(focus)}"]`);
    const closed = el?.closest('details');
    if (closed) closed.open = true;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'center' });
    actions.focused();
  }, [focus, panel]);
}

export function RightPanel({ work }: { work: Work }) {
  const { selected } = useStore();
  const panel = useRef<HTMLElement>(null);
  const found = find(work.at, work.data, selected);
  const page = selected === PAGE;
  useFocus(panel);
  return (
    <aside ref={panel} className="panel panel-right" aria-label="Selection">
      <h2>{found ? labelOf(work.site, found.block) : page ? 'Page' : 'Nothing selected'}</h2>
      <div className="panel-body" key={selected}>
        {found ? <BlockPanel work={work} found={found} /> : null}
        {page ? <Fields id={PAGE} fields={work.collection.fields} data={work.data} nested={false} /> : null}
        {!found && !page ? <Nothing /> : null}
      </div>
    </aside>
  );
}
