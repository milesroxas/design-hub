// One control per kind of field the website's blocks have.
import { type DragEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { getPath, setPath } from '../../core/composer/paths.ts';
import type { ListedField, Media, PageId } from '../../core/composer/protocol.ts';
import { isEditable, type Rich, toMarkdown } from '../../core/composer/rich.ts';
import { blankRow, isShown, type MediaRef } from '../../core/composer/site.ts';
import { Icon } from '../Icon';
import { Button, Checkbox, Segmented } from '../ui/Button';
import { Select } from '../ui/Menu';
import { MediaShelf, Thumb } from './MediaShelf';
import { actions, addFiles, mediaOf, useStore } from './store';

export type Edit = { value: any; set: (value: unknown) => void; path: string };
type Props = { field: ListedField; edit: Edit };

const Hint = ({ children }: { children?: string }) => (children ? <p className="note">{children}</p> : null);

const Needed = ({ when }: { when?: boolean }) => (when ? <em>Needed</em> : null);

function Words({ field, edit }: Props) {
  const id = useId();
  const value = String(edit.value ?? '');
  const input = {
    id,
    'data-path': edit.path,
    value,
    onChange: (e: { currentTarget: { value: string } }) => edit.set(e.currentTarget.value),
  };
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label}
        <Needed when={field.req && !value.trim()} />
      </label>
      {field.kind === 'text' ? <input {...input} /> : <textarea rows={2} {...input} />}
      <Hint>{field.hint}</Hint>
    </div>
  );
}

function RichWords({ field, edit }: Props) {
  const id = useId();
  const value = toMarkdown(edit.value as Rich);
  if (!isEditable(edit.value as Rich))
    return (
      <div className="field">
        <span className="label">{field.label}</span>
        <Hint>This copy has formatting only the CMS can hold, so it is kept as it is. Edit it there.</Hint>
        <Hint>{field.hint}</Hint>
      </div>
    );
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label}
        <Needed when={field.req && !value.trim()} />
      </label>
      <textarea
        id={id}
        rows={4}
        data-path={edit.path}
        value={value}
        onChange={(e) => edit.set(e.currentTarget.value)}
      />
      <Hint>{field.hint}</Hint>
      <Hint>Markdown: **bold**, *italic*, [link](url), ## heading, - list</Hint>
    </div>
  );
}

function NumberField({ field, edit }: Props) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      <input
        id={id}
        type="number"
        data-path={edit.path}
        min={field.min}
        max={field.max}
        value={edit.value ?? ''}
        onChange={(e) => edit.set(e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber)}
      />
      <Hint>{field.hint}</Hint>
    </div>
  );
}

