// A stand-in for the app's Rust side, for looking at the window in a browser on the dev
// server (`pnpm dev`, then http://localhost:3099). `?state=` picks what it shows: `gate`
// (Claude Code signed out), `missing` (not installed), `empty` (no projects), `old` (a project
// on an older Design Hub), `fresh` (a chat with no rows), `stopped` (its dev server ended),
// `replaced` (Design Hub was updated under it),
// `lost` (a picture Claude took was
// deleted), `long` (one of a page too tall for it), `many` (an export of many files), `asks` (Claude asks two questions), `deletes` (a script that ends by deleting its temporary files), `flat` (no project is a client's). A
// message with "screenshot" in it is answered with one, and "switch" in a chat of no project goes to one. `?link=` is a link the app was
// opened with (`design-hub://ask?...`), from a studio this Mac joined unless its host has `other` in
// it. A build never carries this file.

import type {
  Backend,
  Claude,
  Framed,
  Item,
  Known,
  Listed,
  MadeFile,
  Newer,
  Opened,
  Picture,
  Shown,
  Studio,
  Tabs,
  Told,
  View,
} from './api.ts';
import { CONCEPTS_PATH, DECK_PATH, type DeckDone, type PrototypeDo } from './contract.ts';
import type { Answer, Step } from './steps.ts';

const state = new URLSearchParams(location.search).get('state') ?? '';
// With `stopped`, the dev server is gone until it is started again.
let started = false;
const heard = new Map<string, Set<(said: never) => void>>();
const say = (name: string, said: unknown) => {
  for (const one of heard.get(name) ?? []) one(said as never);
};
// What `frame.js` says in the app, which a browser cannot run in a page's frame: a page that listens is
// drawn soon. A test that runs the script itself says it better.
let scripted = false;
addEventListener('message', ({ data, origin, source }) => {
  scripted ||= data?.dh === 'coming';
  if (scripted || data?.tell !== 'ready') return;
  setTimeout(
    () => dispatchEvent(new MessageEvent('message', { data: { dh: 'drawn' }, origin, source })),
    400,
  );
});
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const css =
  '.card {\n  display: grid;\n  gap: var(--space-3);\n  padding: var(--space-4);\n  border-radius: var(--radius-lg);\n}';

