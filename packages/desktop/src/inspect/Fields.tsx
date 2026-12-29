// The selected element's styles, field by field. A value that is one of the project's tokens
// is picked from them, until the person unlinks it to type one of their own.

import { useState } from 'react';
import type { Row, Token } from '../contract.ts';
import { Swap, Unlink } from '../icons.tsx';
import { type Option, Pick, Swatch } from '../Pick.tsx';
import type { Selected } from '../screen.ts';
import { shortLine } from '../screen.ts';
import { type Draft, styleDraft, tokenDraft } from './drafts.ts';
import { ValueField } from './ValueField.tsx';
import { type Slot, slotsOf, tokenIn, tokensFor } from './values.ts';

type Props = {
  on: Selected;
  tokens: readonly Token[];
  drafts: readonly Draft[];
  onDraft: (draft: Draft) => void;
  onUndraft: (key: string) => void;
};

/** Where a value comes from, for the tip on its name. */
function originOf({ from, rule }: Row): string {
  if (!rule) return from === 'inline' ? "Set in the element's own style" : 'Not set';
  const when = rule.conditions.map((c) => `@${c.kind} ${c.params}`).join(' ');
  return `${shortLine(`${rule.file}:${rule.line}`)} ${rule.selector}${when && `, ${when}`}`;
}

/** The words a field takes, with the one it has when that is another. */
const wordsFor = (words: readonly string[], now: string): Option[] =>
  [...(words.includes(now) ? [] : [now]), ...words].map((value) => ({ value, label: value }));

const toOf = (drafts: readonly Draft[], key: string) => drafts.find((d) => d.key === key)?.change.to ?? null;

/** What the browser says of a background or border that is not there, in one word. */
const plain = (computed: string) => (/^(rgba\(0, 0, 0, 0\)|0px none)/.test(computed) ? 'none' : computed);

/** The choice in a token menu that changes the token itself, not which one the field uses. */
const EVERYWHERE = 'everywhere';
/** Kinds whose values are too long for half the rail. */
const WIDE: readonly Row['field']['kind'][] = ['color', 'border', 'shadow'];

/** A field's name, which says where its value comes from. */
const Name = ({ row, label, unset }: { row: Row; label: string; unset: boolean }) => (
  <span
    className="field__name"
    data-unset={unset || undefined}
    data-tip={originOf(row)}
    data-tip-align="start"
  >
    {label}
  </span>
);

type SlotProps = Props & {
  row: Row;
  slot: Slot;
  label: string;
  /** The first of several, which starts a line so they stand together. */
  first: boolean;
  changed: boolean;
  /** Null puts back what the source has. */
  onSet: (to: string | null) => void;
};

