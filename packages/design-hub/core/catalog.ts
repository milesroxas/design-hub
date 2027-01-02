// What a prototype's README says about it: the frontmatter the index lists
// and the States table the checks read. One reader for the browser index
// (shell/registry.ts) and the Node scripts (scripts/lib/catalog.ts), so
// they never disagree about what a prototype is.
import { frontmatter } from './frontmatter.ts';
import { TRACKS, type Track } from './project.ts';
import { parseStates, type State } from './states.ts';

/** A tool makes assets for several features, so it answers no one feature's question and lists apart. */
export type Kind = 'sprint' | 'alternate' | 'exploration' | 'tool';
const KINDS: readonly string[] = ['sprint', 'alternate', 'exploration', 'tool'];

export type Meta = {
  slug: string;
  title: string;
  summary: string;
  context: string;
  /** The track it belongs to; empty in a project made before tracks. */
  track: Track | '';
  status: string;
  kind: Kind;
  feature: string;
  created: string;
  /** The day the client saw it, for `status: presented` (a take shown and not picked); empty otherwise. */
  presented: string;
  /** The one question it answers: the first paragraph under `## Question`; empty without one. */
  question: string;
  /** null when the README has no States section. */
  states: State[] | null;
};

/** The first paragraph under `## Question`, on one line. */
const questionOf = (readme: string) =>
  (readme.match(/^## Question[ \t]*\n+([^\n#|][^\n]*(?:\n[^\n#|][^\n]*)*)/m)?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim();

export function readMeta(slug: string, readme: string): Meta {
  const { data } = frontmatter(readme);
  return {
    slug,
    title: data.title || slug,
    summary: data.summary || '',
    context: data.context || 'space',
    track: TRACKS.includes(data.track as Track) ? (data.track as Track) : '',
    status: data.status || 'exploring',
    kind: KINDS.includes(data.kind ?? '') ? (data.kind as Kind) : 'exploration',
    feature: data.feature || '',
    created: data.created || '',
    presented: data.presented || '',
    question: questionOf(readme),
    states: parseStates(readme),
  };
}

export const isLive = (m: Pick<Meta, 'status'>) => m.status !== 'archived';

/** Still the feature's own work: neither archived nor a take the client saw and did not pick. */
export const isOpen = (m: Pick<Meta, 'status'>) => isLive(m) && m.status !== 'presented';

// Open work (a question being explored, a tool being built) sits above answered work; within a status, newest first.
const rank = (status: string) => (status === 'exploring' || status === 'in-progress' ? 0 : 1);
export const byIndexOrder = (a: Meta, b: Meta) =>
  rank(a.status) - rank(b.status) || b.created.localeCompare(a.created) || a.title.localeCompare(b.title);

/** Where a prototype stands, in words: the Space, the shell its track draws, a board of artboards, or a deck of slides. */
export function placeLabel(m: Pick<Meta, 'context' | 'track'>): string {
  if (m.context === 'board') return 'Artboards';
  if (m.context === 'deck') return 'Deck';
  if (m.context === 'composer') return 'Composer';
  if (m.context !== 'app') return 'Space';
  return m.track === 'website' ? 'Site shell' : 'App shell';
}

/** What a title may be: plain words on one line, 80 characters at most. A problem in words, or null. */
export function titleProblem(title: string): string | null {
  if (!title) return 'title: plain words, such as "Checkout flow"';
  if ([...title].length > 80) return 'title: 80 characters at most';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
  if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(title))
    return 'title: one line, no control characters';
  return null;
}

/**
 * A README with one field of its frontmatter set, in the place of the line
 * it had (the reader trims keys and takes the last one, so every line of it
 * goes), or taken out when `value` is null. Null for a README with no frontmatter.
 */
function withField(readme: string, key: string, value: string | null): string | null {
  const block = readme.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!block) return null;
  const isIt = (l: string) => l.slice(0, Math.max(0, l.indexOf(':'))).trim() === key;
  const all = block[1].split('\n');
  const at = all.findIndex(isIt);
  const lines = all.filter((l) => !isIt(l));
  if (value !== null) lines.splice(at < 0 ? lines.length : at, 0, `${key}: ${value}`);
  return `---\n${lines.join('\n')}\n---\n${readme.slice(block[0].length)}`;
}

/**
 * A README with its title changed: the frontmatter's `title` line, and the
 * first `# ` heading when it still says the old title. Null for a README
 * with no frontmatter. A title that starts or ends with a quote is wrapped
 * in quotes, so the reader's stripping leaves it whole.
 */
export function retitled(readme: string, title: string): string | null {
  const next = withField(readme, 'title', /^["']|["']$/.test(title) ? `"${title}"` : title);
  const old = frontmatter(readme).data.title;
  if (next === null || !old) return next;
  const head = next.match(/^---\n[\s\S]*?\n---\n?/)?.[0] ?? '';
  const body = next
    .slice(head.length)
    .replace(/^# (.*)$/m, (all, h: string) => (h.trim() === old ? `# ${title}` : all));
  return head + body;
}

/** What a prototype's status may be, in the order work goes. */
export const STATUSES = [
  'exploring',
  'in-progress',
  'review',
  'decided',
  'ready',
  'presented',
  'archived',
] as const;
export type Status = (typeof STATUSES)[number];

/**
 * A README with its status changed. The day the client saw it stands beside
 * `presented` alone: `today` when it becomes that, and gone with it. Null
 * for a README with no frontmatter.
 */
export function restated(readme: string, status: Status, today: string): string | null {
  const next = withField(readme, 'status', status);
  if (next === null) return null;
  const seen = status === 'presented' ? frontmatter(readme).data.presented || today : null;
  return withField(next, 'presented', seen);
}
