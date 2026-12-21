// The selected element's styles, field by field: each value as its source writes it, the
// project's tokens of its kind, and the token itself for one that is a token.

import { useState } from 'react';
import type { Row, Token } from '../contract.ts';
import { Swap } from '../icons.tsx';
import { type Option, Pick, Swatch } from '../Pick.tsx';
import type { Selected } from '../screen.ts';
import { shortLine } from '../screen.ts';
import { type Draft, styleDraft, tokenDraft } from './drafts.ts';
import { ValueField } from './ValueField.tsx';
import { tokenIn, tokensFor } from './values.ts';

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

function FieldRow({
  row,
  first,
  on,
  tokens,
  drafts,
  onDraft,
  onUndraft,
}: Props & { row: Row; first: boolean }) {
  const { field, prop } = row;
  const [everywhere, setEverywhere] = useState(false);
  const label = first ? field.label : prop;
  const { key } = styleDraft(on, row, '');
  const to = toOf(drafts, key);
  const value = to ?? row.value ?? '';
  const set = (next: string | null) => (next === null ? onUndraft(key) : onDraft(styleDraft(on, row, next)));
  const token = tokens.find((t) => t.name === tokenIn(value));
  const tokenKey = token && tokenDraft(on, token, '').key;
  const tokenTo = tokenKey ? toOf(drafts, tokenKey) : null;
  const color = field.kind === 'color';
  const offers: Option[] = [
    ...(token ? [{ value: EVERYWHERE, label: `Change ${token.name.slice(2)} everywhere` }] : []),
    ...tokensFor(field, tokens).map((t) => ({
      value: `var(${t.name})`,
      label: t.name.slice(2),
      note: t.resolved,
      ...(color ? { swatch: t.resolved } : {}),
    })),
  ];

  return (
    <>
      <div className="field" data-prop={field.prop} data-wide={WIDE.includes(field.kind) || undefined}>
        <span
          className="field__name"
          data-unset={value === '' || undefined}
          data-tip={originOf(row)}
          data-tip-align="start"
        >
          {label}
        </span>
        {field.words ? (
          <Pick
            compact
            label={label}
            options={wordsFor(field.words, value || row.computed)}
            value={value || row.computed}
            onPick={set}
          />
        ) : (
          <div className="field__value">
            {color && <Swatch color={tokenTo ?? token?.resolved ?? (to || row.computed)} />}
            <ValueField
              label={label}
              prop={prop}
              value={value}
              computed={plain(row.computed)}
              changed={to !== null}
              onChange={set}
            />
            {offers.length > 0 && (
              <Pick
                compact
                label={`Tokens for ${label.toLowerCase()}`}
                icon={<Swap />}
                options={offers}
                value={value}
                onPick={(next) => (next === EVERYWHERE ? setEverywhere(true) : set(next))}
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
              prop={field.prop}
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