/** The picture on a card: a page in bands, or a file that is gone with `lost`. */
function shown(): Shown {
  return {
    file: state === 'lost' ? '/gone.png' : picture(),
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
    model: 'claude-opus-5-6',
    effort: 'medium',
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
  {
    id: 'u2',
    turn: 2,
    at: 9,
    kind: 'user',
    text: 'Good. Push it.',
    model: 'claude-haiku-5-5',
    effort: 'low',
  },
  {
    id: 'k4',
    turn: 2,
    at: 10,
    kind: 'tool',
    name: 'Bash',
    summary: 'Ran git push origin main',
    input: { command: 'git push origin main' },
    ask: 'waiting',
    always: ['push'],
  },
];

const deleting: Item[] = items.map((i) =>
  i.id === 'k4' && i.kind === 'tool'
    ? {
        ...i,
        input: {
          command:
            "python3 - <<'E'\np='prototypes/sample-list/index.tsx'; s=open(p).read()\ns=s.replace('--space-4','--space-3',1)\nopen(p,'w').write(s)\nE\npnpm check; D=$(mktemp -d); node /tmp/look.mjs $D; rm -rf $D /tmp/look.mjs",
        },
        always: ['delete'],
      }
    : i,
);

const asking: Item[] = [
  { id: 'u1', turn: 1, at: 1, kind: 'user', text: '/miles-deck Set up a new presentation with me.' },
  {
    id: 'q1',
    turn: 1,
    at: 2,
    kind: 'tool',
    name: 'AskUserQuestion',
    summary: 'Asked you 2 questions',
    input: {
      questions: [
        {
          question: 'Which format should it be? This is hard to change once slides exist.',
          header: 'Format',
          multiSelect: false,
          options: [
            {
              label: '16:9 slides (Recommended)',
              description: 'For presenting on a screen. Exports to PDF.',
            },
            { label: 'US Letter pages', description: 'For reading or printing. Exports to PDF.' },
            {
              label: 'Rich page',
              description:
                'One page of sections that scrolls and stacks on a phone. Shared as a link, no PDF.',
            },
          ],
        },
        {
          question: 'Which parts should it have?',
          header: 'Parts',
          multiSelect: true,
          options: [{ label: 'Agenda' }, { label: 'Timeline' }, { label: 'Pricing' }],
        },
      ],
    },
    ask: 'waiting',
  },
];

// The canvases live as long as the page, by project.
const canvases: Record<string, unknown> = {};
const windows: (Window | null)[] = [];
const allowed: Record<string, string[]> = {};

const HOUR = 3_600_000;
const HOME = '/Users/you/Developer';
const STUDIO = '/Users/you/.design-hub/desktop/Studio';
let link = new URLSearchParams(location.search).get('link');
const FIRST = `${HOME}/acme-design-hub`;
const PORT = new URLSearchParams(location.search).get('hub') ?? 3100;

/** A studio page's step: `?state=asked` has no right to make projects, `?state=stuck` stops at the
 * folder or at a studio's update, `?state=dns` at a client's DNS record. */
async function stepped(step: Step): Promise<Answer> {
  await wait(1500);
  if (step.step === 'work') return { state: 'found', folder: FIRST };
  if (step.step === 'update' && state === 'stuck')
    throw { error: 'The site did not build, so it stays as it was.', fix: null };
  if (step.step === 'sign-in') return step.wait ? { signedIn: true } : { signedIn: false, code: 'ABCD-EFGH' };
  if (step.step === 'client') {
    const record = `CNAME ${step.host}.north.test cname.vercel-dns.com`;
    if (state === 'dns')
      throw { error: 'The address does not answer yet.', fix: 'Add it.', records: [record] };
    return { copied: true };
  }
  if (step.step === 'access')
    return {
      failed: [],
      done: [
        { change: 'jo-example gets write access to north/acme-site', state: 'added' },
        { change: 'sam-example gets write access to north/acme-site', state: 'invited' },
      ],
    };
  if (step.step === 'finish') return { client: { name: 'Acme' }, copied: true };
  if (step.step === 'internal') return { host: 'internal.north.test' };
  if (step.step === 'update') return { package: '0.20.13', studioHost: { state: 'ready' } };
  if (step.step === 'email') {
    const records = [
      'TXT resend._domainkey.mail.north.test p=MIGfMA0GCSqGSIb3DQEB',
      'MX send.mail.north.test 10 feedback-smtp.example.net',
    ];
    if (state === 'dns')
      throw {
        error: 'Add the records listed at the DNS provider; nothing was set.',
        fix: 'Add them.',
        records,
      };
    return { test: 'sent' };
  }
  if (step.step === 'setup') {
    if (state !== 'stuck') return { folder: `${HOME}/new-thing` };
    const error = 'The project’s folder could not be made. pnpm is not installed.';
    throw { error, fix: 'corepack enable. Then run the same command again.' };
  }
  if (step.step !== 'new') throw { error: 'The sample does not do this step.', fix: null };
  return {
    state: state === 'asked' ? 'requested' : 'created',
    project: { slug: 'new-thing', name: step.name ?? 'Spring site' },
    waiting: ['jo-example gets write access to north/acme-new-thing'],
  };
}

/** On this Mac: a studio of the person's own that is behind, and one they joined. */
const studios: Studio[] =
  state === 'flat' || state === 'empty'
    ? []
    : [
        { id: 'north-1', name: 'North Studio', host: 'studio.north.example', owned: true, version: '0.19.0' },
        { id: 'test-1', name: 'Test studio', host: 'studio.test.example', owned: false, version: null },
      ];
const NEWEST = '0.20.2';

const known: Known[] = [
  { name: 'acme-design-hub', client: 'Acme', label: 'Product', hours: 1 },
  { name: 'acme-mobile', client: 'Acme', label: 'Mobile', hours: 20 },
  { name: 'northwind-site', client: 'Northwind', label: 'Site', hours: 96 },
  { name: 'northwind-shop', client: 'Northwind', label: 'Shop', hours: 60 },
  { name: 'northwind-brand', client: 'Northwind', label: 'Brand', hours: 400 },
  { name: 'trial-site', client: 'Trial', label: 'Site', hours: 500 },
  { name: 'new-thing', client: null, label: 'new-thing', hours: 700 },
].map(({ name, client, label, hours }) => ({
  id: name,
  name,
  folder: `${HOME}/${name}`,
  opened: Date.now() - hours * HOUR,
  client: state === 'flat' ? null : client,
  label: state === 'flat' ? name : label,
  link:
    state === 'flat' || name === 'new-thing'
      ? null
      : {
          id: name === 'trial-site' ? 'test-1' : 'north-1',
          client: String(client).toLowerCase(),
          project: label.toLowerCase(),
        },
  studio: null,
  version: name === 'acme-mobile' || name === 'northwind-shop' ? '0.19.0' : NEWEST,
}));

const blank: View = {
  title: 'New chat',
  items: [],
  running: false,
  checkpoints: [],
  model: null,
  effort: null,
  about: null,
};
type Room = { id: string; folder: string; at: number; view: View };
const said = (title: string, about: string | null, answer: string): View => ({
  ...blank,
  title,
  about,
  checkpoints: [1],
  items: [
    { id: 'u', turn: 1, at: 1, kind: 'user', text: title, model: 'claude-opus-5-6', effort: 'medium' },
    { id: 'a', turn: 1, at: 2, kind: 'text', text: answer },
    { id: 'r', turn: 1, at: 3, kind: 'result', ok: true, duration_ms: 18_000 },
  ],
});
const room = (project: string, n: number, hours: number, view: View): Room => ({
  id: `${project}.${n}`,
  folder: `${HOME}/${project}`,
  at: Date.now() - hours * HOUR,
  view,
});
const rooms: Room[] =
  state === 'empty'
    ? []
    : [
        room('acme-design-hub', 1, 0, {
          ...blank,
          title: state === 'fresh' ? 'New chat' : 'Tighten the cards',
          items: state === 'fresh' ? [] : state === 'asks' ? asking : state === 'deletes' ? deleting : items,
          running: state !== 'fresh',
          checkpoints: [1, 2],
          about: state === 'fresh' ? null : 'sample-list',
        }),
        room('acme-design-hub', 2, 5, said('Try the cards in two columns', 'sample-list', 'Both are there.')),
        room(
          'acme-mobile',
          1,
          20,
          said('Make the sign-in one step', 'sample-page', 'It asks for one thing.'),
        ),
        room(
          'northwind-shop',
          1,
          60,
          said('Shorten the checkout', 'checkout-flow', 'Three steps are now two.'),
        ),
        room('northwind-site', 1, 96, said('Set the home page in the new type', 'sample-page', 'Done.')),
        room('new-thing', 1, 700, said('Plan the first screen', null, 'Here is a plan.')),
        room('acme-mobile', 2, 30, said('Which screens come first', null, 'The sign-in, then home.')),
        {
          ...room('studio', 1, 7, said('Plan next week', null, 'Here is the week.')),
          folder: STUDIO,
        },
      ];
/** The project in front, and the chat that shows in each. */
let front = FIRST;
const active: Record<string, string> = {};
const mine = () => rooms.filter((r) => r.folder === front);
const now = (id?: unknown): Room => {
  const found = rooms.find((r) => r.id === (id ?? active[front]));
  if (!found) throw 'That chat is not open.';
  return found;
};
const tabs = (): Tabs => ({ open: mine().map(({ id, view }) => ({ id, view })), active: active[front] });
function fresh(): Tabs {
  const empty = mine().find((r) => r.view.items.length === 0);
  const one = empty ?? { ...room(front.split('/').at(-1) ?? '', Date.now(), 0, blank), folder: front };
  if (!empty) rooms.push(one);
  active[front] = one.id;
  return tabs();
}
const tell = (one: Room, told: Told) => say('chat://told', { ...told, chat: one.id });
const show = (one: Room, change: Partial<View>) => {
  one.view = { ...one.view, ...change };
  one.at = Date.now();
  tell(one, { told: 'view', view: one.view });
};
const listed = (): Listed[] =>
  rooms
    .filter((r) => r.view.items.length > 0)
    .map(({ id, folder, at, view }) => ({
      id,
      folder,
      at,
      title: view.title,
      about: view.about,
      gist: view.items.findLast((i) => i.kind === 'text')?.text ?? '',
      stands: view.items.some((i) => i.kind === 'tool' && i.ask === 'waiting')
        ? 'waiting'
        : view.running
          ? 'working'
          : 'idle',
    }));

const claude: Claude = {
  installed: state !== 'missing',
  version: '2.1.0',
  signed_in: state !== 'gate' && state !== 'missing',
  auth: 'claude.ai',
  has_key: false,
};

const url = `http://localhost:${PORT}`;
/** The sample project's hub, when `pnpm dev` runs at the repo's root: `?hub=` is its port. */
const opened = (): Opened => {
  const name = front.split('/').at(-1) ?? '';
  return {
    id: name,
    name,
    folder: front,
    url: front === STUDIO ? '' : url,
    version: '0.18.21',
    adopted: true,
    chats: tabs(),
  };
};
let faces: string[] | null = null;
function framed(): Framed[] {
  faces ??= [200, 30, 280, 140].map((hue) => drawn(640, 400, hue));
  const all = faces;
  return PROTOTYPES.map((p, n) => ({ ...p, face: p.kind === 'tool' ? null : all[n % 4], drawn: 1 }));
}
/** Most projects have them all, one has a single prototype to a milestone, and one has none. */
function shelfOf(name: string): Framed[] {
  if (name === 'new-thing') return [];
  if (name !== 'northwind-site') return framed();
  return framed().filter((p) => ['sample-page', 'checkout-flow', 'tokens'].includes(p.slug));
}
const PLAIN = { track: 'product', summary: '', created: '', presented: '', question: '' } as const;
const PROTOTYPES: Omit<Framed, 'face' | 'drawn'>[] = [
  {
    ...PLAIN,
    slug: 'sample-list',
    title: 'Sample list',
    feature: 'sample',
    kind: 'sprint',
    status: 'review',
    context: 'app',
    created: '2026-12-10',
    question: 'Does the row hold up with any content, without the layout moving?',
  },
  {
    ...PLAIN,
    slug: 'sample-columns',
    title: 'Two columns',
    feature: 'sample',
    kind: 'alternate',
    status: 'exploring',
    context: 'app',
    created: '2026-12-08',
  },
  {
    ...PLAIN,
    slug: 'sample-compact',
    title: 'Compact rows',
    feature: 'sample',
    kind: 'alternate',
    status: 'presented',
    context: 'app',
    created: '2026-11-20',
    presented: '2026-11-28',
  },
  {
    ...PLAIN,
    slug: 'sample-page',
    title: 'Sample page',
    feature: 'sample-site',
    kind: 'sprint',
    status: 'exploring',
    context: 'app',
    track: 'website',
    summary: 'A journal index inside the website shell.',
    created: '2026-11-24',
  },
  // `pnpm new demo-deck --deck client` in the sample project makes the one this opens.
  {
    ...PLAIN,
    slug: 'demo-deck',
    title: 'Demo deck',
    feature: '',
    kind: 'exploration',
    status: 'in-progress',
    context: 'deck',
  },
  {
    ...PLAIN,
    slug: 'checkout-flow',
    title: 'Checkout with a long name that runs out of room',
    feature: 'checkout',
    kind: 'sprint',
    status: 'in-progress',
    context: 'space',
    created: '2025-12-02',
    question: 'Can a person who has never bought here pay in under a minute, on a phone, with one hand?',
  },
  { ...PLAIN, slug: 'tokens', title: 'Tokens', feature: '', kind: 'tool', status: 'ready', context: 'app' },
];
/** Who the studio says sees each prototype, and the comments people left on it there. */
const seen: Record<string, 'internal' | 'client'> = {};
const author = { id: 'rae', name: 'Rae', team: 'Acme' };
const LEFT = { createdAt: '2026-12-28T10:00:00Z', editedAt: null, status: 'open', resolvedBy: null };
type Left = { id: string; thread: string; [field: string]: unknown };
const comments: Left[] = [
  {
    ...LEFT,
    id: 'c1',
    thread: 'c1',
    author,
    body: 'Could the date come first in each row?',
    anchor: {
      prototype: 'sample-list',
      feature: 'sample',
      url: '/sample-list/',
      dials: {},
      target: 'main',
      offset: { x: 0.5, y: 0.2 },
      viewport: { width: 1280, height: 800 },
    },
    triage: null,
    audience: 'client',
    number: 1,
  },
];
const ME = { id: 'me', name: 'Miles', team: 'North' };

/** What the dev server and the studio would answer: nothing here reaches either. */
function asked(ask: PrototypeDo): DeckDone {
  if (ask.do === 'status') {
    const one = PROTOTYPES.find((p) => p.slug === ask.prototype);
    if (one) one.status = ask.status;
    return { ok: true };
  }
  if (ask.do === 'audience') {
    if (ask.for) seen[ask.prototype] = ask.for;
    return { ok: true, client: 'Acme', who: { for: seen[ask.prototype] ?? 'internal' } };
  }
  const { op, ...given } = ask.request;
  const one = comments.find((c) => c.id === given.id);
  if (op === 'me')
    return {
      ok: true,
      client: 'acme',
      person: { ...ME, kind: 'studio', client: null, clients: 'all', revokedAt: null },
    };
  if (op === 'comments') return { ok: true, comments };
  if (op === 'comment.resolve' && one)
    Object.assign(one, {
      status: given.resolved ? 'resolved' : 'open',
      resolvedBy: given.resolved ? ME : null,
    });
  if (op === 'comment.edit' && one) one.body = given.body;
  if (op === 'comment.remove') return { ok: true, removed: [given.id] };
  if (one) return { ok: true, comment: { ...one } };
  const id = `c${comments.length + 1}`;
  const root = comments.find((c) => c.id === given.thread);
  const made = {
    ...LEFT,
    triage: null,
    anchor: null,
    audience: root?.audience ?? 'internal',
    number: 1,
    ...given,
  };
  const next: Left = { ...made, id, thread: root?.id ?? id, author: ME };
  comments.push(next);
  return { ok: true, comment: next };
}

/** The milestones of the sample project that have a guide. */
const GUIDES = ['sample', 'sample-brand', 'sample-site'];

/** A picture of this size, in bands. */
function drawn(width: number, height: number, hue = 0): string {
  const page = document.createElement('canvas');
  page.width = width;
  page.height = height;
  const draw = page.getContext('2d');
  for (let y = 0; draw && y < height; y += 800) {
    draw.fillStyle = `hsl(${hue + (y / 800) * 40} 30% 80%)`;
    draw.fillRect(0, y, width, 800);
    draw.fillStyle = '#222';
    draw.font = '48px sans-serif';
    draw.fillText(`Window ${y / 800 + 1}`, 64, y + 120);
  }
  return page.toDataURL('image/png');
}

/** A page of the laptop's width and many windows tall. */
function picture() {
  return drawn(1280, 5213);
}

async function reply(one: Room, turn: number, asked: string) {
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
      show(one, { items: [...one.view.items.filter((i) => i.id !== item.id), item] });
    };
    said(step);
    await wait(1800);
    if (!one.view.running) return;
    said({ ...step, result: { ok: true, output: '', picture: shown() } });
  }
  if (asked.startsWith('/miles-deck')) {
    const step: Item = {
      id: `d${turn}`,
      turn,
      at: Date.now(),
      kind: 'tool',
      name: 'Bash',
      summary: 'Ran pnpm new demo-deck --deck client',
      input: { command: 'pnpm new demo-deck --deck client' },
    };
    tell(one, { told: 'changes', changes: [{ change: 'item', item: step }] });
    await wait(1800);
    if (!one.view.running) return;
    const made: Item = { ...step, result: { ok: true, output: '' } };
    one.view = { ...one.view, items: [...one.view.items, made] };
    tell(one, { told: 'changes', changes: [{ change: 'item', item: made }] });
  }
  if (/switch/i.test(asked) && one.folder === STUDIO)
    say('chat://switch', {
      chat: one.id,
      folder: `${HOME}/acme-mobile`,
      message: 'Make the sign-in title smaller.',
    });
  tell(one, {
    told: 'changes',
    changes: [
      { change: 'item', item: { id, turn, at: Date.now(), streaming: true, kind: 'text', text: '' } },
    ],
  });
  for (const word of 'This is the stand-in for Claude. In the app, your own Claude Code answers here.'.split(
    ' ',
  )) {
    await wait(60);
    if (!one.view.running) return;
    tell(one, { told: 'changes', changes: [{ change: 'delta', id, text: `${word} ` }] });
  }
  show(one, {
    running: false,
    items: [
      ...one.view.items,
      {
        id,
        turn,
        at: Date.now(),
        kind: 'text',
        text: 'This is the stand-in for Claude. In the app, your own Claude Code answers here.',
      },
      { id: `r${turn}`, turn, at: Date.now(), kind: 'result', ok: true, duration_ms: 1400 },
    ],
  });
}

