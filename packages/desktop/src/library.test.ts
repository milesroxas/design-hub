import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Framed, Item, Known } from './api.ts';
import {
  ALL,
  ago,
  allowedWords,
  answersOf,
  askWords,
  attachedName,
  besideOf,
  type Chat,
  clientsOf,
  dateWords,
  deletesOf,
  firstOf,
  howWords,
  listOf,
  matching,
  newDeckWords,
  OTHERS,
  ofClient,
  placeOf,
  projectsOf,
  questionsOf,
  SCREENSHOT,
  sectionsOf,
  stepsWords,
  type ToolItem,
  turnsOf,
  workOf,
} from './library.ts';

const HOUR = 3_600_000;
const NOON = new Date(2026, 5, 10, 12).getTime();
const known = (folder: string, client: string | null, label: string): Known => ({
  id: folder,
  name: folder,
  folder,
  opened: 0,
  client,
  label,
  link: null,
  studio: null,
  version: null,
});
const chat = (id: string, folder: string, at: number, state: Chat['state'] = 'quiet'): Chat => ({
  id,
  folder,
  at,
  state,
  title: id,
  about: null,
  gist: '',
});
const all = [known('/a', 'Harbor', 'App'), known('/b', 'Fennel', 'Site'), known('/c', null, 'my-thing')];

const proto = (slug: string, more: Partial<Framed>): Framed => ({
  slug,
  title: slug,
  summary: '',
  context: 'app',
  track: '',
  status: 'exploring',
  kind: 'exploration',
  feature: '',
  created: '2026-05-01',
  presented: '',
  question: '',
  face: null,
  drawn: 0,
  ...more,
});

test('a project’s page has its milestones, the newest first, then what is in none, then tools', () => {
  const sections = sectionsOf({
    folder: '/a',
    guides: ['item-list', 'gone'],
    prototypes: [
      proto('tokens', { kind: 'tool' }),
      proto('loose', {}),
      proto('old', { feature: 'journal', kind: 'sprint', summary: 'An index.', status: 'decided' }),
      proto('columns', { feature: 'item-list', created: '2026-06-02' }),
      proto('list', { feature: 'item-list', kind: 'sprint', status: 'review', question: 'Does it hold?' }),
      proto('compact', { feature: 'item-list', status: 'presented', presented: '2026-06-01' }),
      proto('first', { feature: 'item-list', status: 'archived' }),
      proto('dropped', { feature: 'nothing-left', status: 'archived' }),
    ],
  });
  assert.deepEqual(
    sections.map(({ name, status, about, guide, main }) => [name, status, about, guide, main]),
    [
      ['Item list', 'Ready to present', 'Does it hold?', 'item-list', 'list'],
      ['Journal', 'Decided', 'An index.', null, null],
      ['Other', '', '', null, null],
      ['Tools', '', '', null, null],
    ],
  );
  const slugs = (of: Framed[]) => of.map((p) => p.slug);
  assert.deepEqual(slugs(sections[0].now), ['list', 'columns']);
  assert.deepEqual(slugs(sections[0].earlier), ['compact', 'first']);
});

test('a milestone with nothing but what the client saw shows it at once', () => {
  const seen = proto('seen', { feature: 'home', status: 'presented' });
  const [home] = sectionsOf({ folder: '/a', guides: [], prototypes: [seen] });
  assert.deepEqual([home.now, home.earlier], [[seen], []]);
});

test('a prototype is dated by its README, or by the day the client saw it', () => {
  const day = (more: Partial<Framed>) => dateWords(proto('a', more), NOON);
  assert.equal(day({}), 'May 1');
  assert.equal(day({ status: 'presented', presented: '2025-12-02' }), 'Dec 2, 2025');
  assert.equal(day({ created: '' }), '');
});

