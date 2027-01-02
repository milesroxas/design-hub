// Rich text: Markdown to Payload's Lexical JSON and back, for what the
// composer's fields write. Copy from the CMS stays its own rich text until
// someone edits it, and only copy Markdown can hold whole may be edited.

export type LexNode = { type: string; children?: LexNode[]; [key: string]: unknown };
export type Lex = { root: LexNode & { children: LexNode[] } };
/** A string is Markdown someone typed here. */
export type Rich = string | Lex | null | undefined;

const BOLD = 1;
const ITALIC = 2;
const CODE = 16;

const element = (type: string, children: LexNode[], more = {}): LexNode => ({
  type,
  version: 1,
  format: '',
  indent: 0,
  direction: 'ltr',
  children,
  ...more,
});
const textNode = (text: string, format: number): LexNode => ({
  type: 'text',
  version: 1,
  detail: 0,
  format,
  mode: 'normal',
  style: '',
  text,
});
const linkNode = (label: string, url: string, format: number, id: () => string) =>
  element('link', inline(label, id, format), {
    version: 3,
    id: id(),
    fields: { linkType: 'custom', newTab: false, url },
  });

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
    else out.push(linkNode(label, url, format, id));
    rest = rest.slice(hit.index + all.length);
  }
  if (rest) out.push(textNode(rest, format));
  return out;
}

const withBreaks = (lines: string[], id: () => string) =>
  lines.flatMap((line, i) => [...(i ? [{ type: 'linebreak', version: 1 }] : []), ...inline(line, id)]);

const LIST = /^(?:[-*]|\d+\.)\s+/;

function listNode(lines: string[], id: () => string) {
  const ordered = /^\d/.test(lines[0]);
  const items = lines.map((line, i) =>
    element('listitem', inline(line.replace(LIST, ''), id), { value: i + 1 }),
  );
  return element('list', items, {
    listType: ordered ? 'number' : 'bullet',
    tag: ordered ? 'ol' : 'ul',
    start: 1,
  });
}

function chunkNodes(chunk: string, id: () => string): LexNode[] {
  const lines = chunk.split('\n');
  const heading = /^(#{1,6})\s+(.*)$/.exec(lines[0]);
  if (heading) {
    const head = element('heading', inline(heading[2], id), { tag: `h${heading[1].length}` });
    return lines.length > 1 ? [head, element('paragraph', withBreaks(lines.slice(1), id))] : [head];
  }
  if (lines.every((line) => LIST.test(line))) return [listNode(lines, id)];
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
      .map((li, i) => `${n.tag === 'ol' ? `${i + 1}.` : '-'} ${inlineMarkdown(li.children)}`)
      .join('\n');
  return inlineMarkdown(n.children);
}

export function toMarkdown(value: Rich): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value.root.children.map(nodeMarkdown).filter(Boolean).join('\n\n');
}

/** The copy as a reader has it: no Markdown marks, one space between words. */
export const plainText = (value: Rich): string =>
  toMarkdown(value)
    .replace(/\[(.+?)\]\(\S+?\)/g, '$1')
    .replace(/^(?:#{1,6}|[-*]|\d+\.)\s+/gm, '')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const linkEssence = ({ fields }: LexNode) => {
  const link = fields as Record<string, unknown> | undefined;
  return link && [link.linkType ?? 'custom', Boolean(link.newTab), link.url, link.doc];
};
const nodeEssence = (n: LexNode): unknown[] => [
  n.type,
  n.format || '',
  Number(n.indent) || 0,
  n.tag ?? '',
  linkEssence(n),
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
    const [format, style, text] = [Number(n.format) || 0, n.style || '', String(n.text ?? '')];
    const last = out.at(-1);
    if (last?.[0] === 'text' && last[1] === format && last[2] === style) last[3] = `${last[3]}${text}`;
    else out.push(['text', format, style, text]);
  }
  return out;
}

/** Whether Markdown holds this copy whole, so editing it here loses nothing. */
export function isEditable(value: Rich): boolean {
  if (!value || typeof value === 'string') return true;
  const filled = value.root.children.filter((n) => n.type !== 'paragraph' || n.children?.length);
  const back = toLexical(toMarkdown(value), () => '');
  return JSON.stringify(essence(filled)) === JSON.stringify(essence(back?.root.children));
}

export function isBlank(value: unknown): boolean {
  if (value == null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object' && 'root' in value)
    return isEditable(value as Lex) && !toMarkdown(value as Lex);
  return typeof value === 'string' && !value.trim();
}
