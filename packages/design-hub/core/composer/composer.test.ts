import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromDoc, isEditable, toDoc } from './doc.ts';
import { blockMap, cmsData, gapsOf, uploadsOf } from './handoff.ts';
import type { Data } from './paths.ts';
import { freshIds, setPath } from './paths.ts';
import type { ListedField, SiteList } from './protocol.ts';
import { isBlank, type Lex, plainText, toLexical, toMarkdown } from './rich.ts';
import { fileName, keyOf, readComposition } from './saved.ts';
import {
  type Block,
  blankPage,
  fieldProblems,
  isShown,
  newBlock,
  problemsOf,
  siteFrom,
  swap,
} from './site.ts';
import { allBlocks, find, insert, move, nudge, placeFor, type Tree } from './tree.ts';
import { pathOfWords } from './words.ts';

const field = (name: string, kind: ListedField['kind'], more: Partial<ListedField> = {}): ListedField => ({
  name,
  label: name,
  kind,
  ...more,
});
const ALL = ['section', 'text', 'split', 'list'];
const LIST: SiteList = {
  collections: [
    {
      slug: 'pages',
      label: 'Pages',
      title: 'title',
      layout: 'layout',
      fields: [
        field('title', 'text', { req: true }),
        field('hero.media', 'media'),
        field('read', 'text', { virtual: true }),
        field('layout', 'blocks', { types: ALL }),
      ],
    },
  ],
  blocks: [
    {
      slug: 'section',
      label: 'Section',
      group: 'Layout',
      fields: [field('blocks', 'blocks', { types: ['text', 'split', 'list'] })],
    },
    {
      slug: 'text',
      label: 'Text',
      group: 'Copy',
      fields: [field('heading', 'text'), field('body', 'rich'), field('size', 'select', { def: 'm' })],
    },
    {
      slug: 'split',
      label: 'Split',
      group: 'Media',
      fields: [
        field('heading', 'text', { req: true }),
        field('body', 'rich'),
        field('wide', 'check', { def: false }),
        field('media', 'media', { req: true, when: { fields: ['wide'], pass: [[false]] } }),
      ],
    },
    {
      slug: 'list',
      label: 'List',
      group: 'Copy',
      fields: [
        field('rows', 'items', { min: 2, max: 3, fields: [field('title', 'text'), field('media', 'media')] }),
      ],
    },
  ],
};
const site = siteFrom(LIST);
const tree: Tree = { site, collection: LIST.collections[0] };
const text = (id: string, heading: string): Block => ({ ...newBlock(site, 'text'), id, heading });
const section = (id: string, ...blocks: Block[]): Block => ({ id, blockType: 'section', blocks });
const page = (...layout: Block[]): Data => ({ title: 'Home', hero: { media: 7 }, layout });
const order = (data: Data) => allBlocks(tree, data).map((f) => f.block.id);

test('a blank page has a title and no blocks', () => {
  assert.deepEqual(blankPage(tree.collection), { title: 'Untitled', hero: { media: null }, layout: [] });
});

test('a block moves only where the website takes it, and never into itself', () => {
  const data = page(section('s', text('a', 'A'), text('b', 'B')), section('t'), text('c', 'C'));
  assert.deepEqual(order(move(tree, data, 'a', { parent: 's', index: 2 })), ['s', 'b', 'a', 't', 'c']);
  assert.deepEqual(order(move(tree, data, 'c', { parent: 't', index: 0 })), ['s', 'a', 'b', 't', 'c']);
  assert.equal(find(tree, move(tree, data, 'c', { parent: 't', index: 0 }), 'c')?.parent, 't');
  assert.equal(move(tree, data, 's', { parent: 't', index: 0 }), data);
  assert.equal(move(tree, data, 's', { parent: 's', index: 0 }), data);
});

test('one step past the edge of a block goes into the next one that takes it', () => {
  const data = page(section('s', text('a', 'A')), text('c', 'C'), section('t', text('b', 'B')));
  assert.deepEqual(order(nudge(tree, data, 'a', 1)), ['s', 'c', 't', 'a', 'b']);
  assert.deepEqual(order(nudge(tree, data, 'b', -1)), ['s', 'a', 'b', 'c', 't']);
  assert.equal(nudge(tree, data, 's', -1), data);
});

