// PROTOTYPE, thrown away after the pick. The chats every variant shows, and a stand-in for
// Claude that takes steps, asks before a push, and goes on while the person is elsewhere.

import { useSyncExternalStore } from 'react';
import type { Item, View } from '../../src/api.ts';

const at = (port: number) => `http://localhost:${port}`;
const q = new URLSearchParams(location.search);
export const SURFACE = at(Number(q.get('surface') ?? 3196));
export const SAMPLE = at(Number(q.get('hub') ?? 3197));

export type Project = { id: string; name: string; url: string };
export const PROJECTS: Project[] = [
  { id: 'surface', name: 'surface-product-design', url: SURFACE },
  { id: 'acme', name: 'acme-design-hub', url: SAMPLE },
  { id: 'northwind', name: 'northwind-site', url: SAMPLE },
];
export const projectOf = (id: string) => PROJECTS.find((p) => p.id === id) ?? PROJECTS[0];

export type Proto = { slug: string; title: string; project: string };
export const PROTOS: Proto[] = [
  { slug: 'home', title: 'Home', project: 'surface' },
  { slug: 'chat', title: 'Chat with Claude', project: 'surface' },
  { slug: 'feature-progress', title: 'See a feature’s progress', project: 'surface' },
  { slug: 'note-editor', title: 'Write and edit a note', project: 'surface' },
  { slug: 'phone-tabs', title: 'Phone tab bar', project: 'surface' },
  { slug: 'web-windows', title: 'Windows in the web app', project: 'surface' },
  { slug: 'handover', title: 'Hand over editing a note between two people', project: 'surface' },
  { slug: 'sample-list', title: 'Item list', project: 'acme' },
  { slug: 'sample-page', title: 'Journal', project: 'northwind' },
  { slug: 'sample-social', title: 'Autumn posts', project: 'northwind' },
];
export const protoOf = (slug: string | null) => PROTOS.find((p) => p.slug === slug) ?? null;

export type Thread = {
  id: string;
  project: string;
  /** What it works on, or null: the hub. */
  slug: string | null;
  title: string;
  /** When something last happened in it. */
  at: number;
  items: Item[];
  running: boolean;
  /** Claude finished while the person was elsewhere. */
  unread: boolean;
  /** Words written and not sent. */
  draft: string;
  /** Pictures attached and not sent. */
  images: string[];
  /** How the person left the work. */
  look: { mode: 'page' | 'canvas' | 'hub'; variant: number };
};
export type State = 'waiting' | 'working' | 'done' | 'quiet';

export type ToolItem = Extract<Item, { kind: 'tool' }>;
export const askOf = (t: Thread) =>
  t.items.find((i): i is ToolItem => i.kind === 'tool' && i.ask === 'waiting') ?? null;
export const stateOf = (t: Thread): State =>
  askOf(t) ? 'waiting' : t.running ? 'working' : t.unread ? 'done' : 'quiet';

