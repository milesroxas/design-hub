/// <reference types="node" />
// A project's source as the desktop app reads and writes it, on text alone:
// the stamp that ties an element to the line that wrote it, a stylesheet's
// rules with their lines, the fixture that holds some words, and the two
// exact writes a hand edit makes. A write changes one value and leaves every
// other byte as it was, or refuses.
import postcss, { type AtRule, type ChildNode, type Container, type Declaration, type Rule } from 'postcss';
import { parseSync, Visitor } from 'vite';
import type { SourceRule } from '../core/cascade.ts';
import { type Condition, type Edit, STAMP } from '../core/desktop.ts';

type CssEdit = Extract<Edit, { kind: 'css' }>;
type FixtureEdit = Extract<Edit, { kind: 'fixture' }>;

/** Where each line of a text starts. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

/** The line and column, from 1, of a place in a text. */
function placeOf(starts: number[], at: number): string {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= at) low = mid;
    else high = mid - 1;
  }
  return `${low + 1}:${at - starts[low] + 1}`;
}

/**
 * A component's code with each host element (`<div>`, never `<Card>`) saying
 * where it was written. Null when it has none, or does not parse: Vite then
 * says what is wrong with it. No line moves, so an error still names its own.
 */
export function stamped(code: string, file: string): string | null {
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) return null;
  const starts = lineStarts(code);
  const marks: { at: number; from: number }[] = [];
  new Visitor({
    JSXOpeningElement(node) {
      // A lower-case name is the browser's; any other is a component, whose props are its own.
      if (node.name.type === 'JSXIdentifier' && /^[a-z]/.test(node.name.name))
        marks.push({ at: node.name.end, from: node.start });
    },
  }).visit(program);
  if (marks.length === 0) return null;
  let out = code;
  for (const { at, from } of marks.sort((a, b) => b.at - a.at))
    out = `${out.slice(0, at)} ${STAMP}=${JSON.stringify(`${file}:${placeOf(starts, from)}`)}${out.slice(at)}`;
  return out;
}

const CONDITIONS = ['media', 'supports', 'layer', 'container'];
const isCondition = (name: string): name is Condition['kind'] => CONDITIONS.includes(name);
const isRule = (node: Container | ChildNode): node is Rule => node.type === 'rule';
const isAtRule = (node: Container | ChildNode): node is AtRule => node.type === 'atrule';

/** A rule or an at-rule as its source names it. */
const written = (node: Rule | AtRule) => (isRule(node) ? node.selector : `@${node.name} ${node.params}`);

/** A nested rule's selector with its parent's in it. */
const nested = (selector: string, parent: string) =>
  selector.includes('&') ? selector.replaceAll('&', `:is(${parent})`) : `:is(${parent}) ${selector}`;