function SlotField({
  row,
  slot,
  label,
  first,
  changed,
  onSet,
  on,
  tokens,
  drafts,
  onDraft,
  onUndraft,
}: SlotProps) {
  const { field } = row;
  const { kind, value } = slot;
  const [everywhere, setEverywhere] = useState(false);
  // The person just unlinked it: the field to type in takes the focus.
  const [unlinked, setUnlinked] = useState(false);
  const token = tokens.find((t) => t.name === tokenIn(value));
  const tokenKey = token && tokenDraft(on, token, '').key;
  const tokenTo = tokenKey ? toOf(drafts, tokenKey) : null;
  const color = kind === 'color';
  const suited = tokensFor(
    { prop: kind === field.kind ? field.prop : slot.prop, kind },
    tokens,
    value || slot.computed,
  );
  const offers: Option[] = (token && !suited.includes(token) ? [token, ...suited] : suited).map((t) => {
    const resolved = t === token && tokenTo !== null ? tokenTo : t.resolved;
    return {
      value: `var(${t.name})`,
      label: t.name.slice(2),
      note: resolved,
      ...(color ? { swatch: resolved } : {}),
    };
  });

  return (
    <>
      <div
        className="field"
        data-prop={field.prop}
        data-wide={WIDE.includes(kind) || undefined}
        data-start={first || undefined}
        data-changed={changed || undefined}
      >
        <Name row={row} label={label} unset={value === ''} />
        {token ? (
          <div className="field__value" data-token>
            <Pick
              compact
              label={`Token for ${label.toLowerCase()}`}
              options={[{ value: EVERYWHERE, label: `Change ${token.name.slice(2)} everywhere` }, ...offers]}
              value={`var(${token.name})`}
              onPick={(next) => (next === EVERYWHERE ? setEverywhere(true) : onSet(next))}
            />
            <button
              type="button"
              className="icon-button"
              aria-label={`Unlink ${label.toLowerCase()} from ${token.name.slice(2)}`}
              data-tip="Unlink token"
              data-tip-align="end"
              onClick={() => {
                setUnlinked(true);
                onSet(tokenTo ?? token.resolved);
              }}
            >
              <Unlink />
            </button>
          </div>
        ) : (
          <div className="field__value">
            {color && <Swatch color={changed ? value : slot.computed} />}
            <ValueField
              focus={unlinked}
              label={label}
              prop={slot.prop}
              value={value}
              computed={plain(slot.computed)}
              changed={changed}
              onChange={onSet}
            />
            {offers.length > 0 && (
              <Pick
                compact
                label={`Tokens for ${label.toLowerCase()}`}
                icon={<Swap />}
                options={offers}
                value={value}
                onPick={(next) => {
                  setUnlinked(false);
                  onSet(next);
                }}
              />
            )}
          </div>
        )}
      </div>
      {token && tokenKey && (everywhere || tokenTo !== null) && (
        <div className="field" data-wide>
          <span className="field__name">{token.name.slice(2)}, everywhere it is used</span>
          <div className="field__value">
            <ValueField
              focus={everywhere}
              label={`${token.name} everywhere`}
              prop={slot.prop}
              value={tokenTo ?? token.value}
              computed={token.resolved}
              changed={tokenTo !== null}
              onChange={(next) =>
                next === null ? onUndraft(tokenKey) : onDraft(tokenDraft(on, token, next))
              }
            />
          </div>
        </div>
      )}
    </>
  );
}

function FieldRow(props: Props & { row: Row; first: boolean }) {
  const { row, first, on, tokens, drafts, onDraft, onUndraft } = props;
  const { field } = row;
  const label = first ? field.label : row.prop;
  const { key } = styleDraft(on, row, '');
  const source = row.value ?? '';
  const value = toOf(drafts, key) ?? source;
  const set = (next: string | null) => (next === null ? onUndraft(key) : onDraft(styleDraft(on, row, next)));
  if (field.words)
    return (
      <div className="field" data-prop={field.prop}>
        <Name row={row} label={label} unset={value === ''} />
        <Pick
          compact
          label={label}
          options={wordsFor(field.words, value || row.computed)}
          value={value || row.computed}
          onPick={set}
        />
      </div>
    );
  const had = slotsOf(row, source, tokens);
  const slots = slotsOf(row, value, tokens);
  return slots.map((slot, n) => (
    <SlotField
      key={slot.suffix}
      {...props}
      slot={slot}
      label={`${label}${slot.suffix}`}
      first={slots.length > 1 && n === 0}
      changed={value !== source && slot.value !== had[n]?.value}
      onSet={(to) => {
        const next = to ?? had[n]?.value;
        set(slots.length === 1 || !next ? to : slot.whole(next));
      }}
    />
  ));
}

export function Fields(props: Props) {
  const { rows } = props.on.picked;
  const groups = [...new Set(rows.map((r) => r.field.group))];
  return groups.map((group) => (
    <section key={group} className="rail__section">
      <h3>{group}</h3>
      <div className="fields">
        {rows
          .filter((r) => r.field.group === group)
          .map((row, n, all) => (
            <FieldRow
              key={`${row.field.prop}|${row.prop}`}
              {...props}
              row={row}
              first={all[n - 1]?.field.prop !== row.field.prop}
            />
          ))}
      </div>
    </section>
  ));
}