/** Markdown as one plain line. */
const plain = (text: string) =>
  text
    .replace(/[*_`#]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
/** Where a chat stands, in a line. */
export function gistOf(t: Thread): string {
  const ask = askOf(t);
  if (ask) return askWords(ask);
  if (t.running) {
    const step = t.items.findLast((i): i is ToolItem => i.kind === 'tool');
    return step && !step.result ? step.summary : 'Working';
  }
  const said = t.items.findLast((i) => i.kind === 'text' || i.kind === 'stopped' || i.kind === 'reverted');
  if (!said) return 'Nothing said yet';
  if (said.kind === 'text') return plain(said.text);
  return said.kind === 'stopped' ? 'You stopped it' : 'You put the files back';
}
export const askWords = (ask: ToolItem) => {
  const command = String((ask.input as { command?: string }).command ?? '');
  if (command.includes('push')) return 'Push to GitHub?';
  if (command.includes('share')) return 'Share with the client?';
  return 'Go ahead?';
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const ago = (then: number) => {
  const past = Date.now() - then;
  if (past < MIN) return 'now';
  if (past < HOUR) return `${Math.floor(past / MIN)}m`;
  if (past < DAY) return `${Math.floor(past / HOUR)}h`;
  if (past < 7 * DAY) return `${Math.floor(past / DAY)}d`;
  return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
export const dayOf = (then: number) => {
  const past = Date.now() - then;
  return past < 16 * HOUR ? 'Today' : past < 7 * DAY ? 'This week' : 'Earlier';
};

type Step = [name: string, summary: string, input: Record<string, string>, output?: string, failed?: true];
type Turn = { ask: string; picked?: string[]; steps?: Step[]; answer?: string; took?: number; push?: string };

let made = 0;
const id = () => {
  made += 1;
  return `i${made}`;
};
const toolItem = (turn: number, when: number, [name, summary, input, output = '', failed]: Step): Item => ({
  id: id(),
  turn,
  at: when,
  kind: 'tool',
  name,
  summary,
  input,
  result: { ok: !failed, output },
});
const pushStep = (turn: number, command: string): Item => ({
  id: id(),
  turn,
  at: Date.now(),
  kind: 'tool',
  name: 'Bash',
  summary: `Run ${command}`,
  input: { command },
  ask: 'waiting',
});
function itemsOf(turns: Turn[]): Item[] {
  return turns.flatMap((t, n) => {
    const turn = n + 1;
    const items: Item[] = [
      { id: id(), turn, at: 0, kind: 'user', text: t.ask, ...(t.picked ? { selected: t.picked } : {}) },
      ...(t.steps ?? []).map((s) => toolItem(turn, 0, s)),
    ];
    if (t.answer) items.push({ id: id(), turn, at: 0, kind: 'text', text: t.answer });
    if (t.took) items.push({ id: id(), turn, at: 0, kind: 'result', ok: true, duration_ms: t.took * 1000 });
    if (t.push) items.push(pushStep(turn, t.push));
    return items;
  });
}

const edit = (file: string, from: string, to: string): Step => [
  'Edit',
  `Edited ${file}`,
  { file_path: `/p/${file}`, old_string: from, new_string: to },
  'The file was updated.',
];
const read = (file: string): Step => ['Read', `Read ${file}`, { file_path: `/p/${file}` }, ''];
const ran = (command: string, output = '', failed?: true): Step => [
  'Bash',
  `Ran ${command}`,
  { command },
  output,
  failed,
];

const thread = (
  key: string,
  project: string,
  slug: string | null,
  title: string,
  past: number,
  turns: Turn[],
  more: Partial<Thread> = {},
): Thread => ({
  id: key,
  project,
  slug,
  title,
  at: Date.now() - past,
  items: itemsOf(turns),
  running: false,
  unread: false,
  draft: '',
  images: [],
  look: { mode: 'page', variant: 1 },
  ...more,
});

const seeded = (): Thread[] => [
  thread('home', 'surface', 'home', 'Shorten what waits on you', 3 * HOUR, [
    {
      ask: 'The waiting list on Home runs past the fold. I want to see what is next without a scroll.',
      steps: [
        read('prototypes/home/Waiting.tsx'),
        read('prototypes/home/styles.css'),
        edit(
          'prototypes/home/Waiting.tsx',
          'const SHOWN = 12;\nconst rows = items.slice(0, SHOWN);',
          'const SHOWN = 6;\nconst rows = byPlace(items).slice(0, SHOWN);',
        ),
        edit('prototypes/home/styles.css', '.wait {\n  padding: 14px 0;\n}', '.wait {\n  padding: 9px 0;\n}'),
        ran('pnpm check', 'home/Waiting.tsx:31 byPlace is not defined', true),
        edit(
          'prototypes/home/Waiting.tsx',
          "import { rows } from './model';",
          "import { byPlace, rows } from './model';",
        ),
        ran('pnpm check', 'No problems.'),
      ],
      answer:
        'The list now stops at six rows, and things from one place share a row.\n\n- 44 things read as 6 rows, with **Show 12 more places to test** under them.\n- Next starts 212px higher, so it is on screen at 800px tall.\n\nQuestions you have to answer still come first, each on its own row.',
      took: 94,
    },
    {
      ask: 'Better. The orange count is louder than the question itself. Quiet it down.',
      picked: ['span.wait__count'],
      steps: [
        edit(
          'prototypes/home/styles.css',
          '.wait__count {\n  font-weight: 600;\n  color: var(--orange-600);\n}',
          '.wait__count {\n  font-weight: 450;\n  color: var(--orange-700);\n}',
        ),
        ran('pnpm check', 'No problems.'),
      ],
      answer:
        'The count is now regular weight and one step darker, so it still reads on white. The question leads.',
      took: 21,
    },
    {
      ask: 'Good. Push it.',
      steps: [ran('git commit -am "home: six rows of what waits"', '2 files changed')],
      push: 'git push origin main',
    },
  ]),
  thread(
    'chat',
    'surface',
    'chat',
    'Dock a board beside the chat',
    4 * MIN,
    [
      {
        ask: 'When Claude shows a board in a message, let me dock it beside the chat and keep talking.',
        steps: [read('prototypes/chat/index.tsx'), read('prototypes/chat/Dock.tsx')],
      },
    ],
    { running: true },
  ),
  thread(
    'note',
    'surface',
    'note-editor',
    'Mark Claude’s changes on their own blocks',
    52 * MIN,
    [
      {
        ask: 'I can’t tell which blocks Claude changed since I last read the note.',
        steps: [
          read('prototypes/note-editor/Block.tsx'),
          edit(
            'prototypes/note-editor/Block.tsx',
            '<div className="block">',
            '<div className="block" data-by={by}>',
          ),
          ran('pnpm check', 'No problems.'),
        ],
        answer:
          'Each block Claude changed since your last read has a thin bar at its left edge. It goes when you scroll past the block.',
        took: 63,
      },
    ],
    { unread: true },
  ),
  thread(
    'list',
    'acme',
    'sample-list',
    'Tighten the padding on the item list',
    5 * HOUR,
    [
      {
        ask: 'Tighten the row padding, and make the title a step smaller.',
        steps: [
          read('prototypes/sample-list/styles.css'),
          edit('prototypes/sample-list/styles.css', 'padding: var(--space-4);', 'padding: var(--space-3);'),
          ran('pnpm check', 'No problems.'),
        ],
        answer: 'Rows use `--space-3` and the title uses `--text-sm`. Eight items now fit at 800px tall.',
        took: 42,
      },
    ],
    { draft: 'The paused badge still looks like an error. Try' },
  ),
  thread('tabs', 'surface', 'phone-tabs', 'Glass tab bar, floating or docked', 8 * HOUR, [
    {
      ask: 'Give me a floating bar and a docked one, with the blur and tint on controls.',
      steps: [
        read('prototypes/phone-tabs/index.tsx'),
        edit('prototypes/phone-tabs/TabBar.tsx', 'docked: false', "docked: variant === 'Docked'"),
      ],
      answer:
        'Two variants: **Floating** and **Docked**. Bar height, blur, tint, rim light and lift are on controls. Floating leaves the last row readable under the bar; Docked gives it 12px more room.',
      took: 188,
    },
  ]),
  thread(
    'windows',
    'surface',
    'web-windows',
    'Notes open as windows that expand to tabs without losing their place on the board',
    26 * HOUR,
    [
      {
        ask: 'A window that expands to a tab should go back to the same spot on the board.',
        steps: [edit('prototypes/web-windows/place.ts', 'return null;', 'return places.get(id) ?? null;')],
        answer: 'A window remembers where it was. Collapse the tab and it lands back over the same column.',
        took: 77,
      },
    ],
  ),
  thread(
    'posts',
    'northwind',
    'sample-social',
    'Export the autumn posts for LinkedIn and Instagram',
    29 * HOUR,
    [
      {
        ask: 'Export all three posts, square and portrait.',
        steps: [ran('pnpm export sample-social', '6 files')],
        answer: 'Six PNGs are in `exports/sample-social`: square at 1080 × 1080, portrait at 1080 × 1350.',
        took: 35,
      },
    ],
  ),
  thread('longest', 'acme', 'sample-list', 'Longest names break the row', 2 * DAY, [
    {
      ask: 'With the longest fixtures the date wraps under the badge.',
      steps: [edit('prototypes/sample-list/styles.css', '1fr auto auto', 'minmax(0, 1fr) auto auto')],
      answer: 'The name gives way first now, with an ellipsis. The date keeps one line at 390px.',
      took: 28,
    },
  ]),
  thread('journal', 'northwind', 'sample-page', 'Three columns on wide screens', 3 * DAY, [
    {
      ask: 'The journal looks empty on a wide monitor. Try three columns.',
      steps: [edit('prototypes/sample-page/styles.css', 'repeat(2, 1fr)', 'repeat(3, 1fr)')],
      answer: 'Three columns from 1200px. The first article no longer spans two, so the dates line up.',
      took: 31,
    },
  ]),
  thread('left', 'northwind', null, 'What is left before the client sees it', 4 * DAY, [
    {
      ask: 'What is left before we can share this with the client?',
      steps: [ran('pnpm preflight', '2 warnings')],
      answer:
        'Two things:\n\n1. **Autumn posts** has no guide.\n2. **Journal** has an image with no description.\n\nEverything else passes. I can do both.',
      took: 19,
    },
  ]),
  thread('progress', 'surface', 'feature-progress', 'Put the next slice beside each feature', 5 * DAY, [
    {
      ask: 'Show the next slice of a feature without opening it.',
      steps: [edit('prototypes/feature-progress/Row.tsx', '<Meta />', '<Meta />\n<Next slice={next} />')],
      answer: 'Each feature’s second line names its next slice. A feature with no slices says so.',
      took: 54,
    },
  ]),
  thread('hand', 'surface', 'handover', 'Every state of the hand-over, side by side', 6 * DAY, [
    {
      ask: 'Lay out every state of handing a note over, as each person sees it.',
      steps: [read('prototypes/handover/index.tsx')],
      answer: 'Seven moments, two windows each. The buttons between them jump to the moment they lead to.',
      took: 240,
    },
  ]),
  thread('upgrade', 'surface', null, 'Upgrade Design Hub to 0.19.9', 9 * DAY, [
    {
      ask: 'Upgrade Design Hub.',
      steps: [ran('pnpm exec design-hub upgrade', '0.19.8 to 0.19.9')],
      answer: 'On 0.19.9. The checks pass.',
      took: 40,
    },
  ]),
];

type Store = {
  threads: Thread[];
  current: string;
  launch: number;
  /** Counts every going to a chat, the same one again too. */
  went: number;
};
let store: Store = { threads: seeded(), current: 'home', launch: 0, went: 0 };
const heard = new Set<() => void>();
const set = (to: Partial<Store>) => {
  store = { ...store, ...to };
  for (const one of heard) one();
};
export const useStore = () =>
  useSyncExternalStore(
    (one) => {
      heard.add(one);
      return () => heard.delete(one);
    },
    () => store,
  );

const change = (key: string, to: (t: Thread) => Partial<Thread>) =>
  set({ threads: store.threads.map((t) => (t.id === key ? { ...t, ...to(t) } : t)) });
const find = (key: string) => store.threads.find((t) => t.id === key);

export const viewOf = (t: Thread, items = t.items): View => ({
  items,
  running: t.running,
  checkpoints: [...new Set(t.items.map((i) => i.turn))],
  session: true,
  model: null,
  effort: null,
});

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Which run of a chat is the live one: a stop or another send ends the last. */
const runs = new Map<string, number>();
const nextRun = (key: string) => {
  runs.set(key, (runs.get(key) ?? 0) + 1);
  return runs.get(key);
};

async function answerWith(key: string, turn: number, steps: Step[], answer: string, pace: number, push = '') {
  const run = nextRun(key);
  const live = () => runs.get(key) === run;
  const began = Date.now();
  const put = (item: Item) =>
    change(key, (t) => ({ items: [...t.items.filter((i) => i.id !== item.id), item] }));
  await wait(500);
  for (const step of steps) {
    if (!live()) return;
    const whole = toolItem(turn, Date.now(), step) as ToolItem;
    // Not done yet, so not said as done.
    const now = {
      ...whole,
      summary: whole.summary
        .replace(/^Edited/, 'Editing')
        .replace(/^Read/, 'Reading')
        .replace(/^Ran/, 'Running'),
    };
    put({ ...now, result: undefined });
    await wait(pace);
    if (!live()) return;
    put(whole);
  }
  if (push) {
    put(pushStep(turn, push));
    return change(key, () => ({ at: Date.now() }));
  }
  const text = id();
  let said = '';
  for (const word of answer.split(/(?<=\s)/)) {
    if (!live()) return;
    said += word;
    put({ id: text, turn, at: Date.now(), kind: 'text', text: said, streaming: true });
    await wait(35);
  }
  if (!live()) return;
  put({ id: text, turn, at: Date.now(), kind: 'text', text: answer });
  put({ id: id(), turn, at: Date.now(), kind: 'result', ok: true, duration_ms: Date.now() - began });
  change(key, () => ({ running: false, at: Date.now(), unread: store.current !== key }));
}

/** A question the person moved past was not agreed to. */
const declined = (i: Item): Item =>
  i.kind === 'tool' && i.ask === 'waiting'
    ? {
        ...i,
        summary: `Did not run ${(i.input as { command: string }).command}`,
        ask: 'declined',
        result: { ok: false, output: 'Declined.' },
      }
    : i;

const lastTurn = (t: Thread) => t.items.reduce((most, i) => Math.max(most, i.turn), 0);

export const acts = {
  open(key: string) {
    change(key, () => ({ unread: false }));
    set({ current: key, went: store.went + 1 });
  },
  draft: (key: string, draft: string) => change(key, () => ({ draft })),
  images: (key: string, to: (had: string[]) => string[]) => change(key, (t) => ({ images: to(t.images) })),
  look: (key: string, look: Partial<Thread['look']>) =>
    change(key, (t) => ({ look: { ...t.look, ...look } })),
  /** A chat with nothing said yet. An empty one is used again, so none pile up. */
  fresh(project: string, slug: string | null): string {
    const had = store.threads.find((t) => t.items.length === 0);
    const key = had?.id ?? `n${Date.now()}`;
    const one: Thread = {
      ...thread(key, project, slug, 'New chat', 0, []),
      draft: had?.draft ?? '',
      images: had?.images ?? [],
    };
    set({ threads: [one, ...store.threads.filter((t) => t.id !== key)], current: key, went: store.went + 1 });
    return key;
  },
  /** Somewhere to write a new chat, without going to it. */
  blank() {
    if (!store.threads.some((t) => t.items.length === 0))
      set({ threads: [...store.threads, thread(`n${Date.now()}`, 'surface', null, 'New chat', 0, [])] });
  },
  project: (key: string, project: string) => change(key, () => ({ project, slug: null })),
  /** A prototype, with the chat about it that is newest, or a new one. */
  goTo(slug: string) {
    const [newest] = store.threads.filter((t) => t.slug === slug).sort((a, b) => b.at - a.at);
    if (newest) this.open(newest.id);
    else this.fresh(protoOf(slug)?.project ?? PROJECTS[0].id, slug);
  },
  send(key: string, text: string, selected: string[] = [], images: string[] = []) {
    const t = find(key);
    // Words sent over a question answer it: not that, this.
    if (!t || (t.running && !askOf(t))) return;
    const turn = lastTurn(t) + 1;
    const said: Item = {
      id: id(),
      turn,
      at: Date.now(),
      kind: 'user',
      text,
      ...(selected.length ? { selected } : {}),
      ...(images.length ? { images } : {}),
    };
    change(key, () => ({
      title:
        t.items.length === 0 ? text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'From an image' : t.title,
      items: [...t.items.map(declined), said],
      running: true,
      unread: false,
      draft: '',
      images: [],
      at: Date.now(),
    }));
    const file = t.slug ? `prototypes/${t.slug}/styles.css` : 'AGENTS.md';
    if (/\b(push|share|publish)\b/i.test(text)) {
      const command = /share|publish/i.test(text) ? 'pnpm share' : 'git push origin main';
      return void answerWith(key, turn, [ran('git status --short', ' M styles.css')], '', 1100, command);
    }
    void answerWith(
      key,
      turn,
      [read(file), edit(file, 'gap: 16px;', 'gap: 12px;'), ran('pnpm check', 'No problems.')],
      `This is the stand-in for Claude. In the app, your own Claude Code answers here, and the change shows${t.slug ? ` in **${protoOf(t.slug)?.title}** beside it` : ' in the hub'}.`,
      1400,
    );
  },
  stop(key: string) {
    nextRun(key);
    change(key, (t) => ({
      running: false,
      at: Date.now(),
      items: [
        ...t.items.map(declined).filter((i) => !(i.kind === 'tool' && !i.result)),
        { id: id(), turn: lastTurn(t), at: Date.now(), kind: 'stopped' },
      ],
    }));
  },
  answer(key: string, item: string, allow: boolean) {
    const t = find(key);
    const ask = t && askOf(t);
    if (!t || ask?.id !== item) return;
    const command = String((ask.input as { command: string }).command);
    change(key, () => ({
      running: true,
      items: t.items.map((i) =>
        i.id === item && i.kind === 'tool'
          ? {
              ...i,
              summary: allow ? `Ran ${command}` : `Did not run ${command}`,
              ask: allow ? 'approved' : 'declined',
              result: { ok: allow, output: allow ? 'main -> main' : 'Declined.' },
            }
          : i,
      ),
    }));
    const done = command.includes('share') ? 'Shared. The client sees it now.' : 'Pushed to `main`.';
    void answerWith(key, ask.turn, [], allow ? done : 'Not sent. The commit stays on this Mac.', 600);
  },
  revert(key: string, turn: number) {
    change(key, (t) => ({
      at: Date.now(),
      items: [
        ...t.items.filter((i) => i.turn < turn),
        { id: id(), turn: Math.max(1, turn - 1), at: Date.now(), kind: 'reverted', before: turn },
      ],
    }));
  },
};

/** The one that was at work when the app opened, going on by itself. */
function background() {
  void answerWith(
    'chat',
    1,
    [
      edit('prototypes/chat/Dock.tsx', 'return null;', 'return <Board docked onClose={undock} />;'),
      edit(
        'prototypes/chat/styles.css',
        '.talk {\n  max-width: 720px;\n}',
        '.talk {\n  max-width: 560px;\n}',
      ),
      ran('pnpm check', 'No problems.'),
    ],
    'A board in a message has **Dock**. It opens at the right, the chat narrows to 560px, and what you were typing stays.',
    7000,
  );
}
/** The app, opened again: everything as it was at the start. */
export function relaunch() {
  for (const t of store.threads) nextRun(t.id);
  store = { threads: seeded(), current: 'home', launch: store.launch + 1, went: 0 };
  set({});
  background();
}
background();

const RANK: Record<State, number> = { waiting: 0, done: 1, working: 2, quiet: 3 };
/** What needs the person first, and then what is newest. */
export const byNeed = (a: Thread, b: Thread) => RANK[stateOf(a)] - RANK[stateOf(b)] || b.at - a.at;
