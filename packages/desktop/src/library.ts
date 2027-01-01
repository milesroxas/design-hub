// What the list, the pictures and the search are drawn from: every project this Mac knows, whose
// it is, its prototypes and its chats. Words and order only; useLibrary.ts reads it all.

import type { Framed, Item, Known, Listed, Shelf } from './api.ts';
import { byOrder, dateOf, milestonesOf, statusLabel } from './contract.ts';

/** How a chat stands. `done` is one Claude finished while the person was elsewhere. */
export type State = 'waiting' | 'working' | 'done' | 'quiet';
export type Chat = Omit<Listed, 'stands' | 'about'> & { about: string | null; state: State };

/** The client a list can be narrowed to. */
export type Client = { id: string; name: string };
/** The projects that are no client's, beside those that are. */
export const OTHERS: Client = { id: ' ', name: 'Other projects' };
export const ALL = '';

export const clientId = (known: Known | undefined) => known?.client ?? OTHERS.id;

/** The clients, the one with the newest chat first. Projects that are no client's come last. */
export function clientsOf(known: readonly Known[], chats: readonly Chat[]): Client[] {
  const names = [...new Set(known.flatMap((k) => k.client ?? []))];
  const last = (name: string) => newest(ofClient(chats, known, name));
  const clients = names.sort((a, b) => last(b) - last(a)).map((name) => ({ id: name, name }));
  if (clients.length === 0) return [];
  return known.some((k) => k.client === null) ? [...clients, OTHERS] : clients;
}

export const newest = (chats: readonly Chat[]) => chats.reduce((most, c) => Math.max(most, c.at), 0);

export function ofClient(chats: readonly Chat[], known: readonly Known[], client: string): Chat[] {
  if (client === ALL) return [...chats];
  const mine = new Set(known.filter((k) => clientId(k) === client).map((k) => k.folder));
  return chats.filter((c) => mine.has(c.folder));
}

/** A client's projects, or every one, the last worked in first. One with no chat is here all the same:
 * nothing else in the list leads to it. */
export function projectsOf(known: readonly Known[], chats: readonly Chat[], client: string): Known[] {
  const last = (k: Known) => newest(chats.filter((c) => c.folder === k.folder)) || k.opened;
  return known.filter((k) => client === ALL || clientId(k) === client).sort((a, b) => last(b) - last(a));
}

/** A folder's own name, for a project that is not in the list yet. */
const nameOf = (folder: string) => folder.split('/').filter(Boolean).at(-1) ?? folder;

/** Whether a folder is the one whose chats are of no project (`studio.rs`). It has no hub and is not in the list. */
export const isStudio = (folder: string | null) => folder?.endsWith('/.design-hub/desktop/Studio') ?? false;

/** What the core calls a chat with nothing said in it (`Chat::title`). */
export const UNNAMED = 'New chat';

/** Where a chat is, in words. */
export function placeOf(known: readonly Known[], folder: string): string {
  const project = known.find((k) => k.folder === folder);
  if (!project) return nameOf(folder);
  return project.client ? `${project.client} · ${project.label}` : project.label;
}

export const shelfOf = (shelves: readonly Shelf[], folder: string): Shelf =>
  shelves.find((s) => s.folder === folder) ?? { folder, prototypes: [], guides: [] };
export const prototypesOf = (shelves: readonly Shelf[], folder: string): Framed[] =>
  shelfOf(shelves, folder).prototypes;
export const prototypeOf = (shelves: readonly Shelf[], folder: string, slug: string | null) =>
  slug === null ? undefined : prototypesOf(shelves, folder).find((p) => p.slug === slug);

/** A milestone on the project's page, or the prototypes that are in none. */
export type Section = {
  id: string;
  name: string;
  /** How it stands, in words. */
  status: string;
  /** The question it answers, or else what it is. */
  about: string;
  guide: string | null;
  /** Its main prototype, named only beside others. */
  main: string | null;
  now: Framed[];
  /** What the client saw and did not pick, and what is archived. */
  earlier: Framed[];
};

/** A project's milestones, the newest first, then what is in none, and tools last. */
export function sectionsOf({ prototypes, guides }: Shelf): Section[] {
  const { milestones, loose } = milestonesOf(prototypes);
  const sections = milestones.sort(byOrder('updated')).map((m): Section => {
    const open = m.main ? [m.main, ...m.explorations] : m.explorations;
    const past = [...m.presented, ...m.archived];
    return {
      id: m.id,
      name: m.title,
      status: statusLabel(m.status, true),
      about: m.question || m.summary,
      guide: guides.includes(m.id) ? m.id : null,
      main: (m.main && open.length > 1 && m.main.slug) || null,
      now: open.length > 0 ? open : past,
      earlier: open.length > 0 ? past : [],
    };
  });
  const tools = prototypes.filter((p) => p.kind === 'tool' && p.status !== 'archived');
  const rest = (name: string, now: Framed[]): Section[] =>
    now.length > 0
      ? [{ id: ` ${name}`, name, status: '', about: '', guide: null, main: null, now, earlier: [] }]
      : [];
  return [...sections, ...rest('Other', loose), ...rest('Tools', tools)];
}

