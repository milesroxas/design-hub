// The bar over the page: which page and take, how wide it is seen, and what to do with it.

import { keyOf, type Saved } from '../../core/composer/saved.ts';
import { collectionOf } from '../../core/composer/site.ts';
import { Button, Chevron } from '../ui/Button';
import { type MenuEntry, Select, useMenu } from '../ui/Menu';
import { openSheet } from '../ui/Overlay';
import { HandOff } from './HandOff';
import { actions, readState, saveNow, useStore, type Work, workOf } from './store';

export type Width = 'desktop' | 'tablet' | 'phone';
const WIDTHS = [
  { value: 'desktop', label: 'Desktop', desc: '1440px' },
  { value: 'tablet', label: 'Tablet', desc: '834px' },
  { value: 'phone', label: 'Phone', desc: '390px' },
];

/** Every page there is to open: new ones kept only here, then each collection's, with a blank one over them. */
function pageItems({ site, pages, saved }: ReturnType<typeof readState>): MenuEntry[] {
  const kept = new Map(saved.map((s) => [s.key, s]));
  const fresh = (s: Saved) => s.id === null;
  const news = saved.filter(fresh).map((s) => ({
    label: s.title,
    value: s.key,
    desc: (site && collectionOf(site, s.collection)?.label) || s.collection,
    onClick: () => void actions.openSaved(s.key),
  }));
  return [
    ...(news.length ? [{ heading: 'Only here' }, ...news] : []),
    ...(site?.collections ?? []).flatMap((c): MenuEntry[] => [
      { heading: c.label },
      { label: 'Blank page', icon: 'plus', onClick: () => void actions.openNew(c) },
      ...pages
        .filter((p) => p.collection === c.slug)
        .map((p) => {
          const key = keyOf(p.collection, p.id, '');
          const here = kept.has(key);
          return {
            label: p.title,
            value: key,
            desc: here ? 'Composed here' : p.draft ? 'Draft' : undefined,
            onClick: () => void (here ? actions.openSaved(key) : actions.openPage(p.collection, p.id)),
          };
        }),
    ]),
    '-',
    { label: 'All tools', onClick: () => location.assign(`${import.meta.env.BASE_URL}#/tools`) },
  ];
}

export function PageMenu({ label }: { label: string }) {
  const store = useStore();
  const pages = useMenu({
    items: pageItems(store),
    selected: store.open?.key,
    checkable: true,
    align: 'start',
    width: 340,
    label: 'Pages',
    className: 'menu-long',
  });
  return (
    <>
      <Button
        size="sm"
        kind="tertiary"
        label={label}
        title={label}
        trailing={<Chevron />}
        className="bar-work"
        {...pages.triggerProps}
      />
      {pages.menu}
    </>
  );
}

function takeItems(work: Work): MenuEntry[] {
  const { doc, open } = readState();
  const takes = doc?.takes ?? [];
  return [
    ...takes.map((t, i) => ({
      label: `Take ${t.name}`,
      value: t.id,
      checked: t.id === work.take.id,
      keys: i < 9 ? [String(i + 1)] : undefined,
      onClick: () => actions.showTake(t.id),
    })),
    '-',
    { label: 'Copy into a new take', icon: 'plus', onClick: actions.addTake },
    ...(open && open.id !== null
      ? [{ label: 'Read the page from the CMS again', onClick: () => void actions.readAgain() }]
      : []),
    ...(takes.length > 1
      ? [
          {
            label: `Delete take ${work.take.name}`,
            icon: 'trash-01' as const,
            danger: true,
            onClick: () => actions.removeTake(work.take.id),
          },
        ]
      : []),
  ];
}

const SAVING = {
  kept: 'Saved in the project',
  waiting: 'Saving',
  failed: 'Not saved',
  behind: 'Not saved: changed elsewhere',
};
const STUCK = ['failed', 'behind'];

export function Bar({
  work,
  width,
  setWidth,
  onPreview,
}: {
  work: Work;
  width: Width;
  setWidth: (w: Width) => void;
  onPreview: () => void;
}) {
  const { open, canUndo, canRedo, saving } = useStore();
  const { take, data, collection } = work;
  const takes = useMenu({ align: 'start', width: 280, label: 'Takes', items: takeItems(work) });
  const handOff = () => {
    void saveNow();
    openSheet({
      title: 'Hand off',
      width: 720,
      content: () => {
        const now = workOf(readState()) ?? work;
        return <HandOff work={now} id={open?.id ?? null} />;
      },
    });
  };
  return (
    <div className="bar">
      <div className="bar-group">
        <PageMenu label={String(data[collection.title] || 'Untitled')} />
        <Button
          size="sm"
          kind="tertiary"
          label={`Take ${take.name}`}
          trailing={<Chevron />}
          className="bar-take"
          {...takes.triggerProps}
        />
        {takes.menu}
      </div>
      <div className="bar-group">
        <span id="bar-width" className="sr-only">
          Page width
        </span>
        <Select
          labelId="bar-width"
          aria-label="Page width"
          className="bar-width"
          value={width}
          width={124}
          options={WIDTHS}
          onChange={(v) => setWidth(v as Width)}
        />
        <Button size="sm" kind="tertiary" label="Preview" title="Preview (P)" onClick={onPreview} />
      </div>
      <div className="bar-group">
        <span className="bar-saving" role="status" data-stuck={STUCK.includes(saving) || undefined}>
          {SAVING[saving]}
        </span>
        <Button
          size="sm"
          kind="tertiary"
          icon="undo"
          iconSize={16}
          aria-label="Undo"
          title="Undo (⌘ Z)"
          disabled={!canUndo}
          onClick={actions.undo}
        />
        <Button
          size="sm"
          kind="tertiary"
          icon="redo"
          iconSize={16}
          aria-label="Redo"
          title="Redo (⇧ ⌘ Z)"
          disabled={!canRedo}
          onClick={actions.redo}
        />
        <Button size="sm" kind="primary" label="Hand off" className="bar-main" onClick={handOff} />
      </div>
    </div>
  );
}
