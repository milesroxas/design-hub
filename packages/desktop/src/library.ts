// What the list, the pictures and the search are drawn from: every project this Mac knows, whose
// it is, its prototypes and its chats. Words and order only; useLibrary.ts reads it all.

import type { Framed, Item, Known, Listed, Shelf, Studio } from './api.ts';
import { byOrder, dateOf, milestonesOf, statusLabel, waits } from './contract.ts';

/** How a chat stands. `done` is one Claude finished while the person was elsewhere. */
export type State = 'waiting' | 'working' | 'done' | 'quiet';
export type Chat = Omit<Listed, 'stands' | 'about'> & { about: string | null; state: State };

/** Whose projects are: a client of one studio, or a name their folders share. */
export type Client = { id: string; name: string };
/** The projects that are no client's, beside those that are. */
export const OTHERS: Client = { id: ' ', name: 'No client' };
/** The projects that are in no studio of this Mac's, which the list shows as it does a studio's. */
export const LEFT = { id: ' left', name: 'Other projects' };
export const ALL = '';

/** Two studios can each have a client of the same name, as Internal: they are not one. */
export const clientId = (known: Known | undefined) =>
  known?.link ? `${known.link.id}/${known.link.client}` : (known?.client ?? OTHERS.id);

/** The clients, the one with the newest chat first. Projects that are no client's come last. */
export function clientsOf(known: readonly Known[], chats: readonly Chat[]): Client[] {
  const names = new Map(known.flatMap((k) => (k.client ? [[clientId(k), k.client] as const] : [])));
  const last = ({ id }: Client) => newest(ofClient(chats, known, id));
  const clients = [...names].map(([id, name]) => ({ id, name })).sort((a, b) => last(b) - last(a));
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

/** The studio of this Mac's that a project is linked to. */
export const linkedTo = (known: Known | undefined, studios: readonly Studio[]) =>
  studios.find((s) => s.id === known?.link?.id);

/** The studio of this Mac's that a project is in: by its link, or else where the person put it. */
export const studioOf = (known: Known | undefined, studios: readonly Studio[]) =>
  linkedTo(known, studios) ?? studios.find((s) => s.id === known?.studio);

/** The list's projects under whose they are: a studio's clients, then those the person put in it. With no
 * studio, what is in none of this Mac's, and the folders say whose they are. */
export function listOf(
  known: readonly Known[],
  chats: readonly Chat[],
  studios: readonly Studio[],
  studio: Studio | undefined,
): (Client & { projects: Known[] })[] {
  const by = (some: readonly Known[]) =>
    clientsOf(some, chats).map((c) => ({ ...c, projects: projectsOf(some, chats, c.id) }));
  const rest = (name: string, some: readonly Known[]) =>
    some.length > 0 ? [{ id: OTHERS.id, name, projects: projectsOf(some, chats, ALL) }] : [];
  const mine = known.filter((k) => studioOf(k, studios) === studio);
  if (!studio) return mine.some((k) => k.client) ? by(mine) : rest('Projects', mine);
  const linked = mine.filter((k) => k.link?.id === studio.id);
  return [
    ...by(linked),
    ...rest(
      OTHERS.name,
      mine.filter((k) => !linked.includes(k)),
    ),
  ];
}

/** A project's own page, as a place to go. */
export const pageOf = (known: readonly Known[], k: Known) => ({
  client: known.some((one) => one.client) ? clientId(k) : ALL,
  project: k.folder,
});

/** A folder's own name, for a project that is not in the list yet. */
const nameOf = (folder: string) => folder.split('/').filter(Boolean).at(-1) ?? folder;

/** Whether a folder is the one whose chats are of no project (`studio.rs`). It has no hub and is not in the list. */
export const isStudio = (folder: string | null) => folder?.endsWith('/.design-hub/desktop/Studio') ?? false;

/** What the core calls a chat with nothing said in it (`Chat::title`). */
export const UNNAMED = 'New chat';

/** What the place of a chat of no project is called. */
export const LOOSE = 'No project';

/** Where a chat is, in words. */
export function placeOf(known: readonly Known[], folder: string): string {
  if (isStudio(folder)) return LOOSE;
  const project = known.find((k) => k.folder === folder);
  if (!project) return nameOf(folder);
  return project.client ? `${project.client} · ${project.label}` : project.label;
}

/** Where what is always allowed holds. */
export const allowedWhere = (folder: string | null) =>
  isStudio(folder) ? 'in every chat without a project' : 'in this project';

export const shelfOf = (shelves: readonly Shelf[], folder: string): Shelf =>
  shelves.find((s) => s.folder === folder) ?? { folder, prototypes: [], guides: [] };
export const prototypesOf = (shelves: readonly Shelf[], folder: string): Framed[] =>
  shelfOf(shelves, folder).prototypes;
export const prototypeOf = (shelves: readonly Shelf[], folder: string, slug: string | null) =>
  slug === null ? undefined : prototypesOf(shelves, folder).find((p) => p.slug === slug);

/** What a status comes down to, as its chip's color says: being worked on, waiting on someone, settled, or past. */
export type Tone = 'going' | 'waits' | 'settled' | 'past';
function toneOf(status: string): Tone {
  if (waits(status)) return 'waits';
  if (status === 'decided') return 'settled';
  return status === 'exploring' || status === 'in-progress' ? 'going' : 'past';
}

/** A milestone on the project's page, or the prototypes that are in none. */
export type Section = {
  id: string;
  name: string;
  /** How it stands, in words. */
  status: string;
  tone: Tone;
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
      tone: toneOf(m.status),
      guide: guides.includes(m.id) ? m.id : null,
      main: (m.main && open.length > 1 && m.main.slug) || null,
      now: open.length > 0 ? open : past,
      earlier: open.length > 0 ? past : [],
    };
  });
  const tools = prototypes.filter((p) => p.kind === 'tool' && p.status !== 'archived');
  const rest = (name: string, now: Framed[]): Section[] =>
    now.length > 0
      ? [{ id: ` ${name}`, name, status: '', tone: 'past', guide: null, main: null, now, earlier: [] }]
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