test('a new block goes in the selection, after it, or in the last block that takes it', () => {
  const data = page(section('s', text('a', 'A')), section('t'));
  assert.deepEqual(placeFor(tree, data, 's', 'text'), { parent: 's', index: 1 });
  assert.deepEqual(placeFor(tree, data, 'a', 'text'), { parent: 's', index: 1 });
  assert.deepEqual(placeFor(tree, data, 'a', 'section'), { parent: null, index: 1 });
  assert.deepEqual(placeFor(tree, data, null, 'text'), { parent: 't', index: 0 });
  assert.equal(placeFor(tree, data, null, 'unknown'), null);
});

test('a swap carries the copy over, and brings back what the block between had no place for', () => {
  const split = { ...newBlock(site, 'split'), heading: 'One', body: 'Words', media: 4 };
  const first = swap(site, split, 'text');
  assert.equal(first.block.heading, 'One');
  assert.equal(first.block.body, 'Words');
  assert.equal(first.block.media, undefined);
  const back = swap(site, first.block, 'split', first.parts);
  assert.equal(back.block.media, 4);
  const list = swap(site, split, 'list');
  assert.equal(list.block.rows.length, 2);
  assert.equal(list.block.rows[0].media, 4);
});

test('what is missing is only asked of a field that shows', () => {
  const split = { ...newBlock(site, 'split'), heading: 'One' };
  const media = site.specs.get('split')?.fields.find((f) => f.name === 'media') as ListedField;
  assert.equal(isShown(media, split), true);
  assert.deepEqual(problemsOf(site, split, false), ['media missing']);
  assert.deepEqual(problemsOf(site, { ...split, wide: true }, false), []);
  assert.deepEqual(gapsOf(tree, page(split)), [{ where: 'Split, "One"', what: 'media missing' }]);
});

test('a list is asked for its rows, and its rows for what they need', () => {
  const rows = field('rows', 'items', {
    min: 1,
    max: 2,
    fields: [field('title', 'text', { req: true }), field('links', 'items', { min: 1, fields: [] })],
  });
  const asked = (value: Data[]) => fieldProblems([rows], { rows: value });
  assert.deepEqual(asked([]), ['rows: at least 1']);
  assert.deepEqual(asked([{ title: '', links: [{}] }]), ['title missing in 1 of 1 rows']);
  assert.deepEqual(asked([{ title: 'One' }]), ['links: at least 1']);
  const row = { title: 'One', links: [{}] };
  assert.deepEqual(asked([row, row, row]), ['rows: 2 at most']);
});

test('a list gives its rows to the next list, or its pictures to a block that shows them', () => {
  const list = { ...newBlock(site, 'list'), rows: [{ title: 'One', media: 1 }, { media: 2 }, { title: '' }] };
  const { block, parts } = swap(site, list, 'split');
  assert.equal(block.media, 1);
  assert.deepEqual(parts.medias, [1, 2]);
  assert.deepEqual(
    swap(site, block, 'list', parts).block.rows.map((r: Data) => [r.title, r.media]),
    [
      ['One', 1],
      [null, 2],
    ],
  );
});

test('the CMS gets only what changed, with ids kept and nothing it computes itself', () => {
  const base = { id: 3, _status: 'draft', read: '2 min', ...page(text('a', 'A')) };
  assert.deepEqual(cmsData(tree, base, base), {});
  const renamed = { ...base, title: 'Start', _status: 'published', read: '3 min' };
  assert.deepEqual(cmsData(tree, renamed, base), { title: 'Start' });
  const added = insert(tree, base, { parent: null, index: 1 }, text('b', 'B'));
  assert.deepEqual(
    cmsData(tree, added, base).layout.map((b: Block) => b.id),
    ['a', 'b'],
  );
});

test('a new file goes out by name, and the block map lists it to upload', () => {
  const data = setPath(page(text('a', 'Hello | there')), 'hero.media', { file: 'tour.mp4' });
  assert.deepEqual(uploadsOf(tree, data), ['tour.mp4']);
  assert.deepEqual(cmsData(tree, data, null).hero, { media: 'UPLOAD: tour.mp4' });
  const map = blockMap(tree, data, { take: 'A', id: null, media: () => null });
  assert.match(map, /\| Text \(text\) \| - \| Hello \\\| there \| - \|/);
  assert.match(map, /## Upload first\n\n- tour\.mp4\. Alt: missing/);
});

test('Markdown becomes rich text and comes back the same', () => {
  const source =
    '## Why **now**\n\nA *slanted* [link](https://a.co) and `code`\nnext line\n\n- one\n- two\n\n1. first';
  const rich = toLexical(source, () => 'id');
  assert.equal(toMarkdown(rich), source);
  assert.equal(isEditable(rich), true);
});

test('the editor holds rich text whole, links with their ids and all', () => {
  const rich = toLexical(
    '## Why **now**\n\nA [*slanted* link](https://a.co)\nnext\n\n- one\n\n1. first',
    () => 'id',
  );
  assert.deepEqual(
    fromDoc(toDoc(rich), () => 'new'),
    rich,
  );
  const typed = { type: 'text', text: 'a.co', marks: [{ type: 'link', attrs: { href: 'https://a.co' } }] };
  const made = fromDoc({ content: [{ type: 'paragraph', content: [typed] }] }, () => 'new');
  assert.equal(made?.root.children[0].children?.[0].id, 'new');
});

test('a mark of Markdown someone types is only a letter', () => {
  const words = 'From 2 * 3 * 4, # and `';
  const rich = fromDoc(
    { content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] },
    () => '',
  );
  assert.equal(isEditable(rich), true);
  assert.equal(plainText(rich), words);
});