const RANK: Record<State, number> = { waiting: 0, done: 1, working: 2, quiet: 3 };
/** What needs the person first, and then what is newest. */
export const byNeed = (a: Chat, b: Chat) => RANK[a.state] - RANK[b.state] || b.at - a.at;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function ago(then: number, now = Date.now()): string {
  const past = now - then;
  if (past < MIN) return 'now';
  if (past < HOUR) return `${Math.floor(past / MIN)}m`;
  if (past < DAY) return `${Math.floor(past / HOUR)}h`;
  if (past < 7 * DAY) return `${Math.floor(past / DAY)}d`;
  return dayOf(then, now);
}

function dayOf(then: number, now: number): string {
  const year = new Date(then).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year });
}

/** The day its README gives a prototype, or nothing. Noon, so no time zone moves it. */
export function dateWords(proto: Pick<Framed, 'status' | 'created' | 'presented'>, now = Date.now()) {
  const then = Date.parse(`${dateOf(proto)}T12:00:00`);
  return Number.isNaN(then) ? '' : dayOf(then, now);
}

/** The list's headings, in their order, each with its chats, newest first. */
export function grouped(chats: readonly Chat[], now = Date.now()): { name: string; chats: Chat[] }[] {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const of = (c: Chat) => {
    if (c.state === 'waiting') return 'Needs you';
    if (c.at >= today) return 'Today';
    return c.at >= today - 6 * DAY ? 'This week' : 'Earlier';
  };
  const sorted = [...chats].sort((a, b) => b.at - a.at);
  return ['Needs you', 'Today', 'This week', 'Earlier']
    .map((name) => ({ name, chats: sorted.filter((c) => of(c) === name) }))
    .filter((g) => g.chats.length > 0);
}

/** One thing the search finds. */
export type Found = {
  id: string;
  group: string;
  label: string;
  note: string;
  /** More words it is found by. */
  words?: string;
  when?: string;
  state?: State;
  does: () => void;
};