/** A line under a project in the list: a prototype, or a chat that is about none. */
export type Work = {
  id: string;
  title: string;
  state: State;
  /** When something was last said of it, or 0. */
  at: number;
  /** The person is in it. */
  on: boolean;
  to: { slug: string } | { chat: Chat };
};
/** Where the person is, while a chat is open. */
export type Here = { folder: string; chat: string | null; about: string | null };

/** As many lines as a part of the list has before it says there are more. */
export const MOST = 5;
/** The first lines, and each further one that stands for something or is where the person is. One more
 * shows by itself: a row that says so is as tall. */
export const firstOf = (all: readonly Work[]) =>
  all.filter((w, n) => n < MOST || all.length === MOST + 1 || w.on || w.state !== 'quiet');

const lineOf = (c: Chat, here: Here | null): Work => ({
  id: c.id,
  title: c.title,
  state: c.state,
  at: c.at,
  on: c.id === here?.chat,
  to: { chat: c },
});

/** The chats that belong to no project, the newest first. */
export const looseChats = (chats: readonly Chat[], here: Here | null): Work[] =>
  chats
    .filter((c) => isStudio(c.folder))
    .sort((a, b) => b.at - a.at)
    .map((c) => lineOf(c, here));

/** What a project's page shows at once, and its chats that are about none of it, the last worked on
 * first. What the client already saw, what is archived and tools are on the page alone, unless
 * something goes on in them. */
export function workOf(shelf: Shelf, chats: readonly Chat[], here: Here | null): Work[] {
  const mine = chats.filter((c) => c.folder === shelf.folder);
  const slugs = new Set(shelf.prototypes.map((p) => p.slug));
  const all = shelf.prototypes.map((p) => {
    const its = mine.filter((c) => c.about === p.slug);
    const line: Work = {
      id: p.slug,
      title: p.title || p.slug,
      state: [...its].sort(byNeed)[0]?.state ?? 'quiet',
      at: newest(its),
      on: here?.folder === shelf.folder && here.about === p.slug,
      to: { slug: p.slug },
    };
    const current = p.kind !== 'tool' && p.status !== 'presented' && p.status !== 'archived';
    const made = Date.parse(`${p.created}T12:00:00`) || 0;
    return { line, shows: current || line.on || line.state !== 'quiet', last: Math.max(line.at, made) };
  });
  const loose = mine
    .filter((c) => c.about === null || !slugs.has(c.about))
    .map((c) => ({ line: lineOf(c, here), shows: true, last: c.at }));
  return [...all, ...loose]
    .filter((one) => one.shows)
    .sort((a, b) => b.last - a.last)
    .map((one) => one.line);
}

/** The other chats about the same prototype, or about none, the newest first. */
export const besideOf = (chats: readonly Chat[], { folder, chat, about }: Here): Chat[] =>
  chats.filter((c) => c.folder === folder && c.about === about && c.id !== chat).sort((a, b) => b.at - a.at);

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
    { asks: 'Put this online?', yes: 'Put it online', no: 'Don’t put it online' },
  ],
  [
    /design-hub(?:@\S+)? client add\b/,
    { asks: 'Add this client to the studio?', yes: 'Add it', no: 'Don’t add it' },
  ],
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
/** A command without the text of its heredocs, which only a program reads (`shell.rs`). */
const bare = (command: string) => command.replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)[\s\S]*?^\t*\3$/gm, '$1');
/** The parts of a command that delete, which can be at the end of a long one. */
export const deletesOf = (ask: ToolItem) =>
  [...bare(commandOf(ask)).matchAll(/(?:^|[;&|(])\s*((?:\S*\/)?rm\s[^;&|)\n]*)/gm)].map(([, part]) =>
    part.trim(),
  );
export function askWords(ask: ToolItem) {
  const command = bare(commandOf(ask));
  const found = ASKS.filter(([has]) => has.test(command));
  // A line that does two of them is asked as neither.
  return found.length === 1 ? found[0][1] : { asks: 'Let Claude do this?', yes: 'Allow', no: 'Don’t allow' };
}

/** The kinds of step a person can always allow (`ASKED` in `agent/rules.rs`). */
const KINDS: Record<string, string> = {
  delete: 'Delete files in the project, and temporary files',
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

/** `claude-opus-5-6` as a person says it: Opus 5.6. */
export function modelName(id: string): string {
  const parts = id.replace(/^claude-|\[.*\]$|-\d{8}$/g, '').split('-');
  const words = parts.filter((p) => !/^\d/.test(p)).map((p) => `${p.charAt(0).toUpperCase()}${p.slice(1)}`);
  return [...words, parts.filter((p) => /^\d/.test(p)).join('.')].filter(Boolean).join(' ');
}

/** The name a file came with, from where the app keeps it: `<turn>-<time>-<n>-<name>` (`chat.rs`). */
export const attachedName = (path: string) => path.replace(/^.*\/(\d+-\d+-\d+-)?/, '');

/** The model and effort a turn runs on, in a few words. `default` names no model. */
export const howWords = (model?: string | null, effort?: string | null) =>
  [model && model !== 'default' && modelName(model), effort && `${effort} effort`].filter(Boolean).join(', ');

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