/** A relative stylesheet an `@import` names, with what it is imported under; null for any other. */
function importOf(node: AtRule): { path: string; conditions: Condition[] } | null {
  if (node.name !== 'import') return null;
  const match = node.params.match(/^(?:url\()?\s*(["']?)(\.[^"')]+)\1\s*\)?\s*(.*)$/);
  if (!match) return null;
  const layer = match[3].match(/^layer(?:\(([^)]*)\))?/);
  const media = match[3].slice(layer?.[0].length ?? 0).trim();
  const conditions: Condition[] = [];
  if (layer) conditions.push({ kind: 'layer', params: layer[1] ?? '' });
  if (media) conditions.push({ kind: 'media', params: media });
  return { path: match[2], conditions };
}

type Reading = {
  file: string;
  own: boolean;
  /** Another sheet's text and name, by its path from this one. */
  read: (path: string, from: string) => { css: string; file: string } | null;
};

/**
 * A stylesheet's rules, in the order the browser meets them: relative imports
 * in place, nesting resolved, and each with what it sits in. Keyframes, fonts
 * and other at-rules match no element, so they are left out.
 */
export function rulesOf(css: string, reading: Reading, depth = 0): SourceRule[] {
  const out: SourceRule[] = [];
  const { file, own } = reading;

  const add = (node: Rule | AtRule, match: string, conditions: Condition[]) => {
    const decls = (node.nodes ?? []).filter((n): n is Declaration => n.type === 'decl');
    if (decls.length === 0) return;
    out.push({
      file,
      line: node.source?.start?.line ?? 0,
      column: node.source?.start?.column ?? 0,
      selector: written(node),
      match,
      conditions,
      own,
      decls: decls.map((d) => ({ prop: d.prop, value: d.value.trim(), important: Boolean(d.important) })),
    });
  };

  const imported = (node: AtRule, conditions: Condition[]) => {
    const found = importOf(node);
    const sheet = found && depth < 5 ? reading.read(found.path, file) : null;
    if (!found || !sheet) return;
    for (const rule of rulesOf(sheet.css, { ...reading, file: sheet.file }, depth + 1))
      out.push({ ...rule, conditions: [...conditions, ...found.conditions, ...rule.conditions] });
  };

  const rule = (node: Rule, parent: string | null, conditions: Condition[]) => {
    const match = parent === null ? node.selector : nested(node.selector, parent);
    add(node, match, conditions);
    walk(node, match, conditions);
  };
  const under = (node: AtRule, parent: string | null, conditions: Condition[]) => {
    if (node.name === 'import') imported(node, conditions);
    if (!isCondition(node.name) || !node.nodes) return;
    const more = [...conditions, { kind: node.name, params: node.params }];
    // Declarations straight inside a nested @media are its parent rule's.
    if (parent !== null) add(node, parent, more);
    walk(node, parent, more);
  };
  const walk = (node: Container, parent: string | null, conditions: Condition[]) => {
    for (const child of (node.nodes ?? []) as ChildNode[]) {
      if (isRule(child)) rule(child, parent, conditions);
      else if (isAtRule(child)) under(child, parent, conditions);
    }
  };
  walk(postcss.parse(css), null, []);
  return out;
}

/** Why an edit was not written: the file is not as the person saw it, or the value is not one. */
export class EditRefused extends Error {}

const PROP = /^(--[\w-]+|-?[a-z][a-z-]*)$/;

/** Whether `value` is one CSS value, which ends nothing and starts nothing around it. */
function isValue(prop: string, value: string): boolean {
  if (!PROP.test(prop) || value.trim() !== value || !value || /[\r\n]/.test(value)) return false;
  try {
    const { nodes } = postcss.parse(`a{${prop}:${value}}`);
    const rule = nodes[0];
    if (nodes.length !== 1 || rule.type !== 'rule' || rule.nodes.length !== 1) return false;
    const [decl] = rule.nodes;
    return decl.type === 'decl' && decl.prop === prop && decl.value === value && !decl.important;
  } catch {
    return false;
  }
}

/** A declaration's value replaced, with any comment beside it kept. */
function setValue(decl: Declaration, to: string): void {
  const raw = decl.raws.value?.raw;
  const old = decl.value.trim();
  decl.value = to;
  if (raw?.includes(old)) decl.raws.value = { value: to, raw: raw.replace(old, () => to) };
}

/** The stylesheet with one declaration of one rule set, or added to it. */
export function withDeclaration(css: string, edit: CssEdit): string {
  if (!isValue(edit.prop, edit.to)) throw new EditRefused(`${edit.to} is not a value ${edit.prop} can take.`);
  const root = postcss.parse(css);
  let rule: Rule | AtRule | null = null;
  root.walk((node) => {
    const start = node.source?.start;
    if (start?.line !== edit.line || start.column !== edit.column) return;
    if ((isRule(node) || isAtRule(node)) && written(node) === edit.selector) rule = node;
  });
  if (!rule) throw new EditRefused(`${edit.file}:${edit.line} no longer holds ${edit.selector}.`);
  const target = rule as Rule | AtRule;
  // The last of a property is the one that shows.
  const decl = (target.nodes ?? []).findLast(
    (n): n is Declaration => n.type === 'decl' && n.prop === edit.prop,
  );
  const now = decl ? decl.value.trim() : null;
  if (now !== edit.from)
    throw new EditRefused(
      `${edit.prop} in ${edit.file}:${edit.line} is ${now ?? 'not set'} now, not ${edit.from ?? 'unset'}.`,
    );
  if (decl) setValue(decl, edit.to);
  else target.append({ prop: edit.prop, value: edit.to });
  return root.toString();
}

type Path = (string | number)[];
type Text = { path: Path; value: string; start: number; end: number };

/** What the JSON reader stands in: a list and its place in it, or an object and the key it is at. */
type Open = { list: boolean; key: string | number };
type Reader = { open: Open[] /** The next text is a key. */; naming: boolean; out: Text[] };

/** What each mark of JSON does to the reader. */
const MARKS: Record<string, (r: Reader) => void> = {
  '{': (r) => {
    r.open.push({ list: false, key: '' });
    r.naming = true;
  },
  '[': (r) => {
    r.open.push({ list: true, key: 0 });
    r.naming = false;
  },
  '}': (r) => {
    r.open.pop();
    r.naming = false;
  },
  ']': (r) => {
    r.open.pop();
    r.naming = false;
  },
  ',': (r) => {
    const inside = r.open.at(-1);
    if (inside?.list) inside.key = Number(inside.key) + 1;
    r.naming = inside?.list === false;
  },
  ':': (r) => {
    r.naming = false;
  },
};

function readText(r: Reader, written: string, start: number): void {
  const value = JSON.parse(written) as string;
  const inside = r.open.at(-1);
  if (r.naming && inside) inside.key = value;
  else r.out.push({ path: r.open.map((o) => o.key), value, start, end: start + written.length });
}

/** Every text in a JSON file, with its path and where it is written. The file is known to parse. */
function textsOf(json: string): Text[] {
  const reader: Reader = { open: [], naming: false, out: [] };
  for (const { 0: token, index } of json.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{}:,]/g)) {
    if (token.startsWith('"')) readText(reader, token, index);
    else MARKS[token](reader);
  }
  return reader.out;
}

const same = (a: Path, b: Path) => a.length === b.length && a.every((part, i) => part === b[i]);

/** The path of the one text in a fixtures file that reads `words`; null for none, or for several. */
export function pathOfWords(json: string, words: string): Path | null {
  JSON.parse(json);
  const found = textsOf(json).filter((t) => t.value === words);
  return found.length === 1 ? found[0].path : null;
}

/** The fixtures file with one text replaced. */
export function withText(json: string, edit: FixtureEdit): string {
  JSON.parse(json);
  const found = textsOf(json).findLast((t) => same(t.path, edit.path));
  if (found?.value !== edit.from)
    throw new EditRefused(`${edit.path.join('.')} in ${edit.file} no longer reads “${edit.from}”.`);
  return json.slice(0, found.start) + JSON.stringify(edit.to) + json.slice(found.end);
}
