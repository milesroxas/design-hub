// An element as the desktop app reads it: where the project wrote it, the
// rules that match it with their place in the source, the declaration that
// shows for each field, and the way back to it after the page changed.
import {
  byCascade,
  compareSpecificity,
  type Found,
  homeOf,
  rowsOf,
  type SourceRule,
  type Specificity,
  specificity,
  splitSelectors,
} from '../../core/cascade';
import { conceptIn } from '../../core/concepts';
import {
  type Box,
  type Condition,
  type Picked,
  type Place,
  SHEET_PATH,
  STAMP,
  type Token,
  WORDS_PATH,
} from '../../core/desktop';
import { isHarness, selectorFor } from '../review/selector';
import { writtenIn } from './hold';
import { prototypeOf } from './page';

const WORDS_MOST = 80;
/** The most outlines one change draws. */
const TOUCHED_MOST = 40;

// --- The page's elements, by a number the app can hold ---

const elements = new Map<number, { el: Element; selector: string | null; src: string | null }>();
const refs = new WeakMap<Element, number>();
let last = 0;

const srcOf = (el: Element) => el.getAttribute(STAMP);

function refOf(el: Element): number {
  const known = refs.get(el);
  if (known) return known;
  last += 1;
  refs.set(el, last);
  elements.set(last, { el, selector: selectorFor(el), src: srcOf(el) });
  return last;
}

/** The element of a number. One the page drew again is found by its path, if the same line wrote it. */
export function elementOf(ref: number): Element | null {
  const known = elements.get(ref);
  if (!known) return null;
  if (known.el.isConnected) return known.el;
  const again = known.selector ? document.querySelector(known.selector) : null;
  if (!again || srcOf(again)?.split(':')[0] !== known.src?.split(':')[0]) return null;
  known.el = again;
  refs.set(again, ref);
  return again;
}

export function boxOf(el: Element): Box {
  const { x, y, width, height } = el.getBoundingClientRect();
  return { x, y, width, height };
}

/** The prototype's element at a point: never the hub's own parts, nor the page around it. */
export function elementAt(x: number, y: number): Element | null {
  const hit = document.elementsFromPoint(x, y).find((el) => !isHarness(el));
  // A drawing is picked whole.
  const el = hit?.closest('svg') ?? hit;
  const page = !el || el === document.documentElement || el === document.body || el.id === 'root';
  return page ? null : el;
}

export function elementBy({ src, selector }: { src?: string; selector?: string }): Element | null {
  const found = selector ? document.querySelector(selector) : null;
  if (found && (!src || srcOf(found) === src)) return found;
  if (!src) return null;
  // `file:line`, or `file:line:column` as the stamp has it.
  const at = CSS.escape(src);
  return document.querySelector(`[${STAMP}="${at}"], [${STAMP}^="${at}\\:"]`);
}

export const labelOf = (el: Element) => {
  const [first] = el.classList;
  return el.localName + (first ? `.${first}` : '');
};

const wordsIn = (el: Element) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, WORDS_MOST);

function chainOf(el: Element): string[] {
  const chain: string[] = [];
  for (let up = el.parentElement; up; up = up.parentElement) {
    const src = srcOf(up);
    if (src) chain.push(src);
  }
  return chain;
}

// --- The page's rules, as their source writes them ---

const DEV_STYLE = 'style[data-vite-dev-id]';
const sheets = new Map<string, Promise<SourceRule[]>>();

/** Fails when the dev server is gone: "no rule sets this" would be a wrong answer, not an empty one. */
const readSheet = (id: string): Promise<SourceRule[]> =>
  fetch(`${SHEET_PATH}?file=${encodeURIComponent(id)}`)
    .then((r) => (r.ok ? (r.json() as Promise<{ rules: SourceRule[] }>) : { rules: [] }))
    .then((body) => body.rules)
    .catch((error) => {
      sheets.delete(id);
      throw error;
    });

/** Every rule on the page the project or the hub wrote, in the order the page has them. */
async function pageRules(): Promise<SourceRule[]> {
  const ids = [...document.querySelectorAll<HTMLElement>(DEV_STYLE)].map((s) => s.dataset.viteDevId ?? '');
  const read = ids.map((id) => {
    const known = sheets.get(id) ?? readSheet(id);
    sheets.set(id, known);
    return known;
  });
  return (await Promise.all(read)).flat();
}

/** Forgets what was read, after a stylesheet changed. */
export const forgetRules = () => sheets.clear();

/** Whether a condition holds here. A container's cannot be asked from a script, so its rules are left out. */
const holds = ({ kind, params }: Condition): boolean => {
  if (kind === 'media') return matchMedia(params).matches;
  if (kind === 'supports') return CSS.supports(params);
  return kind === 'layer';
};

/** The specificity a rule has on an element: its strongest selector that matches, or null for none. */
function matchOn(el: Element, rule: SourceRule): Specificity | null {
  let best: Specificity | null = null;
  for (const selector of splitSelectors(rule.match)) {
    try {
      if (!el.matches(selector)) continue;
    } catch {
      // A selector this engine does not know: the browser drops the rule too.
      return null;
    }
    const one = specificity(selector);
    if (!best || compareSpecificity(best, one) < 0) best = one;
  }
  return best;
}

type Match = { rule: SourceRule; specificity: Specificity; order: number; layer: number | null };

