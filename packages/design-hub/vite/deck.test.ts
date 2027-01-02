/// <reference types="node" />
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { DeckDone } from '../core/desktop.ts';
import { type DeckPlace, deckOfFile, deckRead, doDeck, placeOf, readDo } from './deck.ts';

const top = mkdtempSync(join(tmpdir(), 'hub-deck-'));
after(() => rmSync(top, { recursive: true, force: true }));
let clock = 1_000_000_000;
const place: DeckPlace = { ...placeOf(join(top, 'project'), top), now: () => clock };
const at = (path: string) => join(place.root, 'prototypes', path);
const put = (path: string, text: string) => {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), text);
};
const deck = (name: string) => ({ format: 'slide', slides: [{ id: 'cover', name, elements: [] }] });
put('pitch/README.md', '---\ntitle: Pitch\nkind: sprint\n---\n\n# Pitch\n\nAt `/pitch/#/cover`.\n');
put('pitch/index.tsx', '');
put('pitch/deck.json', JSON.stringify(deck('Cover')));
put('pitch/notes.json', '{"cover":"Hello"}');
put('list/README.md', '---\ntitle: The list\n---\n');
put('list/index.tsx', '');

const doing = (ask: object, prototype = 'pitch') => doDeck(place, { prototype, ...ask } as never);
const error = (done: DeckDone) => (done.ok ? '' : done.error);
const read = () => {
  const found = deckRead(place, 'pitch');
  assert.ok(found);
  return found;
};

test('a deck reads with its notes, its media and the prototypes a slide can show', () => {
  const found = read();
  assert.deepEqual([found.title, found.notes, found.media], ['Pitch', { cover: 'Hello' }, []]);
  assert.deepEqual(found.prototypes, [{ slug: 'list', title: 'The list' }]);
  assert.equal(deckRead(place, 'list'), null);
  assert.equal(deckRead(place, '../project'), null);
});

test('a save writes both files, and never over what changed since it was read', async () => {
  const { hash } = read();
  const saved = await doing({ do: 'save', from: hash, deck: deck('First'), notes: { cover: 'Hi' } });
  assert.ok(saved.ok);
  assert.equal(saved.hash, read().hash);
  assert.equal(JSON.parse(readFileSync(at('pitch/deck.json'), 'utf8')).slides[0].name, 'First');
  assert.match(
    error(await doing({ do: 'save', from: hash, deck: deck('Late'), notes: {} })),
    /changed outside/,
  );
  const broken = await doing({
    do: 'save',
    from: saved.hash,
    deck: { format: 'slide', slides: [] },
    notes: {},
  });
  assert.match(error(broken), /it has no slides/);
  assert.match(error(await doing({ do: 'save', from: '', deck: {}, notes: {} }, 'list')), /no presentation/);
});

test('a version is what was there before a sitting, then one every ten minutes, and one asked for', async () => {
  const names = async () => {
    const done = await doing({ do: 'versions' });
    const { versions } = done as unknown as { versions: { id: string }[] };
    const each = await Promise.all(versions.map(({ id }) => doing({ do: 'version', id })));
    return each.map((v) => (v as unknown as { deck: { slides: { name: string }[] } }).deck.slides[0].name);
  };
  const save = (name: string) => doing({ do: 'save', from: read().hash, deck: deck(name), notes: {} });
  assert.deepEqual(await names(), ['Cover']);
  clock += 60_000;
  await save('Second');
  assert.deepEqual(await names(), ['Cover']);
  clock += 10 * 60_000;
  await save('Third');
  assert.deepEqual(await names(), ['Second', 'Cover']);
  clock += 1;
  await doing({ do: 'keep' });
  clock += 1;
  await doing({ do: 'keep' });
  assert.deepEqual(await names(), ['Third', 'Second', 'Cover']);
  assert.match(error(await doing({ do: 'version', id: '../../x' })), /no longer kept/);
});

test('how the person has the editor is kept for every project, and never in the deck', async () => {
  const { hash, view } = read();
  assert.deepEqual(view, {});
  assert.ok((await doing({ do: 'view', grid: false })).ok);
  assert.ok((await doing({ do: 'view', panel: 320 })).ok);
  assert.deepEqual(read().view, { grid: false, panel: 320 });
  assert.equal(read().hash, hash);
  const other = placeOf(join(top, 'other'), top);
  mkdirSync(join(other.root, 'prototypes', 'pitch'), { recursive: true });
  writeFileSync(join(other.root, 'prototypes', 'pitch', 'deck.json'), JSON.stringify(deck('Cover')));
  assert.deepEqual(deckRead(other, 'pitch')?.view, { grid: false, panel: 320 });
});

test('media is copied under a plain name, once for one file, and only what a slide can show', async () => {
  const file = (name: string, text: string) => {
    writeFileSync(join(top, name), text);
    return join(top, name);
  };
  const tour = file('Tour (final).MP4', 'one');
  assert.deepEqual(await doing({ do: 'media', files: [tour, tour] }), {
    ok: true,
    names: ['tour-final.mp4', 'tour-final.mp4'],
  });
  mkdirSync(join(top, 'b'));
  const other = file('b/tour final.mp4', 'two');
  assert.deepEqual(await doing({ do: 'media', files: [other] }), { ok: true, names: ['tour-final-2.mp4'] });
  assert.match(error(await doing({ do: 'media', files: [tour, file('take.mov', '')] })), /take\.mov is not/);
  assert.deepEqual(read().media, ['tour-final-2.mp4', 'tour-final.mp4']);
});

