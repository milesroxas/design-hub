// What a person tries in the desktop app's inspector, shown on the page and
// written nowhere: a rule's value after every sheet, an element's own style
// where no rule can take it, and words typed over.
import type { Condition, Preview } from '../../core/desktop';
import { elementOf, textNodeOf, typedOver } from './elements';
import { writtenIn } from './hold';

type Rule = Extract<Preview, { kind: 'rule' }>;

const sheet = document.createElement('style');
/** How to put back what a preview changed on an element. */
let undo: (() => void)[] = [];

const wrapped = (css: string, { kind, params }: Condition) => `@${kind} ${params} {\n${css}\n}`;
const ruleText = ({ match, conditions, prop, value, important }: Rule) =>
  conditions.reduceRight(wrapped, `${match} { ${prop}: ${value}${important ? ' !important' : ''}; }`);

function onElement(ref: number, prop: string, value: string): void {
  const el = elementOf(ref) as HTMLElement | null;
  if (!el) return;
  const [was, priority] = [writtenIn(el.style, prop), el.style.getPropertyPriority(prop)];
  el.style.setProperty(prop, value, 'important');
  undo.push(() => el.style.setProperty(prop, was, priority));
}

function onWords(ref: number, value: string): void {
  const el = elementOf(ref);
  const node = el && textNodeOf(el);
  if (!node) return;
  const was = node.data;
  node.data = value;
  typedOver.set(node, was);
  undo.push(() => {
    typedOver.delete(node);
    // Only while it still says what was typed: the page may have written it anew.
    if (node.data === value) node.data = was;
  });
}

/** Puts back what previews changed on elements. The sheet's stay: no render writes over them. */
export function putBack(): void {
  for (const back of undo.reverse()) back();
  undo = [];
}

/** Shows these and nothing else. An empty list puts the page back. */
export function preview(list: readonly Preview[]): void {
  putBack();
  sheet.textContent = list
    .filter((p) => p.kind === 'rule')
    .map(ruleText)
    .join('\n');
  // After every sheet of the page, so an equal selector wins.
  document.head.append(sheet);
  for (const p of list) {
    if (p.kind === 'element') onElement(p.ref, p.prop, p.value);
    if (p.kind === 'words') onWords(p.ref, p.value);
  }
}