export const mock: Backend = {
  on: (name, one) => {
    const set = heard.get(name) ?? new Set();
    heard.set(name, set.add(one as (said: never) => void));
    return () => set.delete(one as (said: never) => void);
  },
  pick: async () => FIRST,
  // A browser gives no file's path, so nothing is added to a deck here.
  pickMedia: async () => [],
  pickFile: async () => '/Users/jo/Desktop/resend-key.txt',
  // A browser gives no file's path, so its address stands in, with the name at its end.
  dropped: (heard, held) => {
    const off = new AbortController();
    const { signal } = off;
    const at = (event: DragEvent) => document.elementFromPoint(event.clientX, event.clientY);
    const over = (event: DragEvent) => {
      event.preventDefault();
      held?.(at(event));
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      held?.(null);
      const files = [...(event.dataTransfer?.files ?? [])];
      heard(
        files.map((file) => `${URL.createObjectURL(file)}#/${file.name}`),
        at(event),
      );
    };
    window.addEventListener('dragover', over, { signal });
    window.addEventListener('drop', drop, { signal });
    window.addEventListener('dragleave', (event) => event.relatedTarget ?? held?.(null), { signal });
    return () => off.abort();
  },
  file: (path) => path,
  call: (async (name: string, args?: Record<string, unknown>) => {
    switch (name) {
      case 'claude_state':
        return { ...claude };
      case 'key_set':
        claude.has_key = true;
        return null;
      case 'key_clear':
        claude.has_key = false;
        return null;
      case 'link_take': {
        const had = link;
        link = null;
        return had;
      }
      case 'studio':
        return { folder: STUDIO, known: !String(args?.host).includes('other') };
      case 'studios':
        return studios.map((s) => ({ ...s }));
      case 'newest_hub':
        return NEWEST;
      case 'open_studio':
        window.open(`https://${args?.host}/`, '_blank', 'noopener');
        return null;
      case 'studio_step': {
        const done = await stepped(args?.step as Step);
        if ((args?.step as Step | undefined)?.step === 'update') studios[0].version = NEWEST;
        return done;
      }
      case 'claude_offers':
        return {
          models: [
            {
              id: 'default',
              name: 'Default (recommended)',
              description: null,
              runs: 'claude-opus-5-6',
              efforts: ['low', 'medium', 'high'],
              effort: 'medium',
              default: true,
            },
            {
              id: 'haiku',
              name: 'Haiku',
              description: null,
              runs: 'claude-haiku-5-5',
              efforts: [],
              effort: null,
              default: false,
            },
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
      case 'allowed':
        return { ...allowed };
      case 'allowed_remove': {
        const folder = String(args?.folder);
        allowed[folder] = allowed[folder].filter((r) => r !== args?.rule);
        return null;
      }
      case 'appearance':
        return 'mac';
      case 'projects':
        return state === 'empty' ? [] : known.map((k) => ({ ...k }));
      case 'put_in_studio': {
        const one = known.find((k) => k.folder === args?.folder);
        if (one) one.studio = args?.studio as string | null;
        return null;
      }
      case 'forget_project':
        if (rooms.some((r) => r.folder === args?.folder && r.view.running))
          throw 'Claude is working in this project. Stop it first.';
        known.splice(
          known.findIndex((k) => k.folder === args?.folder),
          1,
        );
        return null;
      case 'open_project':
        say('open://progress', 'Starting the project');
        await wait(1200);
        if (state === 'old') throw { why: 'update-design-hub', version: '0.17.2' };
        front = String(args?.folder);
        if (!active[front]) {
          const last = mine().sort((a, b) => b.at - a.at)[0];
          if (last) active[front] = last.id;
          else fresh();
        }
        return opened();
      case 'chats_everywhere':
        return listed();
      case 'prototypes_everywhere':
        return state === 'empty'
          ? []
          : known.map(({ folder, name }) => ({ folder, prototypes: shelfOf(name), guides: GUIDES }));
      case 'chat_peek':
        return rooms.find((r) => r.id === args?.chat)?.view ?? null;
      case 'chat_about':
        now(args?.chat).view = { ...now(args?.chat).view, about: args?.slug as string | null };
        return null;
      case 'hub_standing':
        return (state === 'stopped' || state === 'replaced') && !started ? state : 'runs';
      case 'restart_hub':
        await wait(900);
        started = true;
        return null;
      case 'upgrade_project':
        await wait(1500);
        if (!String(args?.folder).endsWith('-shop') && state !== 'old') {
          const one = known.find((k) => k.folder === args?.folder);
          if (one) one.version = NEWEST;
          return null;
        }
        throw {
          why: 'failed',
          message: 'pnpm add @milesroxas/design-hub@latest failed:\nERR_PNPM_FETCH_404',
        };
      case 'open_file':
        if (state === 'lost') throw 'That file is no longer on this Mac. Ask Claude for it again.';
        throw args?.reveal
          ? 'In the app, this shows the file in the Finder.'
          : 'In the app, this opens the file.';
      case 'canvas_read':
        return canvases[String(args?.folder)] ?? null;
      case 'canvas_write':
        canvases[String(args?.folder)] = args?.canvas;
        return null;
      case 'set_screen':
        // For a look from the browser's console: what the agent would read.
        Object.assign(window, { screenSaid: args?.screen });
        return null;
      case 'keep_edits': {
        const one = now(args?.chat);
        // No file is written here: the page's preview goes, and the source shows again.
        await wait(300);
        if (one.view.running) throw 'Claude is working. Keep your changes when it is done.';
        const turn = one.view.items.reduce((most, i) => Math.max(most, i.turn), 0) + 1;
        const kept: Item = {
          id: `e${turn}`,
          turn,
          at: Date.now(),
          kind: 'edited',
          changes: (args?.said as string[]) ?? [],
          files: [],
        };
        show(one, { items: [...one.view.items, kept], checkpoints: [...one.view.checkpoints, turn] });
        return null;
      }
      case 'concept_do':
      case 'concept_keep': {
        const ask = { method: 'POST', body: JSON.stringify(args?.ask) };
        const said = await (await fetch(`${url}${CONCEPTS_PATH}`, ask)).json();
        if (!said.ok) throw said.error;
        return name === 'concept_do'
          ? said
          : mock.call('keep_edits', { chat: args?.chat, edits: [], said: [args?.said] } as never);
      }
      // The dev server writes for the app alone, so from a browser it says no.
      case 'deck_do':
        return (
          await fetch(`${url}${DECK_PATH}`, { method: 'POST', body: JSON.stringify(args?.ask) })
        ).json();
      case 'prototype_do':
        await wait(400);
        return asked(args?.ask as PrototypeDo);
      case 'present':
        for (const what of ['present', 'presenter'])
          windows.push(window.open(`${url}/${args?.slug}/?${what}${args?.at}`, what, 'popup'));
        return null;
      case 'present_end':
        for (const one of windows.splice(0)) one?.close();
        return null;
      case 'chat_send': {
        const one = now(args?.chat);
        if (mine().some((r) => r.view.running)) throw 'Claude is working. Wait for it, or stop it first.';
        const turn = one.view.items.reduce((most, i) => Math.max(most, i.turn), 0) + 1;
        const said: Item = {
          id: `u${turn}x`,
          turn,
          at: Date.now(),
          kind: 'user',
          text: String(args?.text ?? ''),
          images: (args?.images as Picture[] | undefined)?.map((i) =>
            i.media_type === 'application/pdf'
              ? `/chats/1-1-0-${i.name}`
              : `data:${i.media_type};base64,${i.data}`,
          ),
          model: args?.model === 'haiku' ? 'claude-haiku-5-5' : 'claude-opus-5-6',
          effort: args?.model === 'haiku' ? undefined : String(args?.effort ?? 'medium'),
          selected: (args?.selection as { labels: string[] } | null)?.labels ?? [],
        };
        show(one, {
          title: one.view.items.length ? one.view.title : said.text,
          running: true,
          items: [...one.view.items, said],
          checkpoints: [...one.view.checkpoints, turn],
        });
        reply(one, turn, String(args?.text ?? ''));
        return null;
      }
      case 'chat_stop': {
        const one = now(args?.chat);
        const items: Item[] = [
          ...one.view.items.map((i) => (i.kind === 'tool' && i.ask ? { ...i, ask: 'declined' as const } : i)),
          { id: `s${Date.now()}`, turn: 0, at: Date.now(), kind: 'stopped' },
        ];
        show(one, { running: false, items });
        return null;
      }
      case 'chat_answer': {
        const one = now(args?.chat);
        const ok = Boolean(args?.allow);
        const step = one.view.items.find((i) => i.id === args?.id);
        if (args?.always && step?.kind === 'tool')
          allowed[one.folder] = [...new Set([...(allowed[one.folder] ?? []), ...(step.always ?? [])])];
        const result = { ok, output: ok ? 'Everything up-to-date' : 'Declined.' };
        const input = (had: unknown) => (args?.answers ? { ...(had as object), answers: args.answers } : had);
        show(one, {
          running: false,
          items: one.view.items.map((i) =>
            i.id === args?.id && i.kind === 'tool'
              ? { ...i, ask: ok ? 'approved' : 'declined', result, input: input(i.input) }
              : i,
          ),
        });
        return null;
      }
      case 'chat_revert': {
        const one = now(args?.chat);
        const turn = Number(args?.turn);
        show(one, {
          items: [
            ...one.view.items.filter((i) => i.turn < turn),
            { id: `v${Date.now()}`, turn, at: Date.now(), kind: 'reverted', before: turn },
          ],
          checkpoints: one.view.checkpoints.filter((n) => n < turn),
        });
        return 1;
      }
      case 'chat_new':
        return fresh();
      case 'chat_show':
        active[front] = now(args?.chat).id;
        return tabs();
      case 'open_browser':
        window.open(`${url}${args?.path}`, '_blank', 'noopener');
        return null;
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
