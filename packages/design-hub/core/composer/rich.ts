// Rich text as Payload's Lexical JSON, and as Markdown: what the hand-off
// prints, and what older compositions hold. Editing it is doc.ts.

export type LexNode = { type: string; children?: LexNode[]; [key: string]: unknown };
export type Lex = { root: LexNode & { children: LexNode[] } };
/** A string is Markdown, which the composer kept before its fields had an editor. */
export type Rich = string | Lex | null | undefined;

export const BOLD = 1;
export const ITALIC = 2;
export const CODE = 16;

export const element = (type: string, children: LexNode[], more = {}): LexNode => ({
  type,
  version: 1,
  format: '',
  indent: 0,
  direction: 'ltr',
  children,
  ...more,
});
export const textNode = (text: string, format: number): LexNode => ({
  type: 'text',
  version: 1,
  detail: 0,
  format,
  mode: 'normal',
  style: '',
  text,
});
export const linkNode = (children: LexNode[], url: string, id: string, newTab = false) =>
  element('link', children, { version: 3, id, fields: { linkType: 'custom', newTab, url } });
export const listNode = (items: LexNode[][], ordered: boolean, start = 1) =>
  element(
    'list',
    items.map((children, i) => element('listitem', children, { value: start + i })),
    { listType: ordered ? 'number' : 'bullet', tag: ordered ? 'ol' : 'ul', start },
  );

const MARK = /\*\*(.+?)\*\*|\*(\S(?:.*?\S)?)\*|`(.+?)`|\[(.+?)\]\((\S+?)\)/;

function inline(source: string, id: () => string, format = 0): LexNode[] {
  const out: LexNode[] = [];
  let rest = source;
  for (let hit = MARK.exec(rest); hit; hit = MARK.exec(rest)) {
    if (hit.index) out.push(textNode(rest.slice(0, hit.index), format));
    const [all, bold, italic, code, label, url] = hit;
    if (bold) out.push(...inline(bold, id, format | BOLD));
    else if (italic) out.push(...inline(italic, id, format | ITALIC));
    else if (code) out.push(textNode(code, format | CODE));
    else out.push(linkNode(inline(label, id, format), url, id()));
    rest = rest.slice(hit.index + all.length);
  }
  if (rest) out.push(textNode(rest, format));
  return out;
}

const withBreaks = (lines: string[], id: () => string) =>
  lines.flatMap((line, i) => [...(i ? [{ type: 'linebreak', version: 1 }] : []), ...inline(line, id)]);

const LIST = /^(?:[-*]|\d+\.)\s+/;

function chunkNodes(chunk: string, id: () => string): LexNode[] {
  const lines = chunk.split('\n');
  const heading = /^(#{1,6})\s+(.*)$/.exec(lines[0]);
  if (heading) {
    const head = element('heading', inline(heading[2], id), { tag: `h${heading[1].length}` });
    return lines.length > 1 ? [head, element('paragraph', withBreaks(lines.slice(1), id))] : [head];
  }
  if (lines.every((line) => LIST.test(line))) {
    const items = lines.map((line) => inline(line.replace(LIST, ''), id));
    return [listNode(items, /^\d/.test(lines[0]))];
  }
  return [element('paragraph', withBreaks(lines, id), { textFormat: 0 })];
}

/** `id` names each link; the CMS wants one of its own on every link. */
export function toLexical(value: Rich, id: () => string): Lex | null {
  if (!value) return null;
  if (typeof value !== 'string') return value;
  const children = value
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .flatMap((chunk) => chunkNodes(chunk, id));
  return children.length ? { root: element('root', children) as Lex['root'] } : null;
}

function textMarkdown(n: LexNode): string {
  const text = String(n.text ?? '');
  const format = Number(n.format) || 0;
  const [, lead, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, ''];
  if (!body) return text;
  const marked = format & CODE ? `\`${body}\`` : body;
  const slanted = format & ITALIC ? `*${marked}*` : marked;
  return `${lead}${format & BOLD ? `**${slanted}**` : slanted}${tail}`;
}

const inlineMarkdown = (nodes: LexNode[] = []): string =>
  nodes
    .map((n) => {
      if (n.type === 'linebreak') return '\n';
      if (n.type === 'link' || n.type === 'autolink')
        return `[${inlineMarkdown(n.children)}](${(n.fields as { url?: string })?.url ?? '#'})`;
      return textMarkdown(n);
    })
    .join('');

function nodeMarkdown(n: LexNode): string {
  if (n.type === 'heading')
    return `${'#'.repeat(Number(String(n.tag).slice(1)))} ${inlineMarkdown(n.children)}`;
  if (n.type === 'list')
    return (n.children ?? [])
      .map(
        (li, i) =>
          `${n.tag === 'ol' ? `${(Number(n.start) || 1) + i}.` : '-'} ${inlineMarkdown(li.children)}`,
      )
      .join('\n');
  return inlineMarkdown(n.children);
}

export function toMarkdown(value: Rich): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value.root.children.map(nodeMarkdown).filter(Boolean).join('\n\n');
}

const reads = (n: LexNode): string => {
  if (n.type === 'linebreak') return ' ';
  const inside = (n.children ?? []).map(reads);
  return n.children ? inside.join(n.type === 'root' || n.type === 'list' ? ' ' : '') : String(n.text ?? '');
};
/** The copy as a reader has it: no Markdown marks, one space between words. */
export function plainText(value: Rich): string {
  const rich = toLexical(value, () => '');
  return rich ? reads(rich.root).replace(/\s+/g, ' ').trim() : '';
}

const holdsNothing = (n: LexNode): boolean => {
  if (n.children) return n.children.every(holdsNothing);
  return n.type === 'linebreak' || (n.type === 'text' && !String(n.text ?? '').trim());
};

export function isBlank(value: unknown): boolean {
  if (value == null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object' && 'root' in value) return holdsNothing((value as Lex).root);
  return typeof value === 'string' && !value.trim();
}
