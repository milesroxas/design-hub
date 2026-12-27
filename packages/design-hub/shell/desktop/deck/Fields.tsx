// The right panel's fields. Each shows what the deck says and changes it as
// the person types; a field left empty where it must hold something goes back.
import { Select } from '@kit/ui';
import { type ReactNode, useEffect, useId, useState } from 'react';
import type { Token } from '../../../core/desktop';

/** A text style's name as the editor shows it. */
export const styleLabel = (name: string) => name[0].toUpperCase() + name.slice(1);

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ed-group">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="ed-field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

type NumberProps = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  step?: number;
};

export function NumberField({ label, value, onChange, min, step = 1 }: NumberProps) {
  // What is typed on the way to a number (`-`, nothing) is no value yet.
  const [typed, setTyped] = useState(String(value));
  useEffect(() => setTyped((had) => (Number(had) === value ? had : String(value))), [value]);
  const read = (text: string) => {
    setTyped(text);
    const next = Number(text);
    if (text.trim() && Number.isFinite(next) && next >= (min ?? Number.NEGATIVE_INFINITY)) onChange(next);
  };
  return (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          className="input"
          type="number"
          value={typed}
          min={min}
          step={step}
          onChange={(e) => read(e.target.value)}
          onBlur={() => setTyped(String(value))}
        />
      )}
    </Field>
  );
}

type TextProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Lines to show: more than one makes it a text area. */
  rows?: number;
  /** Words it cannot be without. */
  required?: boolean;
  placeholder?: string;
};

export function TextField({ label, value, onChange, rows = 1, required, placeholder }: TextProps) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const read = (text: string) => {
    setTyped(text);
    if (!required || text.trim()) onChange(text);
  };
  return (
    <Field label={label}>
      {(id) => {
        const shared = {
          id,
          value: typed,
          placeholder,
          onChange: (e: { target: { value: string } }) => read(e.target.value),
          onBlur: () => setTyped(value),
        };
        return rows > 1 ? (
          <textarea className="textarea" rows={rows} {...shared} />
        ) : (
          <input className="input" {...shared} />
        );
      }}
    </Field>
  );
}

type Option = { value: string; label: string };

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (Option & { value: T })[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="ed-field">
      <span id={id}>{label}</span>
      <Select
        labelId={id}
        value={value}
        options={[...options]}
        onChange={(v) => onChange(v as T)}
        menuClassName="sys"
      />
    </div>
  );
}

/** A color token of the project, or none: the style's own color, or nothing behind. */
export function ColorField({
  label,
  value,
  tokens,
  none,
  onChange,
}: {
  label: string;
  value: string | undefined;
  tokens: readonly Token[];
  /** What no color of its own is called. Left out where a color is needed. */
  none?: string;
  onChange: (value: string | undefined) => void;
}) {
  const names = tokens.map((t) => t.name);
  const shown = value && !names.includes(value) ? [value, ...names] : names;
  // As the project resolves it: the panel wears the hub's own look, under the same names.
  const resolved = tokens.find((t) => t.name === value)?.resolved;
  return (
    <div className="ed-color">
      <span className="ed-swatch" style={{ background: resolved }} />
      <Choice
        label={label}
        value={value ?? ''}
        options={[
          ...(none === undefined ? [] : [{ value: '', label: none }]),
          ...shown.map((name) => ({ value: name, label: name.replace(/^--/, '') })),
        ]}
        onChange={(v) => onChange(v || undefined)}
      />
    </div>
  );
}