/** Takes a picture dropped on it, from Media or from outside the browser. */
function usePictureDrop(set: Edit['set']) {
  const { drag } = useStore();
  const dragged = drag?.kind === 'media' ? drag.ref : null;
  return {
    onDragOver: (e: DragEvent) => {
      if (dragged !== null || e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: async (e: DragEvent) => {
      e.preventDefault();
      const ref = dragged ?? (await addFiles(e.dataTransfer.files))[0];
      if (ref != null) set(ref);
    },
  };
}

const pictureName = (value: unknown, media: Media | null) => {
  if (media) return media.name;
  return value == null ? 'None' : `Not in the CMS: ${JSON.stringify(value)}`;
};
const sizeOf = (media: Media | null) => (media?.w ? <em>{`${media.w} × ${media.h}`}</em> : null);

function Picture({ field, edit }: Props) {
  const [choosing, setChoosing] = useState(false);
  const drop = usePictureDrop(edit.set);
  const media = mediaOf(edit.value);
  const empty = edit.value == null;
  const open = empty ? 'Choose' : 'Replace';
  return (
    <div className="field" {...drop}>
      <span className="label">
        {field.label}
        {sizeOf(media)}
        <Needed when={field.req && empty} />
      </span>
      <div className="picture">
        <span className="picture-thumb">
          {media ? <Thumb media={media} /> : <Icon name="image" size={16} />}
        </span>
        <span className="picture-name" title={media?.name}>
          {pictureName(edit.value, media)}
        </span>
        <Button
          size="sm"
          label={choosing ? 'Close' : open}
          aria-expanded={choosing}
          data-path={edit.path}
          onClick={() => setChoosing(!choosing)}
        />
        {empty ? null : (
          <Button
            size="sm"
            kind="tertiary"
            icon="x-close"
            iconSize={16}
            aria-label={`Remove ${field.label}`}
            onClick={() => edit.set(null)}
          />
        )}
      </div>
      {choosing ? (
        <div className="picture-shelf">
          <MediaShelf
            onPick={(ref) => {
              edit.set(ref);
              setChoosing(false);
            }}
          />
        </div>
      ) : null}
      <Hint>{field.hint}</Hint>
    </div>
  );
}

/** Move up, move down and delete, for the nth of a list. */
function ListTools({
  name,
  at,
  of,
  onMove,
  onDelete,
}: {
  name: string;
  at: number;
  of: number;
  onMove: (to: number) => void;
  onDelete: () => void;
}) {
  const tool = (
    icon: 'arrow-up' | 'arrow-down' | 'trash-01',
    label: string,
    onClick: () => void,
    disabled = false,
  ) => (
    <Button
      size="sm"
      kind="tertiary"
      icon={icon}
      iconSize={16}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    />
  );
  return (
    <>
      {tool('arrow-up', `Move ${name} up`, () => onMove(at - 1), at === 0)}
      {tool('arrow-down', `Move ${name} down`, () => onMove(at + 1), at === of - 1)}
      {tool('trash-01', `Remove ${name}`, onDelete)}
    </>
  );
}
const moved = <T,>(list: T[], from: number, to: number) =>
  list.toSpliced(from, 1).toSpliced(to, 0, list[from]);

/** What a row is called: its first words, else its picture's name, else its number. */
function rowName(field: ListedField, row: Record<string, unknown>, i: number): string {
  const inner = field.fields ?? [];
  const words = inner.find((f) => f.kind === 'text' && getPath(row, f.name));
  const picture = inner.find((f) => f.kind === 'media');
  const media = picture && mediaOf(getPath(row, picture.name) as MediaRef);
  return String((words && getPath(row, words.name)) || media?.name || `${field.one ?? 'item'} ${i + 1}`);
}

const rowsAllowed = ({ min, max }: ListedField) =>
  max ? `${min ?? 0} to ${max}` : min ? `${min} or more` : '';

function Rows({ field, edit }: Props) {
  const rows: Record<string, any>[] = edit.value ?? [];
  const one = field.one ?? 'item';
  return (
    <fieldset className="rows">
      <legend>
        {field.label}
        <small>{rowsAllowed(field)}</small>
      </legend>
      {rows.map((row, i) => (
        <details key={row.id ?? i} className="rows-item" open={rows.length < 4 || undefined}>
          <summary>
            <Icon name="chevron-down" size={16} />
            <span>{rowName(field, row, i)}</span>
          </summary>
          <div className="rows-tools">
            <ListTools
              name={`${one} ${i + 1}`}
              at={i}
              of={rows.length}
              onMove={(to) => edit.set(moved(rows, i, to))}
              onDelete={() => edit.set(rows.toSpliced(i, 1))}
            />
          </div>
          <Controls
            fields={(field.fields ?? []).filter((f) => isShown(f, row))}
            data={row}
            path={`${edit.path}.${i}.`}
            set={(name, value) => edit.set(rows.with(i, setPath(row, name, value)))}
          />
        </details>
      ))}
      <Button
        size="sm"
        icon="plus"
        iconSize={16}
        label={`Add ${one}`}
        disabled={Boolean(field.max && rows.length >= field.max)}
        onClick={() => edit.set([...rows, blankRow(field)])}
      />
    </fieldset>
  );
}

function Picks({ chosen, name, set }: { chosen: PageId[]; name: (id: PageId) => string; set: Edit['set'] }) {
  if (!chosen.length) return null;
  return (
    <ol className="picks">
      {chosen.map((id, i) => (
        <li key={id}>
          <span>{name(id)}</span>
          <ListTools
            name={name(id)}
            at={i}
            of={chosen.length}
            onMove={(at) => set(moved(chosen, i, at))}
            onDelete={() => set(chosen.toSpliced(i, 1))}
          />
        </li>
      ))}
    </ol>
  );
}

function useOptions(to = '') {
  const { options } = useStore();
  useEffect(() => void actions.learnOptions(to), [to]);
  return options[to] ?? [];
}

/** One document of another collection, or several. */
function Relation({ field, edit }: Props) {
  const labelId = useId();
  const known = useOptions(field.to);
  const chosen: PageId[] = (field.many && edit.value) || [];
  const offered = known
    .filter((o) => !chosen.includes(o.id))
    .map((o) => ({ value: String(o.id), label: o.title }));
  const pick = (value: string) => known.find((o) => String(o.id) === value)?.id ?? null;
  const name = (id: PageId) => known.find((o) => o.id === id)?.title ?? `${field.label} ${id}`;
  const choice = field.many
    ? { value: null, placeholder: 'Add one', options: offered }
    : {
        value: String(edit.value ?? ''),
        placeholder: 'None',
        options: [{ value: '', label: 'None' }, ...offered],
      };
  return (
    <div className="field">
      <span className="label" id={labelId}>
        {field.label}
      </span>
      <Picks chosen={chosen} name={name} set={edit.set} />
      <Select
        labelId={labelId}
        aria-label={field.label}
        menuClassName="menu-long"
        {...choice}
        onChange={(v) => edit.set(field.many ? [...chosen, pick(v)] : pick(v))}
      />
      <Hint>{field.hint}</Hint>
    </div>
  );
}

function Check({ field, edit }: Props) {
  return (
    <div className="field">
      <label className="check">
        <Checkbox
          checked={Boolean(edit.value ?? field.def)}
          onChange={(e) => edit.set(e.currentTarget.checked)}
        />
        {field.label}
      </label>
      <Hint>{field.hint}</Hint>
    </div>
  );
}

function Choice({ field, edit }: Props) {
  const labelId = useId();
  const options = field.options ?? [];
  const value = String(edit.value ?? field.def ?? '');
  const short = options.length <= 4 && options.reduce((n, o) => n + o.label.length + 3, 0) <= 32;
  return (
    <div className="field">
      <span className="label" id={labelId}>
        {field.label}
      </span>
      {short ? (
        <Segmented label={field.label} value={value} options={options} onChange={edit.set} />
      ) : (
        <Select
          labelId={labelId}
          menuClassName="menu-long"
          aria-label={field.label}
          value={value}
          options={options}
          onChange={edit.set}
        />
      )}
      <Hint>{field.hint}</Hint>
    </div>
  );
}

const CONTROLS: Partial<Record<NonNullable<ListedField['kind']>, (props: Props) => ReactNode>> = {
  text: Words,
  area: Words,
  rich: RichWords,
  number: NumberField,
  media: Picture,
  select: Choice,
  check: Check,
  items: Rows,
  relation: Relation,
};

type ControlsProps = {
  fields: ListedField[];
  data: Record<string, any>;
  /** What comes before a field's name in its path. */
  path?: string;
  set: (name: string, value: unknown) => void;
};
/** These fields, each with its control; one the composer cannot edit has none. */
export function Controls({ fields, data, path = '', set }: ControlsProps) {
  return fields.map((field) => {
    const Control = field.kind && CONTROLS[field.kind];
    if (!Control) return null;
    const edit = {
      path: path + field.name,
      value: getPath(data, field.name),
      set: (v: unknown) => set(field.name, v),
    };
    return <Control key={field.name} field={field} edit={edit} />;
  });
}
