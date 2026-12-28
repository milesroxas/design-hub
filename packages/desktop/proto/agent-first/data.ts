// PROTOTYPE, thrown away after the pick. The chats every variant shows, and a stand-in for
// Claude that takes steps, asks before a push, and goes on while the person is elsewhere.

import { useSyncExternalStore } from 'react';
import type { Item, View } from '../../src/api.ts';

const at = (port: number) => `http://localhost:${port}`;
const q = new URLSearchParams(location.search);
/** The hub of the invented clients in `../example`: one server stands in for all their projects'. */
export const HUB_URL = at(Number(q.get('hub') ?? 3196));

export type Client = { id: string; name: string };
export const CLIENTS: Client[] = [
  { id: 'ottersea', name: 'Ottersea Lido' },
  { id: 'halden', name: 'Halden Freight' },
  { id: 'figfen', name: 'Fig & Fen' },
  { id: 'longwave', name: 'Long Wave' },
];

/** `name` is the folder; `label` is what it is called beside its client's name. */
export type Project = { id: string; client: string; name: string; label: string; url: string };
export const PROJECTS: Project[] = [
  { id: 'app', client: 'ottersea', name: 'ottersea-app', label: 'App', url: HUB_URL },
  { id: 'site', client: 'ottersea', name: 'ottersea-site', label: 'Website', url: HUB_URL },
  { id: 'brand', client: 'ottersea', name: 'ottersea-brand', label: 'Brand', url: HUB_URL },
  { id: 'dispatch', client: 'halden', name: 'halden-dispatch', label: 'Dispatch', url: HUB_URL },
  { id: 'driver', client: 'halden', name: 'halden-driver', label: 'Driver app', url: HUB_URL },
  { id: 'halden-site', client: 'halden', name: 'halden-site', label: 'Website', url: HUB_URL },
  { id: 'shop', client: 'figfen', name: 'figfen-shop', label: 'Shop', url: HUB_URL },
  { id: 'supper', client: 'figfen', name: 'figfen-supper', label: 'Supper club', url: HUB_URL },
  { id: 'museum-site', client: 'longwave', name: 'longwave-site', label: 'Website', url: HUB_URL },
  { id: 'visit-app', client: 'longwave', name: 'longwave-visit', label: 'Visitor app', url: HUB_URL },
];
export const projectOf = (id: string) => PROJECTS.find((p) => p.id === id) ?? PROJECTS[0];
export const clientOf = (project: string) =>
  CLIENTS.find((c) => c.id === projectOf(project).client) ?? CLIENTS[0];