test('a copy is a deck of its own, and one removed can be taken back', async () => {
  assert.deepEqual(await doing({ do: 'duplicate' }), { ok: true, prototype: 'pitch-copy' });
  const readme = readFileSync(at('pitch-copy/README.md'), 'utf8');
  assert.match(readme, /title: Pitch copy\nkind: alternate/);
  assert.match(readme, /# Pitch copy\n\nAt `\/pitch-copy\/#\/cover`/);
  assert.deepEqual(await doing({ do: 'duplicate' }), { ok: true, prototype: 'pitch-copy-2' });
  const gone = await doing({ do: 'remove' }, 'pitch-copy-2');
  assert.ok(gone.ok && existsSync(join(String(gone.kept), 'deck.json')));
  assert.deepEqual(readdirSync(join(place.root, 'prototypes')), ['list', 'pitch', 'pitch-copy']);
  assert.ok((await doing({ do: 'rename', title: ' Board talk ' })).ok);
  assert.equal(read().title, 'Board talk');
  assert.match(error(await doing({ do: 'rename', title: '' })), /cannot be a title/);
});

test('only what the editor asks is read as something to do', () => {
  const ask = (body: object) => readDo(JSON.stringify(body));
  assert.ok(ask({ do: 'versions', prototype: 'pitch' }));
  assert.ok(ask({ do: 'review', prototype: 'pitch', request: { op: 'me' } }));
  for (const body of [
    { do: 'versions' },
    { do: 'versions', prototype: '../x' },
    { do: 'constructor', prototype: 'pitch' },
    { do: 'media', prototype: 'pitch', files: [] },
    { do: 'save', prototype: 'pitch', from: 'x', notes: { a: 1 } },
    { do: 'view', prototype: 'pitch', panel: '320px' },
    { do: 'review', prototype: 'pitch', request: 'me' },
  ])
    assert.equal(ask(body), null, JSON.stringify(body));
  assert.equal(readDo('{'), null);
});

test('a deck says whether its project is in a studio', () => {
  assert.equal(read().studio, false);
  mkdirSync(join(place.root, '.design-hub'), { recursive: true });
  writeFileSync(join(place.root, '.design-hub', 'studio.json'), '{}');
  assert.equal(read().studio, true);
});

test('the comments on a deck are asked for as one request of the review panel', async () => {
  const ran: string[][] = [];
  const run = async (_root: string, args: string[]): Promise<DeckDone> => {
    ran.push(args);
    return { ok: true };
  };
  const request = { op: 'comment.reply', prototype: 'pitch', thread: 'c1', body: '--as "is"' };
  await doDeck({ ...place, run }, { prototype: 'pitch', do: 'review', request });
  const [[name, sent]] = ran;
  assert.equal(name, 'review');
  assert.deepEqual(JSON.parse(sent.replace('--request=', '')), request);
});

test('a changed file names its deck, and any other file none', () => {
  const of = (file: string) => deckOfFile('/p', `/p/prototypes/${file}`);
  assert.equal(of('pitch/deck.json'), 'pitch');
  assert.equal(of('pitch/media/a.png'), 'pitch');
  assert.equal(of('pitch/README.md'), null);
});

test('publishing sets who sees it, then shares, and never over another person’s work it cannot check for', async () => {
  put('talk/README.md', '---\ntitle: Talk\n---\n');
  put('talk/deck.json', JSON.stringify(deck('Cover')));
  const ran: [string[], Record<string, string>?][] = [];
  let studio: object = { repo: false, shared: null };
  const run: DeckPlace['run'] = async (_root, args, env) => {
    ran.push(env && Object.keys(env).length ? [args, env] : [args]);
    return { ok: true, ...studio };
  };
  const ask = { do: 'share', prototype: 'talk', for: 'password', password: 'open sesame' } as const;
  assert.ok((await doDeck({ ...place, run }, ask)).ok);
  assert.deepEqual(ran, [
    [['audience', 'talk']],
    // The password is in the environment, where no other program reads it.
    [['audience', 'talk', '--for', 'password'], { DESIGN_HUB_PASSWORD: 'open sesame' }],
    [['share']],
    [['audience', 'talk']],
  ]);

  studio = { repo: false, shared: { by: 'Mo', at: '2030-01-01T00:00:00.000Z', mine: false } };
  ran.length = 0;
  assert.match(error(await doDeck({ ...place, run }, ask)), /^Mo shared this project last/);
  assert.equal(ran.length, 1);
  // With a repo recorded, `share` checks the copy itself.
  studio = { ...studio, repo: true };
  assert.ok((await doDeck({ ...place, run }, ask)).ok);
  assert.equal(readDo(JSON.stringify({ ...ask, for: 'everyone' })), null);
  assert.equal(readDo(JSON.stringify({ ...ask, for: undefined })), null);
});