test('every project is listed, one with no chat too, the last worked in first', () => {
  const chats = [chat('1', '/b', 20)];
  const list = (client: string) => projectsOf(all, chats, client).map((k) => k.folder);
  assert.deepEqual(list(ALL), ['/b', '/a', '/c']);
  assert.deepEqual(list('Harbor'), ['/a']);
  assert.deepEqual(list(OTHERS.id), ['/c']);
});

test('clients stand by their newest chat, and projects that are no client’s come last', () => {
  const chats = [chat('1', '/a', 10), chat('2', '/b', 20), chat('3', '/c', 90)];
  assert.deepEqual(
    clientsOf(all, chats).map((c) => c.name),
    ['Fennel', 'Harbor', OTHERS.name],
  );
  assert.deepEqual(clientsOf([all[2]], chats), [], 'with no client there is nothing to narrow to');
  assert.deepEqual(
    ofClient(chats, all, OTHERS.id).map((c) => c.id),
    ['3'],
  );
  assert.equal(placeOf(all, '/a'), 'Harbor · App');
  assert.equal(placeOf(all, '/new/folder'), 'folder');
  assert.equal(placeOf(all, '/Users/jo/.design-hub/desktop/Studio'), 'No project');
});

test('two studios’ clients of one name are two clients, and the list is of one studio, or of what is in none', () => {
  const studios = ['s1', 's2'].map((id) => ({ id, name: id, host: id, owned: true, version: null }));
  const inStudio = (folder: string, id: string): Known => ({
    ...known(folder, 'Internal', folder),
    link: { id, client: 'internal', project: folder },
  });
  const some = [
    inStudio('/a', 's1'),
    { ...inStudio('/b', 's2'), studio: 's1' },
    known('/c', null, 'c'),
    inStudio('/d', 'gone'),
    { ...known('/e', null, 'e'), studio: 's1' },
  ];
  assert.equal(clientsOf(some, []).length, 4, 'three studios’ own and what is no client’s');
  const shown = (studio?: (typeof studios)[0]) =>
    listOf(some, [], studios, studio).map((g) => [g.name, g.projects.map((p) => p.folder).join()]);
  assert.deepEqual(shown(studios[0]), [
    ['Internal', '/a'],
    ['No client', '/e'],
  ]);
  assert.deepEqual(shown(studios[1]), [['Internal', '/b']], 'a link comes before where it was put');
  assert.deepEqual(shown(), [
    ['Internal', '/d'],
    ['No client', '/c'],
  ]);
  assert.deepEqual(
    listOf([some[2]], [], [], undefined).map((g) => g.name),
    ['Projects'],
  );
});

test('a project’s prototypes stand by what was last said of them, each with its chat that needs most', () => {
  const made = (slug: string, more: Partial<Framed> = {}) =>
    ({ slug, title: slug, status: 'exploring', kind: 'prototype', created: '2026-01-01', ...more }) as Framed;
  const shelf = {
    folder: '/a',
    guides: [],
    prototypes: [
      made('home'),
      made('fresh', { created: '2026-06-09' }),
      made('seen', { status: 'presented' }),
      made('gone', { status: 'archived' }),
      made('tool', { kind: 'tool' }),
    ],
  };
  const about = (c: Chat, slug: string | null): Chat => ({ ...c, about: slug });
  const chats = [
    about(chat('1', '/a', NOON - HOUR), 'home'),
    about(chat('2', '/a', NOON - 9 * HOUR, 'waiting'), 'home'),
    about(chat('3', '/a', NOON - 400 * HOUR), null),
    about(chat('4', '/a', NOON - 500 * HOUR, 'working'), 'gone'),
    about(chat('5', '/b', NOON), null),
  ];
  const here = { folder: '/a', chat: '3', about: null };
  const work = workOf(shelf, chats, here);
  assert.deepEqual(
    work.map((w) => [w.id, w.state, w.on]),
    [
      ['home', 'waiting', false],
      ['fresh', 'quiet', false],
      ['3', 'quiet', true],
      ['gone', 'working', false],
    ],
  );
  assert.deepEqual(
    besideOf(chats, { folder: '/a', chat: '1', about: 'home' }).map((c) => c.id),
    ['2'],
  );
  const many = Array.from({ length: 8 }, (_, n) => ({ ...work[1], id: `${n}`, on: n === 7 }));
  assert.deepEqual(
    firstOf(many).map((w) => w.id),
    ['0', '1', '2', '3', '4', '7'],
  );
  assert.equal(ago(NOON - 90_000, NOON), '1m');
  assert.equal(ago(NOON - 50 * HOUR, NOON), '2d');
});