function matchesOf(el: Element, rules: readonly SourceRule[]): Match[] {
  const layers: string[] = [];
  const out: Match[] = [];
  rules.forEach((rule, order) => {
    const layer = rule.conditions
      .filter((c) => c.kind === 'layer')
      .map((c) => c.params)
      .join('.');
    if (layer && !layers.includes(layer)) layers.push(layer);
    if (!rule.conditions.every(holds)) return;
    const found = matchOn(el, rule);
    if (found) out.push({ rule, specificity: found, order, layer: layer ? layers.indexOf(layer) : null });
  });
  return out;
}

const declared = (matches: readonly Match[]): Found[] =>
  matches.flatMap(({ rule, ...at }) => rule.decls.map((decl) => ({ ...decl, ...at, rule })));

/** What an element's own `style` sets, longhand by longhand, as the browser keeps it. */
function inline(el: Element): Found[] {
  const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
  return [...(style ?? [])]
    .filter((prop) => !prop.startsWith('--'))
    .map((prop) => ({
      prop,
      value: style ? writtenIn(style, prop) : '',
      important: style?.getPropertyPriority(prop) === 'important',
      rule: null,
      specificity: [0, 0, 0] as const,
      order: 0,
      layer: null,
    }))
    .filter((d) => d.value !== 'initial');
}

const placeOf = ({ file, line, column, selector }: SourceRule): Place => ({ file, line, column, selector });

/** The one piece of text an element holds, which a person can type over. */
export function textNodeOf(el: Element): Text | null {
  const [only, ...more] = el.childNodes;
  return more.length === 0 && only instanceof Text && only.data.trim() ? only : null;
}

/** Words a preview typed over, by their node: what the source still says there. */
export const typedOver = new Map<Text, string>();

async function textOf(el: Element): Promise<Picked['text']> {
  const node = textNodeOf(el);
  if (!node) return null;
  const value = typedOver.get(node) ?? node.data;
  const prototype = prototypeOf();
  if (!prototype) return { value, fixture: null };
  const query = new URLSearchParams({ prototype, text: value, concept: conceptIn(location.search) ?? '' });
  const answer = await fetch(`${WORDS_PATH}?${query}`);
  const { fixture } = (await answer.json()) as Pick<NonNullable<Picked['text']>, 'fixture'>;
  return { value, fixture };
}

/** The whole record of an element. */
export async function read(el: Element): Promise<Picked> {
  const [rules, text] = await Promise.all([pageRules(), textOf(el)]);
  const matches = matchesOf(el, rules);
  const style = getComputedStyle(el);
  const home = homeOf(matches);
  return {
    ref: refOf(el),
    tag: el.localName,
    label: labelOf(el),
    words: wordsIn(el),
    src: srcOf(el),
    chain: chainOf(el),
    selector: selectorFor(el) ?? '',
    box: boxOf(el),
    rules: matches
      .filter((m) => m.rule.own)
      .sort((a, b) => compareSpecificity(a.specificity, b.specificity) || a.order - b.order)
      .map((m) => placeOf(m.rule)),
    rows: rowsOf([...declared(matches), ...inline(el)], (prop) => style.getPropertyValue(prop)),
    home: home && placeOf(home),
    text,
  };
}

/** The project's custom properties as they stand on the page now, the theme included. */
export async function readTokens(): Promise<Token[]> {
  const page = document.documentElement;
  const style = getComputedStyle(page);
  const found = declared(matchesOf(page, await pageRules())).filter(
    (d) => d.prop.startsWith('--') && d.rule?.own,
  );
  const strongest = new Map(found.sort(byCascade).map((d) => [d.prop, d]));
  return [...strongest].flatMap(([name, { rule, value }]) =>
    rule ? [{ ...placeOf(rule), name, value, resolved: style.getPropertyValue(name).trim() }] : [],
  );
}

// --- Source files that just changed ---

/** What the project's stamped lines in these files drew. */
const byStamp = (names: (file: string) => boolean) =>
  [...document.querySelectorAll(`[${STAMP}]`)]
    .map((el) => ({ el, file: srcOf(el)?.split(':')[0] ?? '' }))
    .filter(({ file }) => names(file));

/** What a rule styles on this page; nothing for a selector this engine does not know. */
function styledBy(rule: SourceRule): Element[] {
  try {
    return [...document.querySelectorAll(rule.match)].filter((el) => !isHarness(el));
  } catch {
    return [];
  }
}

/** The files among `paths` (as Vite names them) that drew something here, and the outermost elements each drew. */
export async function drawnFrom(paths: readonly string[]): Promise<{ files: string[]; boxes: Box[] }> {
  const names = (file: string) => paths.some((path) => path.split('?')[0].endsWith(`/${file}`));
  const rules = (await pageRules()).filter((rule) => rule.own && names(rule.file));
  const drawn = [
    ...byStamp(names),
    ...rules.flatMap((rule) => styledBy(rule).map((el) => ({ el, file: rule.file }))),
  ];
  const found = new Set(drawn.map((d) => d.el));
  found.delete(document.documentElement);
  const inFound = (el: Element | null): boolean => !!el && (found.has(el) || inFound(el.parentElement));
  const outer = [...found].filter((el) => !inFound(el.parentElement)).slice(0, TOUCHED_MOST);
  const boxes = outer.map(boxOf).filter((b) => b.width > 0 && b.height > 0);
  return { files: [...new Set([...drawn.map((d) => d.file), ...rules.map((r) => r.file)])], boxes };
}
