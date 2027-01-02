// Rich text as the composer's editor holds it (Tiptap's JSON), to and from
// Payload's Lexical JSON. The editor holds what the composer's fields write and
// nothing else, so copy with more in it is not editable here.
import { BOLD, CODE, element, ITALIC, type Lex, type LexNode, linkNode, listNode, textNode } from './rich.ts';

type Mark = { type: string; attrs?: Record<string, unknown> };
export type DocNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: Mark[];
  text?: string;
};

const FORMATS: [string, number][] = [
  ['bold', BOLD],
  ['italic', ITALIC],
  ['code', CODE],
];

const linkMark = ({ id, fields }: LexNode): Mark => {
  const { url, newTab } = (fields ?? {}) as { url?: string; newTab?: boolean };
  return { type: 'link', attrs: { href: url ?? '', target: newTab ? '_blank' : null, id: id ?? null } };
};

function inlineDoc(nodes: LexNode[] = [], within: Mark[] = []): DocNode[] {
  return nodes.flatMap((n): DocNode[] => {
    if (n.type === 'linebreak') return [{ type: 'hardBreak', marks: within }];
    if (n.type === 'link') return inlineDoc(n.children, [linkMark(n)]);
    if (n.type !== 'text' || !n.text) return [];
    const marks = FORMATS.filter(([, bit]) => Number(n.format) & bit).map(([type]) => ({ type }));
    return [{ type: 'text', text: String(n.text), marks: [...within, ...marks] }];
  });
}

function blockDoc(n: LexNode): DocNode {
  if (n.type === 'heading')
    return {
      type: 'heading',
      attrs: { level: Number(String(n.tag).slice(1)) },
      content: inlineDoc(n.children),
    };
  if (n.type !== 'list') return { type: 'paragraph', content: inlineDoc(n.children) };
  const content = (n.children ?? []).map((li) => ({
    type: 'listItem',
    content: [{ type: 'paragraph', content: inlineDoc(li.children) }],
  }));
  return n.tag === 'ol'
    ? { type: 'orderedList', attrs: { start: Number(n.start) || 1 }, content }
    : { type: 'bulletList', content };
}

export const toDoc = (value: Lex | null): DocNode => ({
  type: 'doc',
  content: value?.root.children.length ? value.root.children.map(blockDoc) : [{ type: 'paragraph' }],
});

const plainNode = (n: DocNode): LexNode => {
  if (n.type === 'hardBreak') return { type: 'linebreak', version: 1 };
  const has = (type: string) => n.marks?.some((m) => m.type === type);
  return textNode(
    n.text ?? '',
    FORMATS.reduce((format, [type, bit]) => (has(type) ? format | bit : format), 0),
  );
};

/** Words next to each other under one link are one link. */
function inlineLex(nodes: DocNode[] = [], id: () => string): LexNode[] {
  const out: LexNode[] = [];
  let open = '';
  for (const n of nodes) {
    const link = n.marks?.find((m) => m.type === 'link')?.attrs;
    const key = link ? JSON.stringify(link) : '';
    if (!link) out.push(plainNode(n));
    else if (key === open) out.at(-1)?.children?.push(plainNode(n));
    else
      out.push(
        linkNode([plainNode(n)], String(link.href ?? ''), String(link.id ?? id()), link.target === '_blank'),
      );
    open = key;
  }
  return out;
}

function blockLex(n: DocNode, id: () => string): LexNode {
  if (n.type === 'heading')
    return element('heading', inlineLex(n.content, id), { tag: `h${n.attrs?.level}` });
  if (n.type === 'paragraph') return element('paragraph', inlineLex(n.content, id), { textFormat: 0 });
  // Two lines joined in one item are one line with a break in it: the CMS has no paragraphs there.
  const items = (n.content ?? []).map((li) =>
    inlineLex(
      (li.content ?? []).flatMap((p, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(p.content ?? [])]),
      id,
    ),
  );
  return listNode(items, n.type === 'orderedList', Number(n.attrs?.start) || 1);
}

/** The copy for the CMS, or null for none. An empty line is the editor's, never copy. */
export function fromDoc(doc: DocNode, id: () => string): Lex | null {
  const children = (doc.content ?? [])
    .filter((n) => n.type !== 'paragraph' || n.content?.length)
    .map((n) => blockLex(n, id));
  return children.length ? { root: element('root', children) as Lex['root'] } : null;
}

const linkEssence = ({ fields }: LexNode) => {
  const link = fields as Record<string, unknown> | undefined;
  return link && [link.linkType ?? 'custom', Boolean(link.newTab), link.url, link.doc];
};
const listEssence = (n: LexNode) => n.type === 'list' && [n.listType, Number(n.start) || 1];
const nodeEssence = (n: LexNode): unknown[] => [
  n.type,
  n.format || '',
  Number(n.indent) || 0,
  n.tag ?? '',
  linkEssence(n),
  listEssence(n),
  // A node with no children holds something else: a picture, a block, a rule.
  n.children || n.type === 'linebreak' ? '' : JSON.stringify(n),
  essence(n.children),
];

/** What a reader could tell apart: ids and versions are not it, nor where a run of one format is split. */
function essence(nodes: LexNode[] = []): unknown[] {
  const out: unknown[][] = [];
  for (const n of nodes) {
    if (n.type !== 'text') {
      out.push(nodeEssence(n));
      continue;
    }
    if (!n.text) continue;
    const [format, style, text] = [Number(n.format) || 0, n.style || '', String(n.text)];
    const last = out.at(-1);
    if (last?.[0] === 'text' && last[1] === format && last[2] === style) last[3] = `${last[3]}${text}`;
    else out.push(['text', format, style, text]);
  }
  return out;
}

/** Whether the editor holds this copy whole, so editing it here loses nothing. */
export function isEditable(value: Lex | null): boolean {
  if (!value) return true;
  const filled = value.root.children.filter((n) => n.type !== 'paragraph' || n.children?.length);
  const back = fromDoc(toDoc(value), () => '');
  return JSON.stringify(essence(filled)) === JSON.stringify(essence(back?.root.children));
}
