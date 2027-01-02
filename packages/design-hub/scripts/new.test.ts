import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DECK_FORMATS, readDeck } from '../core/deck.ts';
import { TEMPLATES } from '../server/paths.ts';
import { composerFlags, DECKS, kindFor, main, templateFor } from './new.ts';

const none = () => undefined;
const has = () => 'list-v1';

test('an exploration needs nothing', () => {
  assert.equal(kindFor({ sprint: false, alternate: false }, '', none), 'exploration');
});

test('a sprint needs a feature without a primary; an alternate needs one with it', () => {
  assert.equal(kindFor({ sprint: true, alternate: false }, 'list', none), 'sprint');
  assert.throws(
    () => kindFor({ sprint: true, alternate: false }, 'list', has),
    /already has its primary prototype, list-v1/,
  );
  assert.equal(kindFor({ sprint: false, alternate: true }, 'list', has), 'alternate');
  assert.throws(() => kindFor({ sprint: false, alternate: true }, 'list', none), /no primary prototype yet/);
});

test('a tool needs no feature and no primary', () => {
  assert.equal(kindFor({ sprint: false, alternate: false, tool: true }, '', none), 'tool');
});

test('refuses two kinds at once, and a kind without its feature', () => {
  assert.throws(() => kindFor({ sprint: true, alternate: true }, 'list', none), /Pick one/);
  assert.throws(() => kindFor({ sprint: false, alternate: true, tool: true }, 'list', has), /Pick one/);
  assert.throws(() => kindFor({ sprint: true, alternate: false }, '', none), /names its feature/);
});

test("--app picks the track's shell; a project without tracks keeps the product shell", () => {
  assert.equal(templateFor('website', true), 'site');
  assert.equal(templateFor('product', true), 'app');
  assert.equal(templateFor('', true), 'app');
  assert.equal(templateFor('website', false), 'space');
  assert.equal(templateFor('brand', false), 'brand');
  assert.equal(templateFor('brand', true), 'brand');
});

test('refuses a slug the hub owns, before anything is written', () => {
  for (const slug of ['guide', 'api', 'assets', 'invite'])
    assert.throws(
      () => main({ positionals: [slug], flags: {} } as never),
      /the hub's own path \(invite, api, _gate, _p, _deck, assets, guide, index\.html, favicon\.svg\)/,
    );
  assert.throws(() => main({ positionals: ['_p'], flags: {} } as never), /kebab-case/);
});

test('every deck template holds a deck with no problem, and a note for each of its slides', () => {
  for (const [name, format] of [
    ...DECKS.flatMap((deck) => [[deck, 'slide'] as const, [deck, 'rich'] as const]),
    ['letter', 'letter'] as const,
  ]) {
    assert.ok(DECK_FORMATS.includes(format));
    const json = (file: string) =>
      JSON.parse(readFileSync(join(TEMPLATES, 'decks', name, file), 'utf8').replace('{{format}}', format));
    const read = readDeck(json('deck.json'));
    assert.ok('deck' in read, JSON.stringify(read));
    assert.deepEqual(
      Object.keys(json('notes.json')),
      read.deck.slides.map((slide) => slide.id),
      name,
    );
  }
});

test('a deck takes neither a shell nor the tool kind', () => {
  for (const other of ['app', 'tool'])
    assert.throws(
      () =>
        main({ positionals: ['pitch'], flags: { deck: 'client', track: 'brand', [other]: true } } as never),
      /--deck takes neither/,
    );
});

test('a format needs a deck, and the client presentation is not one for paper', () => {
  const run = (flags: object) => () =>
    main({ positionals: ['pitch'], flags: { track: 'brand', ...flags } } as never);
  assert.throws(run({ format: 'rich' }), /add --deck/);
  assert.throws(run({ deck: 'client', format: 'letter' }), /not for paper/);
});

test('a composer is a tool on its own, for a website on this computer', () => {
  const flags = { composer: true, canvas: 'http://localhost:3000/compose' } as never;
  assert.equal(composerFlags(flags).tool, true);
  const off = { composer: false, canvas: 'https://example.com' } as never;
  assert.equal(composerFlags(off), off);
  const given = (more: object) => () => composerFlags(Object.assign({}, flags, more) as never);
  assert.throws(given({ app: true }), /stands on its own/);
  assert.throws(given({ deck: 'client' }), /stands on its own/);
  for (const canvas of ['https://example.com/compose', 'compose', 'file:///compose'])
    assert.throws(given({ canvas }), /on this computer/);
});