export type Proto = { slug: string; title: string; project: string };
export const PROTOS: Proto[] = [
  { slug: 'book-swim', title: 'Book a swim', project: 'app' },
  { slug: 'my-swims', title: 'My swims', project: 'app' },
  { slug: 'pool-now', title: 'Pool now', project: 'app' },
  { slug: 'visit', title: 'Home page', project: 'site' },
  { slug: 'timetable', title: 'Timetable', project: 'site' },
  { slug: 'summer-posters', title: 'Summer posters', project: 'brand' },
  { slug: 'dispatch-board', title: 'Dispatch board', project: 'dispatch' },
  { slug: 'load-detail', title: 'One load', project: 'dispatch' },
  { slug: 'driver-stops', title: 'Next stop', project: 'driver' },
  { slug: 'halden-home', title: 'Home page', project: 'halden-site' },
  { slug: 'weekly-box', title: 'Weekly box', project: 'shop' },
  { slug: 'basket', title: 'Basket', project: 'shop' },
  { slug: 'supper-menu', title: 'June menu', project: 'supper' },
  { slug: 'museum-home', title: 'Home page', project: 'museum-site' },
  { slug: 'museum-tickets', title: 'Tickets', project: 'visit-app' },
  { slug: 'room-guide', title: 'Room guide', project: 'visit-app' },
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
  thread('book', 'app', 'book-swim', 'Show this afternoon without a scroll', 3 * HOUR, [
    {
      ask: 'The list of swims runs past the fold. I want to see this afternoon without a scroll.',
      steps: [
        read('prototypes/book-swim/index.tsx'),
        read('prototypes/book-swim/styles.css'),
        edit(
          'prototypes/book-swim/index.tsx',
          'const rows = SWIMS;',
          'const rows = open(SWIMS);\nconst full = SWIMS.length - rows.length;',
        ),
        edit(
          'prototypes/book-swim/styles.css',
          '.swim {\n  padding: 22px 0;\n}',
          '.swim {\n  padding: 14px 0;\n}',
        ),
        ran('pnpm check', 'book-swim/index.tsx:31 open is not defined', true),
        edit(
          'prototypes/book-swim/index.tsx',
          "import { SWIMS } from './swims';",
          "import { open, SWIMS } from './swims';",
        ),
        ran('pnpm check', 'No problems.'),
      ],
      answer:
        'The list now shows only the swims with space, and the full ones share a row.\n\n- Five swims with space come first, then **3 morning swims are full**.\n- Each row is 16px shorter, so Sunset swim is on screen at 800px tall.\n\nThe time still leads each row, and Book stays at its right.',
      took: 94,
    },
    {
      ask: 'Better. The orange count is louder than the time itself. Quiet it down.',
      picked: ['span.spaces'],
      steps: [
        edit(
          'prototypes/book-swim/styles.css',
          '.spaces {\n  font-weight: 700;\n  color: var(--coral);\n}',
          '.spaces[data-few] {\n  color: var(--coral-ink);\n}',
        ),
        ran('pnpm check', 'No problems.'),
      ],
      answer:
        'The count is now regular weight, and orange only when fewer than five spaces are left. The time leads.',
      took: 21,
    },
    {
      ask: 'Good. Push it.',
      steps: [ran('git commit -am "book-swim: this afternoon on one screen"', '2 files changed')],
      push: 'git push origin main',
    },
  ]),
  thread(
    'swap',
    'app',
    'my-swims',
    'Swap a swim without cancelling it',
    4 * MIN,
    [
      {
        ask: 'Let me move a swim to another time without cancelling it first.',
        steps: [read('prototypes/my-swims/index.tsx'), read('prototypes/my-swims/styles.css')],
      },
    ],
    { running: true },
  ),
  thread(
    'now',
    'app',
    'pool-now',
    'Mark the hour it is now on the busy chart',
    52 * MIN,
    [
      {
        ask: 'I can’t tell which bar is now, so I don’t know whether to go.',
        steps: [
          read('prototypes/pool-now/index.tsx'),
          edit('prototypes/pool-now/index.tsx', '<li key={hour}>', '<li key={hour} data-now={hour === NOW}>'),
          ran('pnpm check', 'No problems.'),
        ],
        answer: 'The bar for this hour is coral and says **Now**. The title says when it gets quiet.',
        took: 63,
      },
    ],
    { unread: true },
  ),
  thread(
    'week',
    'site',
    'timetable',
    'Tighten the rows of the timetable',
    5 * HOUR,
    [
      {
        ask: 'Tighten the rows, and make the day a step smaller.',
        steps: [
          read('prototypes/timetable/styles.css'),
          edit('prototypes/timetable/styles.css', 'min-height: 96px;', 'min-height: 72px;'),
          ran('pnpm check', 'No problems.'),
        ],
        answer: 'Rows are 72px and the day is 22px. The whole week now fits at 800px tall.',
        took: 42,
      },
    ],
    { draft: 'The closed day still looks like an error. Try' },
  ),
  thread('lanes', 'app', 'book-swim', 'Swims as a list, or drawn on the pool', 8 * HOUR, [
    {
      ask: 'Give me the list, and a second one that draws each swim on the lanes it uses.',
      steps: [
        read('prototypes/book-swim/index.tsx'),
        edit('prototypes/book-swim/index.tsx', '<List />', '<Variants options={{ List, Lanes }} />'),
      ],
      answer:
        'Two variants: **List** and **Lanes**. Lanes draws the pool from above, with the hours down the side. The height of an hour and the corners are on controls.',
      took: 188,
    },
  ]),
  thread('posters', 'brand', 'summer-posters', 'Export the summer posters for Instagram', 29 * HOUR, [
    {
      ask: 'Export all three posters.',
      steps: [ran('pnpm export summer-posters', '3 files')],
      answer: 'Three PNGs are in `exports/summer-posters`: sunset, early and family, each 1080 × 1350.',
      took: 35,
    },
  ]),
  thread('left', 'site', null, 'What is left before the client sees it', 4 * DAY, [
    {
      ask: 'What is left before we can share this with the client?',
      steps: [ran('pnpm preflight', '2 warnings')],
      answer:
        'Two things:\n\n1. **Timetable** has no guide.\n2. **Home page** has no phone picture.\n\nEverything else passes. I can do both.',
      took: 19,
    },
  ]),
  thread('late', 'dispatch', 'dispatch-board', 'Put the late loads first', 26 * MIN, [
    {
      ask: 'A dispatcher should see what is late before anything else.',
      steps: [
        read('prototypes/dispatch-board/index.tsx'),
        edit('prototypes/dispatch-board/index.tsx', 'LOADS.map', 'byLate(LOADS).map'),
        ran('pnpm check', 'No problems.'),
      ],
      answer:
        'Late loads come first, on black, and the title counts them. The rest keep the order of arrival.',
      took: 58,
    },
    { ask: 'Share it with Halden.', steps: [ran('pnpm preflight', 'Ready')], push: 'pnpm share' },
  ]),
  thread(
    'thumb',
    'driver',
    'driver-stops',
    'Confirm a delivery with one thumb',
    2 * HOUR,
    [
      {
        ask: 'Drivers wear gloves. Make the one button they need impossible to miss.',
        steps: [
          edit('prototypes/driver-stops/styles.css', 'min-height: 56px;', 'min-height: 120px;'),
          ran('pnpm check', 'No problems.'),
        ],
        answer: '**Delivered** is 120px tall at the bottom of the screen. A second press undoes it.',
        took: 37,
      },
    ],
    { unread: true },
  ),
  thread('box', 'shop', 'weekly-box', 'Swap one thing without leaving the box', 1 * HOUR, [
    {
      ask: 'Swapping should happen in the box, not on another page.',
      steps: [
        read('prototypes/weekly-box/index.tsx'),
        edit('prototypes/weekly-box/index.tsx', '<a href="#/swap">', '<button onClick={swap}>'),
      ],
      answer: 'Swap changes the thing in place, and **Put back** undoes it. The box never moves.',
      took: 49,
    },
  ]),
  thread('time', 'visit-app', 'museum-tickets', 'Pick a time before the number of people', 6 * HOUR, [
    {
      ask: 'Most people come for a time. Ask for that first.',
      steps: [edit('prototypes/museum-tickets/index.tsx', '<People />\n<Times />', '<Times />\n<People />')],
      answer: 'The times come first, eight big buttons. The price stands beside the number of people.',
      took: 44,
    },
  ]),
  thread('june', 'supper', 'supper-menu', 'Set the June menu on one page', 27 * HOUR, [
    {
      ask: 'All three courses on one page, please.',
      steps: [edit('prototypes/supper-menu/styles.css', 'padding: 32px 0;', 'padding: 16px 0;')],
      answer: 'The whole menu now holds on one page at 800px tall.',
      took: 26,
    },
  ]),
  thread('where', 'dispatch', 'load-detail', 'Show where a load has been on one line', 30 * HOUR, [
    {
      ask: 'I want where it was, where it is and where it goes in one look.',
      steps: [read('prototypes/load-detail/index.tsx')],
      answer: 'Four stops on one line. The one it is at now is black, and the road still to go is dotted.',
      took: 83,
    },
  ]),
  thread(
    'day',
    'shop',
    'basket',
    'Say the delivery day above the total',
    2 * DAY,
    [
      {
        ask: 'People ask when it comes more than what it costs.',
        steps: [edit('prototypes/basket/index.tsx', '<h1>Your basket</h1>', '<h1>Comes Thursday</h1>')],
        answer: 'The page is now called **Comes Thursday**. The total stays on the button.',
        took: 22,
      },
    ],
    { draft: 'Now show what happens after the Wednesday cut-off' },
  ),
  thread('carry', 'halden-site', 'halden-home', 'Say what we carry before the form', 3 * DAY, [
    {
      ask: 'The form comes too early. Say what we carry first.',
      steps: [edit('prototypes/halden-home/index.tsx', '<Form />', '<Haul />\n<Form />')],
      answer: 'The first screen is one sentence and one button. The form is a press away.',
      took: 52,
    },
  ]),
  thread(
    'walk',
    'visit-app',
    'room-guide',
    'Let a visitor listen to a recording while they walk to the next room without it stopping',
    4 * DAY,
    [
      {
        ask: 'The recording stops when someone opens the next room. It should play on.',
        steps: [edit('prototypes/room-guide/index.tsx', 'key={room}', '')],
        answer: 'It plays on until the visitor starts another. The room it belongs to stays marked.',
        took: 71,
      },
    ],
  ),
  thread('hours', 'museum-site', 'museum-home', 'Make the opening hours the headline', 8 * DAY, [
    {
      ask: 'The hours are the only thing most visitors come for.',
      steps: [edit('prototypes/museum-home/index.tsx', '<h1>Long Wave</h1>', '<h1>Open today 10 to 18</h1>')],
      answer: 'The hours are the headline, with the wave under them.',
      took: 33,
    },
  ]),
  thread('colours', 'dispatch', null, 'Bring in Halden’s new orange', 12 * DAY, [
    {
      ask: 'The client sent a new orange, #ff6a13. Use it everywhere.',
      steps: [edit('kit/tokens.css', '--ground: #f05a00;', '--ground: #ff6a13;')],
      answer: 'It is one token, so both prototypes have it. Black on it still reads.',
      took: 18,
    },
  ]),
  thread('upgrade', 'app', null, 'Upgrade Design Hub to 0.19.9', 9 * DAY, [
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
let store: Store = { threads: seeded(), current: 'book', launch: 0, went: 0 };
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
      set({ threads: [...store.threads, thread(`n${Date.now()}`, PROJECTS[0].id, null, 'New chat', 0, [])] });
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
    'swap',
    1,
    [
      edit('prototypes/my-swims/index.tsx', '<Cancel swim={swim} />', '<Swap swim={swim} onSwap={setAt} />'),
      edit(
        'prototypes/my-swims/styles.css',
        '.pass__times {\n  display: none;\n}',
        '.pass__times {\n  display: flex;\n}',
      ),
      ran('pnpm check', 'No problems.'),
    ],
    'Each swim has **Swap**. It shows the other times that day, and you hold your place until you pick one.',
    7000,
  );
}
/** The app, opened again: everything as it was at the start. */
export function relaunch() {
  for (const t of store.threads) nextRun(t.id);
  store = { threads: seeded(), current: 'book', launch: store.launch + 1, went: 0 };
  set({});
  background();
}
background();

const RANK: Record<State, number> = { waiting: 0, done: 1, working: 2, quiet: 3 };
/** What needs the person first, and then what is newest. */
export const byNeed = (a: Thread, b: Thread) => RANK[stateOf(a)] - RANK[stateOf(b)] || b.at - a.at;
