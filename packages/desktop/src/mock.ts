// A stand-in for the app's Rust side, for looking at the window in a browser on the dev
// server (`pnpm dev`, then http://localhost:3099). `?state=` picks what it shows: `gate`
// (Claude Code signed out), `missing` (not installed), `empty` (no projects), `old` (a project
// on an older Design Hub), `fresh` (a chat with no rows), `stopped` (its dev server ended),
// `unseen` (no picture of a whole page can be taken), `lost` (a picture Claude took was
// deleted), `long` (one of a page too tall for it), `many` (an export of many files). A
// message with "screenshot" in it is answered with one. A build never carries this file.

import type { Backend, Claude, Item, MadeFile, Newer, Opened, Past, Shown, Tabs, Told, View } from './api.ts';
import { DECK_PATH } from './contract.ts';

const state = new URLSearchParams(location.search).get('state') ?? '';
// With `stopped`, the dev server is gone until it is started again.
let started = false;
const heard = new Map<string, Set<(said: never) => void>>();
const say = (name: string, said: unknown) => {
  for (const one of heard.get(name) ?? []) one(said as never);
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const css =
  '.card {\n  display: grid;\n  gap: var(--space-3);\n  padding: var(--space-4);\n  border-radius: var(--radius-lg);\n}';

/** The picture on a card: a page in bands, or a file that is gone with `lost`. */
function shown(): Shown {
  return {
    file: state === 'lost' ? '/gone.png' : `data:image/png;base64,${picture().png}`,
    title: state === 'long' ? 'Checkout with a long name that runs out of room' : 'Sample list',
    variant: state === 'long' ? 'Cards in two columns' : 'Cards',
    width: 1280,
    height: 5213,
    full: true,
    ...(state === 'long' ? { page: 24_310 } : {}),
  };
}

/** What an export wrote: three files, or with `many` a set of posts, a folder for each. */
function made(): MadeFile[] {
  const dir = '/p/exports/sample-social';
  const post = { face: drawn(1080, 1350), width: 1080, height: 1350 };
  if (state === 'many') {
    const name = 'sample-social-portrait.png';
    return Array.from({ length: 8 }, (_, n) => ({ ...post, file: `${dir}/post-${n + 1}/${name}`, name }));
  }
  const name = 'sample-social-autumn-campaign-launch.png';
  return [
    { ...post, file: `${dir}/${name}`, name },
    {
      file: `${dir}/sample-social-story.png`,
      name: 'sample-social-story.png',
      face: drawn(1080, 1920),
      width: 1080,
      height: 1920,
    },
    { file: `${dir}/sample-social.pdf`, name: 'sample-social.pdf', pages: 12 },
  ];
}

const items: Item[] = [
  {
    id: 'u1',
    turn: 1,
    at: 1,
    kind: 'user',
    text: 'Tighten the card padding on the list, and make the title a step smaller.',
  },
  {
    id: 't0',
    turn: 1,
    at: 2,
    kind: 'thinking',
    text: 'The list prototype draws its cards from Card.tsx with Card.css beside it. Padding is a token; the title size is a token too.',
  },
  { id: 'a1', turn: 1, at: 3, kind: 'text', text: 'I’ll look at the card’s styles first.' },
  {
    id: 'k1',
    turn: 1,
    at: 4,
    kind: 'tool',
    name: 'Read',
    summary: 'Read prototypes/sample-list/Card.css',
    input: { file_path: '/p/prototypes/sample-list/Card.css' },
    result: { ok: true, output: css },
  },
  {
    id: 'k2',
    turn: 1,
    at: 5,
    kind: 'tool',
    name: 'Edit',
    summary: 'Edited prototypes/sample-list/Card.css',
    input: {
      file_path: '/p/prototypes/sample-list/Card.css',
      old_string: css,
      new_string: css.replace('space-4', 'space-3'),
    },
    result: { ok: true, output: 'The file was updated.' },
  },
  {
    id: 'k3',
    turn: 1,
    at: 6,
    kind: 'tool',
    name: 'Bash',
    summary: 'Ran pnpm check',
    input: { command: 'pnpm check' },
    result: { ok: false, output: 'Card.css:9 Unknown token --text-size-sm' },
  },
  {
    id: 'k5',
    turn: 1,
    at: 7,
    kind: 'tool',
    name: 'mcp__design-hub__screenshot',
    summary: 'Took a picture of the prototype',
    input: { full: true },
    result: { ok: true, output: '', picture: shown() },
  },
  {
    id: 'k6',
    turn: 1,
    at: 8,
    kind: 'tool',
    name: 'Bash',
    summary: 'Ran pnpm export sample-social',
    input: { command: 'pnpm export sample-social' },
    result: { ok: true, output: '' },
  },
  {
    id: 'a2',
    turn: 1,
    at: 7,
    kind: 'text',
    text: 'Done. Two changes in `Card.css`:\n\n- Padding is `var(--space-3)`, down from `--space-4`.\n- The title uses `--text-sm`.\n\nThe check failed once on a token name I mistyped; it passes now. See the [token list](https://example.com/tokens).',
  },
  { id: 'f1', turn: 1, at: 8, kind: 'files', files: made() },
  { id: 'r1', turn: 1, at: 8, kind: 'result', ok: true, duration_ms: 42_000, cost_usd_micros: 61_000 },
  { id: 'u2', turn: 2, at: 9, kind: 'user', text: 'Good. Push it.' },
  {
    id: 'k4',
    turn: 2,
    at: 10,
    kind: 'tool',
    name: 'Bash',
    summary: 'Ran git push origin main',
    input: { command: 'git push origin main' },
    ask: 'waiting',
  },
];

// A canvas lives as long as the page.
let canvas: unknown = null;

let view: View = {
  title: state === 'fresh' ? 'New chat' : 'Tighten the cards',
  items: state === 'fresh' ? [] : items,
  running: state !== 'fresh',
  checkpoints: [1, 2],
  session: state !== 'fresh',
  model: null,
  effort: null,
};

const windows: (Window | null)[] = [];

// The chats beside the one that shows: every command and message here is about that one.
let chat = 'sample';
let others: Tabs['open'] = [];
let past: Past[] = [{ id: 'old', title: 'Try the cards in two columns', at: Date.now() - 2 * 86_400_000 }];
const blank: View = {
  ...view,
  title: 'New chat',
  items: [],
  checkpoints: [],
  running: false,
  session: false,
};
const tabs = (): Tabs => ({
  open: [...others, { id: chat, view }].sort((a, b) => a.id.localeCompare(b.id)),
  active: chat,
});
function turnTo(id: string) {
  if (id === chat) return;
  others.push({ id: chat, view });
  view = others.find((t) => t.id === id)?.view ?? {
    ...blank,
    title: past.find((p) => p.id === id)?.title ?? blank.title,
  };
  others = others.filter((t) => t.id !== id);
  past = past.filter((p) => p.id !== id);
  chat = id;
}

const tell = (told: Told) => say('chat://told', { ...told, chat });
const show = () => tell({ told: 'view', view });

const claude: Claude = {
  installed: state !== 'missing',
  version: '2.1.0',
  signed_in: state !== 'gate' && state !== 'missing',
  auth: 'claude.ai',
  has_key: false,
};

const project: Opened = {
  id: 'sample',
  name: 'acme-design-hub',
  folder: '/Users/you/Developer/acme-design-hub',
  // The sample project's hub, when `pnpm dev` runs at the repo's root: `?hub=` is its port.
  url: `http://localhost:${new URLSearchParams(location.search).get('hub') ?? 3100}`,
  version: '0.18.21',
  adopted: true,
  prototypes: [
    {
      slug: 'sample-list',
      title: 'Sample list',
      feature: 'Onboarding',
      kind: 'prototype',
      status: 'review',
      context: 'app',
    },
    {
      slug: 'sample-page',
      title: 'Sample page',
      feature: 'Onboarding',
      kind: 'prototype',
      status: 'draft',
      context: 'app',
    },
    // `pnpm new demo-deck --deck client` in the sample project makes the one this opens.
    {
      slug: 'demo-deck',
      title: 'Demo deck',
      feature: '',
      kind: 'exploration',
      status: 'draft',
      context: 'deck',
    },
    {
      slug: 'checkout-flow',
      title: 'Checkout with a long name that runs out of room',
      feature: 'Checkout',
      kind: 'prototype',
      status: 'draft',
      context: 'space',
    },
    { slug: 'tokens', title: 'Tokens', feature: '', kind: 'tool', status: '', context: 'app' },
  ],
  chats: tabs(),
};

/** A picture of this size, in bands. */
function drawn(width: number, height: number): string {
  const page = document.createElement('canvas');
  page.width = width;
  page.height = height;
  const draw = page.getContext('2d');
  for (let y = 0; draw && y < height; y += 800) {
    draw.fillStyle = `hsl(${(y / 800) * 40} 30% 80%)`;
    draw.fillRect(0, y, width, 800);
    draw.fillStyle = '#222';
    draw.font = '48px sans-serif';
    draw.fillText(`Window ${y / 800 + 1}`, 64, y + 120);
  }
  return page.toDataURL('image/png');
}

/** A page of the laptop's width and many windows tall. */
function picture(scale = 1) {
  return { png: drawn(1280 * scale, 5213 * scale).split(',')[1], scale, page: null };
}

async function reply(turn: number, asked: string) {
  const id = `m${turn}`;
  if (/screenshot/i.test(asked)) {
    const step: Item = {
      id: `p${turn}`,
      turn,
      at: Date.now(),
      kind: 'tool',
      name: 'mcp__design-hub__screenshot',
      summary: 'Took a picture of the prototype',
      input: { full: true },
    };
    const said = (item: Item) => {
      view = { ...view, items: [...view.items.filter((i) => i.id !== item.id), item] };
      show();
    };
    said(step);
    await wait(1800);
    if (!view.running) return;
    said({ ...step, result: { ok: true, output: '', picture: shown() } });
  }
  tell({
    told: 'changes',
    changes: [
      { change: 'item', item: { id, turn, at: Date.now(), streaming: true, kind: 'text', text: '' } },
    ],
  });
  for (const word of 'This is the stand-in for Claude. In the app, your own Claude Code answers here.'.split(
    ' ',
  )) {
    await wait(60);
    if (!view.running) return;
    tell({ told: 'changes', changes: [{ change: 'delta', id, text: `${word} ` }] });
  }
  view = {
    ...view,
    running: false,
    items: [
      ...view.items,
      {
        id,
        turn,
        at: Date.now(),
        kind: 'text',
        text: 'This is the stand-in for Claude. In the app, your own Claude Code answers here.',
      },
      { id: `r${turn}`, turn, at: Date.now(), kind: 'result', ok: true, duration_ms: 1400 },
    ],
  };
  show();
}

export const mock: Backend = {
  on: (name, one) => {
    const set = heard.get(name) ?? new Set();
    heard.set(name, set.add(one as (said: never) => void));
    return () => set.delete(one as (said: never) => void);
  },
  pick: async () => project.folder,
  // A browser gives no file's path, so nothing is added to a deck here.
  pickMedia: async () => [],
  dropped: () => () => {},
  file: (path) => path,
  call: (async (name: string, args?: Record<string, unknown>) => {
    switch (name) {
      case 'claude_state':
        return claude;
      case 'claude_offers':
        return {
          models: [
            {
              id: 'default',
              name: 'Default (recommended)',
              description: null,
              efforts: ['low', 'medium', 'high'],
              default: true,
            },
            { id: 'haiku', name: 'Haiku', description: null, efforts: [], default: false },
          ],
          commands: [
            {
              name: 'miles-prototype',
              description: 'Start or change a prototype in this project.',
              hint: '',
            },
            { name: 'miles-review', description: 'Pull review comments and act on them.', hint: '' },
            {
              name: 'compact',
              description: 'Clear conversation history but keep a summary in context.',
              hint: '',
            },
          ],
        };
      case 'projects':
        return state === 'empty'
          ? []
          : [
              { id: 'a', name: 'acme-design-hub', folder: project.folder, opened: Date.now() - 3_600_000 },
              {
                id: 'b',
                name: 'northwind-site',
                folder: '/Users/you/Developer/clients/northwind/northwind-site',
                opened: Date.now() - 4 * 86_400_000,
              },
              { id: 'c', name: 'new-thing', folder: '/Users/you/Developer/sandbox/new-thing', opened: 0 },
            ];
      case 'open_project':
        say('open://progress', 'Starting the hub');
        await wait(700);
        if (state === 'old') throw { why: 'update-design-hub', version: '0.17.2' };
        return { ...project, chats: tabs() };
      case 'chats_everywhere':
        return state === 'empty'
          ? []
          : [
              {
                id: chat,
                title: view.title,
                at: Date.now(),
                stands: view.items.some((i) => i.kind === 'tool' && i.ask === 'waiting')
                  ? 'waiting'
                  : view.running
                    ? 'working'
                    : 'idle',
                project: project.name,
                folder: project.folder,
              },
              ...past.map((p) => ({
                ...p,
                stands: 'idle',
                project: project.name,
                folder: project.folder,
              })),
            ];
      case 'hub_lives':
        return state !== 'stopped' || started;
      case 'restart_hub':
        await wait(900);
        started = true;
        return null;
      case 'upgrade_project':
        await wait(700);
        throw {
          why: 'failed',
          message: 'pnpm add @milesroxas/design-hub@latest failed:\nERR_PNPM_FETCH_404',
        };
      case 'prototypes':
        return project.prototypes;
      case 'page_picture':
        await wait(1200);
        if (state === 'unseen') throw 'The prototype never finished loading.';
        return picture(Number(args?.density) > 1 ? 2 : 1);
      case 'open_file':
        if (state === 'lost') throw 'That file is no longer on this Mac. Ask Claude for it again.';
        throw args?.reveal
          ? 'In the app, this shows the file in the Finder.'
          : 'In the app, this opens the file.';
      case 'canvas_read':
        return canvas;
      case 'canvas_write':
        canvas = args?.canvas;
        return null;
      case 'set_screen':
        // For a look from the browser's console: what the agent would read.
        Object.assign(window, { screenSaid: args?.screen });
        return null;
      case 'keep_edits': {
        // No file is written here: the page's preview goes, and the source shows again.
        await wait(300);
        if (view.running) throw 'Claude is working. Keep your changes when it is done.';
        const turn = view.items.reduce((most, i) => Math.max(most, i.turn), 0) + 1;
        const kept: Item = {
          id: `e${turn}`,
          turn,
          at: Date.now(),
          kind: 'edited',
          changes: (args?.said as string[]) ?? [],
          files: [],
        };
        view = { ...view, items: [...view.items, kept], checkpoints: [...view.checkpoints, turn] };
        show();
        return null;
      }
      // The dev server writes for the app alone, so from a browser it says no.
      case 'deck_do':
        return (
          await fetch(`${project.url}${DECK_PATH}`, { method: 'POST', body: JSON.stringify(args?.ask) })
        ).json();
      case 'present':
        for (const what of ['present', 'presenter'])
          windows.push(window.open(`${project.url}/${args?.slug}/?${what}${args?.at}`, what, 'popup'));
        return null;
      case 'present_end':
        for (const one of windows.splice(0)) one?.close();
        return null;
      case 'chat_send': {
        const turn = view.items.reduce((most, i) => Math.max(most, i.turn), 0) + 1;
        const said: Item = {
          id: `u${turn}x`,
          turn,
          at: Date.now(),
          kind: 'user',
          text: String(args?.text ?? ''),
          selected: (args?.selection as { labels: string[] } | null)?.labels ?? [],
        };
        view = {
          ...view,
          title: view.items.length ? view.title : said.text,
          running: true,
          session: true,
          items: [...view.items, said],
          checkpoints: [...view.checkpoints, turn],
        };
        show();
        reply(turn, String(args?.text ?? ''));
        return null;
      }
      case 'chat_stop':
        view = {
          ...view,
          running: false,
          items: [...view.items, { id: `s${Date.now()}`, turn: 0, at: Date.now(), kind: 'stopped' }],
        };
        show();
        return null;
      case 'chat_answer':
        view = {
          ...view,
          running: false,
          items: view.items.map((i) =>
            i.id === args?.id && i.kind === 'tool'
              ? {
                  ...i,
                  ask: args.allow ? 'approved' : 'declined',
                  result: {
                    ok: Boolean(args.allow),
                    output: args.allow ? 'Everything up-to-date' : 'Declined.',
                  },
                }
              : i,
          ),
        };
        show();
        return null;
      case 'chat_revert': {
        const turn = Number(args?.turn);
        view = {
          ...view,
          items: [
            ...view.items.filter((i) => i.turn < turn),
            { id: `v${Date.now()}`, turn, at: Date.now(), kind: 'reverted', before: turn },
          ],
          checkpoints: view.checkpoints.filter((n) => n < turn),
        };
        show();
        return 1;
      }
      case 'chat_history':
        return past;
      case 'chat_new':
        turnTo(`sample.${Date.now()}`);
        return tabs();
      case 'chat_show':
        turnTo(String(args?.chat));
        return tabs();
      case 'chat_close': {
        const gone = tabs().open.find((t) => t.id === args?.chat);
        if (gone?.view.running) throw 'Claude is working in this chat. Stop it before you close it.';
        if (gone && gone.id === chat) turnTo(others.at(-1)?.id ?? `sample.${Date.now()}`);
        others = others.filter((t) => t.id !== gone?.id);
        if (gone?.view.items.length) past.unshift({ id: gone.id, title: gone.view.title, at: Date.now() });
        return tabs();
      }
      case 'chat_terminal':
        throw 'In the app, this opens Terminal with the chat.';
      case 'open_web':
        window.open(String(args?.url), '_blank', 'noopener');
        return null;
      default:
        return null;
    }
  }) as Backend['call'],
};

/** An update that is ready, for `?update`. */
export const newer: Newer = {
  version: '0.2.0',
  notes: [
    '- The app now looks for a new version every few hours while it is open, not only when it starts.',
    '- The update notice has a "What\'s new" list, so you can see what a version brings before you restart.',
    '- A prototype opens beside the chat with its variants one click away.',
  ].join('\n'),
  restart: async () => {},
};