test('the search wants every word, wherever each one is', () => {
  const one = (label: string, note: string, words = '') => ({
    id: label,
    group: '',
    label,
    note,
    words,
    does: () => {},
  });
  const found = matching('home HARBOR', [
    one('Home page', 'Harbor · Site'),
    one('Home page', 'Fennel'),
    one('Tickets', 'Harbor', 'the home of'),
  ]);
  assert.deepEqual(
    found.map((f) => f.label),
    ['Home page', 'Tickets'],
  );
});

const item = (n: number, turn: number, kind: object) => ({ id: `i${n}`, turn, at: n, ...kind }) as Item;
const tool = (n: number, name: string, input: object, more = {}) =>
  item(n, 1, {
    kind: 'tool',
    name,
    summary: `${name} ${n}`,
    input,
    result: { ok: true, output: '' },
    ...more,
  });

test('a turn is what was asked, its steps in one line, and the answer', () => {
  const picture = { file: '/x.png', title: 'x', width: 1, height: 1, full: false };
  const items = [
    item(1, 1, { kind: 'user', text: 'Do it' }),
    item(2, 1, { kind: 'text', text: 'I will look first.' }),
    tool(3, 'Edit', { file_path: 'a.css' }),
    tool(4, 'Edit', { file_path: 'a.css' }),
    tool(5, 'Edit', { file_path: 'b.css' }, { result: { ok: false, output: '' } }),
    tool(6, SCREENSHOT, {}, { result: { ok: true, output: '', picture } }),
    tool(7, 'Bash', { command: 'git push' }, { ask: 'waiting', result: undefined }),
    item(8, 1, { kind: 'text', text: 'Done.' }),
    item(9, 1, { kind: 'result', ok: true, duration_ms: 1500 }),
    item(10, 2, { kind: 'user', text: 'Thanks' }),
    item(11, 2, { kind: 'text', text: 'Sure.' }),
    item(12, 2, { kind: 'result', ok: false, duration_ms: 10 }),
  ];
  const [first, second] = turnsOf(items);
  const ids = (some: Item[]) => some.map((i) => i.id).join();
  assert.deepEqual([ids(first.said), ids(first.steps), ids(first.end)], ['i1', 'i2,i3,i4,i5', 'i6,i8']);
  assert.equal(first.ms, 1500);
  assert.equal(stepsWords(first.steps), 'Changed 1 file');
  assert.deepEqual([ids(second.steps), ids(second.end)], ['', 'i11,i12'], 'one that failed says so');
  assert.equal(stepsWords([first.steps[1]]).startsWith('Changed'), true);
});

test('an answer is named for what it does, and never for half of it', () => {
  const asks = (command: string) => askWords(tool(1, 'Bash', { command }) as ToolItem).asks;
  assert.equal(asks('git push origin main'), 'Push to GitHub?');
  assert.equal(asks('pnpm share home --with a@b.co'), 'Share with the client?');
  assert.equal(asks('rm -rf dist'), 'Delete this?');
  assert.equal(asks('rm -rf dist && git push'), 'Go ahead?');
  assert.equal(asks('make thing'), 'Go ahead?');
  assert.equal(
    asks("python3 - <<'E'\nprint('rm -rf x')\nE\ngit push"),
    'Push to GitHub?',
    'a script is only read',
  );
  const run = 'npx -y @milesroxas/design-hub@latest';
  const to = '--studio studio.north.test';
  assert.equal(asks('pnpm studio deploy'), 'Put it online?');
  assert.equal(asks(`${run} studio email --name x`), 'Put it online?');
  assert.equal(asks(`${run} client add acme ${to}`), 'Add it to the studio?');
  assert.equal(asks(`${run} project new ${to} --client acme`), 'Create the project?');
  assert.equal(asks(`${run} github run ${to}`), 'Change who has access on GitHub?');
});

