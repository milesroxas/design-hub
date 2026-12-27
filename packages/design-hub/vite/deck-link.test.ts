/// <reference types="node" />
// A real build of one presentation for its own link, read file by file: it
// holds the deck and the prototypes on its slides, and nothing else.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { buildDeckLink, linkedDeck } from './deck-link.ts';

const root = mkdtempSync(join(tmpdir(), 'hub-deck-link-'));
after(() => rmSync(root, { recursive: true, force: true }));

const place = { x: 0, y: 0, width: 400, height: 300 };
const SLIDES = [
  {
    id: 'cover',
    name: 'Cover',
    elements: [
      { id: 'title', type: 'text', text: 'SHOWN-WORDS', style: 'title', ...place },
      { id: 'shot', type: 'image', src: 'shown.png', alt: 'A shot', ...place },
      { id: 'live', type: 'prototype', prototype: 'shown-proto', title: 'Live', ...place },
    ],
  },
];
const readme = (title: string) => `---\ntitle: ${title}\n---\n`;
const page = (words: string) => `export default function P() { return '${words}'; }\n`;
const FILES: Record<string, string> = {
  'kit/tokens.css': ':root { --paper: #fff; }\n',
  'prototypes/pitch/README.md': readme('The pitch'),
  'prototypes/pitch/index.tsx': `import { Deck } from '@kit/Deck';
import deck from './deck.json';
const media = import.meta.glob<string>('./media/*', { eager: true, query: '?url', import: 'default' });
export default () => <Deck deck={deck} media={media} />;
`,
  'prototypes/pitch/deck.json': JSON.stringify({ format: 'slide', slides: SLIDES }),
  'prototypes/pitch/notes.json': JSON.stringify({ cover: 'NOTE-WORDS' }),
  'prototypes/pitch/media/shown.png': 'SHOWN-PICTURE',
  'prototypes/pitch/media/spare.png': 'SPARE-PICTURE',
  'prototypes/shown-proto/README.md': readme('Shown'),
  'prototypes/shown-proto/index.tsx': page('SHOWN-PROTO-WORDS'),
  'prototypes/secret-proto/README.md': readme('Secret'),
  'prototypes/secret-proto/index.tsx': page('SECRET-PROTO-WORDS'),
};
for (const [path, text] of Object.entries(FILES)) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

test('a presentation’s link holds its slides, their media and their prototypes, and nothing else of the project', async () => {
  const outDir = join(root, 'out');
  const token = 'a'.repeat(22);
  assert.equal(await buildDeckLink({ root, slug: 'pitch', token, outDir }), true);
  const built = readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'));
  const all = built.join('\n');
  for (const words of ['SHOWN-WORDS', 'SHOWN-PICTURE', 'SHOWN-PROTO-WORDS', 'The pitch'])
    assert.ok(all.includes(words), words);
  for (const words of ['NOTE-WORDS', 'SPARE-PICTURE', 'SECRET-PROTO-WORDS', 'secret-proto', root])
    assert.ok(!all.includes(words), words);
  // Every file it asks for is below the link, where the gate asks for no sign-in.
  assert.match(readFileSync(join(outDir, 'index.html'), 'utf8'), new RegExp(`src="/_deck/${token}/assets/`));
});

test('a presentation the project no longer has, or cannot read, is not built', async () => {
  assert.equal(linkedDeck(root, 'gone'), null);
  assert.equal(linkedDeck(root, 'shown-proto'), null);
  writeFileSync(join(root, 'prototypes', 'pitch', 'deck.json'), '{"format":"slide","slides":[]}');
  assert.equal(linkedDeck(root, 'pitch'), null);
});