/** Those that have every word typed. */
export function matching(query: string, all: readonly Found[]): Found[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((one) => {
    const text = `${one.label} ${one.note} ${one.words ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export type ToolItem = Extract<Item, { kind: 'tool' }>;
/** The step that waits for the person's yes or no. */
export const askOf = (items: readonly Item[]) =>
  items.find((i): i is ToolItem => i.kind === 'tool' && i.ask === 'waiting') ?? null;

export type Question = {
  question: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
};
/** The questions Claude asks with its own tool for it (`QUESTION` in `agent/rules.rs`). None: another step. */
export function questionsOf(item: ToolItem): Question[] {
  if (item.name !== 'AskUserQuestion') return [];
  return (item.input as { questions?: Question[] } | null)?.questions ?? [];
}

/** What the person picked for one question, and what they typed. */
export type Reply = { picked: string[]; other: string };
/** Every answer by its question, as Claude Code takes them, or null while one is missing. */
export function answersOf(questions: readonly Question[], replies: readonly Reply[]) {
  const all = questions.map(({ question }, n) => {
    const { picked, other } = replies[n];
    return [question, [...picked, other.trim()].filter(Boolean).join(', ')];
  });
  return all.every(([, said]) => said) ? (Object.fromEntries(all) as Record<string, string>) : null;
}

/** What a step that waits asks, and each answer in its own words. The first that matches says it. */
const ASKS: [RegExp, { asks: string; yes: string; no: string }][] = [
  [/\bshare\b/, { asks: 'Share with the client?', yes: 'Share it', no: 'Don’t share' }],
  [
    /(?:design-hub(?:@\S+)?|pnpm(?: run)?|npm run) studio\b|\bdeploy\b|--prod\b|\bpublish\b/,
    { asks: 'Put it online?', yes: 'Go ahead', no: 'Don’t' },
  ],
  [/design-hub(?:@\S+)? client add\b/, { asks: 'Add it to the studio?', yes: 'Add it', no: 'Don’t add it' }],
  [
    /design-hub(?:@\S+)? project new\b/,
    { asks: 'Create the project?', yes: 'Create it', no: 'Don’t create it' },
  ],
  [
    /design-hub(?:@\S+)? github run\b/,
    { asks: 'Change who has access on GitHub?', yes: 'Change it', no: 'Don’t change it' },
  ],
  [/\bpr merge\b/, { asks: 'Merge the pull request?', yes: 'Merge it', no: 'Don’t merge' }],
  [
    /\brm\b|\bbranch -D\b|\breset --hard\b|\bgit clean\b/,
    { asks: 'Delete this?', yes: 'Delete', no: 'Don’t delete' },
  ],
  [/\bgit\b.*\bpush\b/, { asks: 'Push to GitHub?', yes: 'Push it', no: 'Don’t push' }],
];
export const commandOf = (ask: ToolItem) =>
  String((ask.input as { command?: unknown } | null)?.command ?? '');
export function askWords(ask: ToolItem) {
  const command = commandOf(ask);
  const found = ASKS.filter(([has]) => has.test(command));
  // A line that does two of them is asked as neither.
  return found.length === 1 ? found[0][1] : { asks: 'Go ahead?', yes: 'Go ahead', no: 'Don’t' };
}

/** The kinds of step a person can always allow (`ASKED` in `agent/rules.rs`). */
const KINDS: Record<string, string> = {
  push: 'Push to GitHub',
  merge: 'Merge pull requests',
  online: 'Put work online and change the studio',
  share: 'Share with the client',
  client: 'Add and change the studio’s clients',
  project: 'Create and set up projects',
  access: 'Change who has access on GitHub',
};
/** What a rule the person always allows says (`always` in `agent/rules.rs`). */
export function allowedWords(rule: string) {
  const [, sort, what] = /^(\w+):(.*)$/s.exec(rule) ?? [];
  if (sort === 'command') return `Run ${what}`;
  if (sort === 'edit') return `Edit ${what}`;
  if (sort === 'read') return `Read ${what}`;
  if (sort !== 'tool') return KINDS[rule] ?? rule;
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(what) ?? [];
  return server ? `Use ${tool.replaceAll('_', ' ')} in ${server.replaceAll('_', ' ')}` : `Use ${what}`;
}

/** What a step that made a presentation (`pnpm new <slug> --deck`) was given, its slug among it. None: another step. */
export function newDeckWords(item: Item): string[] {
  if (item.kind !== 'tool' || !item.result?.ok) return [];
  const [, given = ''] = /\bnew\s(.*--deck\b.*)/s.exec(commandOf(item)) ?? [];
  return given.split(/[\s'"]+/).filter(Boolean);
}

/** The app's own tool, whose picture is a card (`SCREENSHOT` in `agent/rules.rs`). */
export const SCREENSHOT = 'mcp__design-hub__screenshot';

export type Turn = {
  n: number;
  /** What the person said, or changed by hand. */
  said: Item[];
  /** Claude's steps, which one line stands for. */
  steps: Item[];
  /** The answer, the pictures and the files. */
  end: Item[];
  ms: number | null;
  cost: number | null;
};

/** A chat's items as turns: what was asked, the work, and the answer. */
export function turnsOf(items: readonly Item[]): Turn[] {
  const by = new Map<number, Item[]>();
  for (const i of items) by.set(i.turn, [...(by.get(i.turn) ?? []), i]);
  return [...by].map(([n, all]) => {
    const last = all.findLast((i) => i.kind === 'text');
    const works = all.some((i) => i.kind === 'tool');
    const isStep = (i: Item) =>
      i.kind === 'thinking' ||
      (i.kind === 'tool' && !(i.name === SCREENSHOT && i.result?.picture)) ||
      (i.kind === 'text' && i !== last && works);
    const result = all.findLast((i) => i.kind === 'result');
    const shown = (i: Item) => {
      if (i.kind === 'user' || i.kind === 'edited') return false;
      // One that went well is said in the line for the steps.
      if (i.kind === 'result') return !i.ok;
      return !(i.kind === 'tool' && i.ask === 'waiting') && !isStep(i);
    };
    return {
      n,
      said: all.filter((i) => i.kind === 'user' || i.kind === 'edited'),
      steps: all.filter((i) => isStep(i) && !(i.kind === 'tool' && i.ask === 'waiting')),
      end: all.filter(shown),
      ms: result?.duration_ms ?? null,
      cost: result?.cost_usd_micros ?? null,
    };
  });
}

const WRITES = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
/** What a turn's steps came to, in a few words. */
export function stepsWords(steps: readonly Item[]): string {
  const tools = steps.filter((i) => i.kind === 'tool');
  const wrote = tools.filter((t) => WRITES.includes(t.name) && t.result?.ok !== false);
  const files = new Set(
    wrote.map((t) => {
      const input = t.input as { file_path?: string; notebook_path?: string } | null;
      return input?.file_path ?? input?.notebook_path;
    }),
  ).size;
  if (files > 0) return `Changed ${files} ${files === 1 ? 'file' : 'files'}`;
  if (tools.length === 0) return 'Thought';
  return tools.length === 1 ? tools[0].summary : `${tools.length} steps`;
}

export const took = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};