test('what a long command deletes is found', () => {
  const of = (command: string) => deletesOf(tool(1, 'Bash', { command }) as ToolItem);
  const script = "python3 - <<'E'\nrm = 1\nrm -rf no\nE\nD=$(mktemp -d); node x $D; rm -rf $D /tmp/x.mjs";
  assert.deepEqual(of(script), ['rm -rf $D /tmp/x.mjs']);
  assert.deepEqual(of("git commit -m 'no rm here'"), []);
});

test('what is always allowed is said in plain words', () => {
  assert.equal(allowedWords('push'), 'Push to GitHub');
  assert.equal(allowedWords('tool:mcp__surface__list_items'), 'Use list items in surface');
  assert.equal(allowedWords('command:make a:b'), 'Run make a:b');
  assert.equal(allowedWords('edit:/p/.claude/settings.json'), 'Edit /p/.claude/settings.json');
});

test('a step that made a presentation gives its slug', () => {
  const words = (command: string, ok = true) =>
    newDeckWords({ ...(tool(1, 'Bash', { command }) as ToolItem), result: { ok, output: '' } });
  assert.equal(words('pnpm new pitch --deck client --title "Pitch"')[0], 'pitch');
  assert.ok(words('cd /a && pnpm new --deck blank "pitch" | tail -5').includes('pitch'));
  assert.deepEqual(words('pnpm new pitch --deck client', false), [], 'it was refused');
  assert.deepEqual(words('pnpm new list --app'), [], 'a prototype is no presentation');
  assert.deepEqual(words('pnpm export pitch'), []);
  const runs = tool(1, 'Bash', { command: 'pnpm new pitch --deck client' }) as ToolItem;
  assert.deepEqual(newDeckWords({ ...runs, result: undefined }), [], 'it is not made yet');
});

test('questions are answered by their own words, once each has an answer', () => {
  const [one, many] = [
    { question: 'Which format?', options: [{ label: 'Slides' }, { label: 'Pages' }] },
    { question: 'Which parts?', multiSelect: true, options: [{ label: 'Agenda' }, { label: 'Pricing' }] },
  ];
  const input = { questions: [one, many] };
  assert.deepEqual(questionsOf(tool(1, 'AskUserQuestion', input) as ToolItem), [one, many]);
  assert.deepEqual(questionsOf(tool(1, 'Bash', input) as ToolItem), []);
  const slides = { picked: ['Slides'], other: '' };
  assert.equal(answersOf([one, many], [slides, { picked: [], other: '  ' }]), null);
  assert.deepEqual(answersOf([one, many], [slides, { picked: ['Agenda', 'Pricing'], other: ' Team ' }]), {
    'Which format?': 'Slides',
    'Which parts?': 'Agenda, Pricing, Team',
  });
});

test('an attached file shows under the name it came with', () => {
  assert.equal(
    attachedName('/a/chats/p1/3-1767369600000-0-2026-10 Brand guide.pdf'),
    '2026-10 Brand guide.pdf',
  );
});

test('a turn says its model and effort by name, and leaves out what is not known', () => {
  assert.equal(howWords('claude-opus-5-6', 'medium'), 'Opus 5.6, medium effort');
  assert.equal(howWords('claude-haiku-4-5-20251001'), 'Haiku 4.5');
  assert.equal(howWords('claude-sonnet-5[1m]', 'high'), 'Sonnet 5, high effort');
  assert.equal(howWords('sonnet', null), 'Sonnet');
  assert.equal(howWords('default', 'low'), 'low effort');
  assert.equal(howWords(null, null), '');
});