test('two lines in one item of a list are kept', () => {
  const line = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const item = { type: 'listItem', content: [line('one'), line('two')] };
  const rich = fromDoc({ content: [{ type: 'bulletList', content: [item] }] }, () => '');
  assert.equal(toMarkdown(rich), '- one\ntwo');
});

test('an empty line is no copy', () => {
  assert.equal(
    fromDoc(toDoc(null), () => ''),
    null,
  );
  const empty = { root: { type: 'root', children: [{ type: 'paragraph', children: [] }] } };
  assert.equal(isBlank(empty), true);
  assert.equal(isBlank(toLexical('Words', () => '')), false);
});

test('rich text the editor cannot hold whole is not editable', () => {
  const rich = toLexical('Words', () => 'id') as Lex;
  const centred = { root: { ...rich.root, children: [{ ...rich.root.children[0], format: 'center' }] } };
  assert.equal(isEditable(centred), false);
  const block = { type: 'block', version: 2, fields: { blockType: 'banner' } };
  assert.equal(isEditable({ root: { ...rich.root, children: [block] } }), false);
  const list = toLexical('- one', () => '') as Lex;
  const checks = { root: { ...list.root, children: [{ ...list.root.children[0], listType: 'check' }] } };
  assert.equal(isEditable(checks), false);
  const nested = { ...list.root.children[0], children: [{ type: 'listitem', children: list.root.children }] };
  assert.equal(isEditable({ root: { ...list.root, children: [nested] } }), false);
});

test('clicked words find the field that holds them, the closest element first', () => {
  const fields = site.specs.get('text')?.fields ?? [];
  const block = { ...text('a', 'A heading'), body: 'First one.\n\nA **heading** in the copy' };
  assert.equal(pathOfWords(fields, block, ['A heading']), 'heading');
  assert.equal(pathOfWords(fields, block, ['heading in the copy']), 'body');
  assert.equal(pathOfWords(fields, block, ['not here']), null);
  const list = { ...newBlock(site, 'list'), rows: [{ title: 'One' }, { title: 'Two' }] };
  assert.equal(pathOfWords(site.specs.get('list')?.fields ?? [], list, ['Two']), 'rows.1.title');
});

test('a copied block has ids of its own, and its rich text keeps its own', () => {
  const rich = { root: { type: 'root', id: 'keep' } };
  const copy = freshIds({ id: 'a', rows: [{ id: 'b' }], body: rich });
  assert.notEqual(copy.id, 'a');
  assert.notEqual(copy.rows[0].id, 'b');
  assert.equal(copy.body.root.id, 'keep');
});

test('names a page and its files safely', () => {
  assert.equal(keyOf('workPages', 14, ''), 'work-pages-14');
  assert.equal(keyOf('pages', null, 'a1'), 'pages-new-a1');
  assert.equal(fileName('Tour (final).MP4', new Set()), 'tour-final.mp4');
  assert.equal(fileName('Tour.png', new Set(['tour.png'])), 'tour-2.png');
  assert.equal(fileName('../../.env', new Set()), null);
  assert.equal(fileName('page.html', new Set()), null);
});

test('reads only a whole composition', () => {
  const take = { id: 'a', name: 'Take A', data: {}, base: null };
  const whole = { format: 'composer/1', page: { collection: 'pages', id: 1, title: 'A' }, takes: [take] };
  assert.deepEqual(readComposition(JSON.stringify(whole))?.files, {});
  for (const text of ['', 'null', '{}', JSON.stringify({ ...whole, takes: [] })])
    assert.equal(readComposition(text), null);
});
