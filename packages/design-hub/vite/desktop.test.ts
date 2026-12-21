/// <reference types="node" />
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { DESKTOP_API, DESKTOP_PATH, desktopAnswer, type Edit } from '../core/desktop.ts';
import { isProjectSlug } from '../core/prototype.ts';
import { PACKAGE } from '../server/paths.ts';
import { applyEdits, desktop, isApp, readEdits, sheetOf, wordsOf, writable } from './desktop.ts';
import { EditRefused } from './source.ts';

const top = realpathSync(mkdtempSync(join(tmpdir(), 'hub-desktop-')));
const root = join(top, 'project');
after(() => rmSync(top, { recursive: true, force: true }));
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
const text = (path: string) => readFileSync(join(root, path), 'utf8');
const TOKENS = ':root { --space-5: 20px; }\n';
const STYLES = "@import './more.css';\n.a { padding: 4px; }\n";
const FIXTURES = '{ "real": [{ "name": "Spring" }] }\n';
put('kit/tokens.css', TOKENS);
put('docs/x.css', '.a { padding: 4px; }');
put('prototypes/one/styles.css', STYLES);
put('prototypes/one/more.css', '.b { margin: 0; }');
put('prototypes/one/fixtures.json', FIXTURES);
put('prototypes/one/node_modules/lib/x.css', '.a { padding: 4px; }');
writeFileSync(join(top, 'outside.css'), '.a { padding: 4px; }');
symlinkSync(join(top, 'outside.css'), join(root, 'prototypes/one/link.css'));

const padding = (more: Partial<Extract<Edit, { kind: 'css' }>> = {}): Edit => ({
  kind: 'css',
  file: 'prototypes/one/styles.css',
  line: 2,
  column: 1,
  selector: '.a',
  prop: 'padding',
  from: '4px',
  to: 'var(--space-5)',
  ...more,
});
const name: Edit = {
  kind: 'fixture',
  file: 'prototypes/one/fixtures.json',
  path: ['real', 0, 'name'],
  from: 'Spring',
  to: 'Autumn',
};

test('the desktop answer names the API number, the version and the folder', () => {
  assert.deepEqual(desktopAnswer('1.2.3', '/work/app'), {
    api: DESKTOP_API,
    version: '1.2.3',
    root: '/work/app',
  });
});

test('the desktop path can never be a prototype, and a build never serves it', () => {
  assert.equal(isProjectSlug(DESKTOP_PATH.split('/')[1]), false);
  assert.equal(desktop('/work/app').apply, 'serve');
});

test('a hand edit writes only a stylesheet or a fixture of the project, on its real path', () => {
  assert.ok(writable(root, 'kit/tokens.css', ['.css']));
  for (const file of [
    '../outside.css',
    join(top, 'outside.css'),
    'prototypes/one/link.css',
    'prototypes/one/node_modules/lib/x.css',
    'prototypes/one/missing.css',
    'docs/x.css',
    'prototypes/one/fixtures.json',
    '',
  ])
    assert.equal(writable(root, file, ['.css']), null, file);
});

test('every edit of a request is written, or none is', () => {
  assert.throws(() => applyEdits(root, [name, padding({ from: '9px' })]), EditRefused);
  assert.throws(() => applyEdits(root, [name, padding({ file: '../outside.css' })]), EditRefused);
  assert.equal(text('prototypes/one/fixtures.json'), FIXTURES);
  const token = padding({
    file: 'kit/tokens.css',
    line: 1,
    selector: ':root',
    prop: '--space-5',
    from: '20px',
    to: '24px',
  });
  const files = applyEdits(root, [padding(), padding({ prop: 'gap', from: null, to: '1px' }), name, token]);
  assert.deepEqual(files, ['prototypes/one/styles.css', 'prototypes/one/fixtures.json', 'kit/tokens.css']);
  assert.equal(
    text('prototypes/one/styles.css'),
    "@import './more.css';\n.a { padding: var(--space-5); gap: 1px; }\n",
  );
  assert.equal(text('prototypes/one/fixtures.json'), FIXTURES.replace('Spring', 'Autumn'));
  assert.equal(text('kit/tokens.css'), TOKENS.replace('20px', '24px'));
});

test('a declaration added to one rule moves no other rule of the same request', () => {
  put('prototypes/one/two.css', '.a {\n  gap: 1px;\n}\n.b {\n  gap: 1px;\n}\n');
  const at = { file: 'prototypes/one/two.css', to: '2px' };
  applyEdits(root, [
    padding({ ...at, line: 1, prop: 'margin', from: null }),
    padding({ ...at, line: 4, selector: '.b', prop: 'gap', from: '1px' }),
  ]);
  assert.equal(
    text('prototypes/one/two.css'),
    '.a {\n  gap: 1px;\n  margin: 2px;\n}\n.b {\n  gap: 2px;\n}\n',
  );
});

test('a request that is no list of edits is refused whole', () => {
  const read = (edits: unknown) => readEdits(JSON.stringify({ edits }));
  assert.deepEqual(read([padding(), name]), [padding(), name]);
  assert.equal(readEdits('{'), null);
  assert.equal(readEdits('null'), null);
  for (const edits of [
    undefined,
    [],
    [null],
    [{ ...padding(), kind: 'tsx' }],
    [{ ...padding(), line: 0 }],
    [{ ...padding(), line: '2' }],
    [{ ...padding(), to: 5 }],
    [padding(), { ...name, path: 'real' }],
    [{ ...name, path: [null] }],
    Array(51).fill(name),
  ])
    assert.equal(read(edits), null, JSON.stringify(edits)?.slice(0, 90));
});

test('only the app writes: its token, and never a web page that has it', () => {
  assert.equal(isApp({ authorization: 'Bearer abc' }, 'abc'), true);
  assert.equal(isApp({ authorization: 'Bearer abc', origin: 'http://localhost:3099' }, 'abc'), false);
  assert.equal(isApp({ authorization: 'Bearer abd' }, 'abc'), false);
  assert.equal(isApp({}, 'abc'), false);
  assert.equal(isApp({ authorization: 'Bearer null' }, null), false);
  assert.equal(isApp({ authorization: 'Bearer ' }, ''), false);
});

test("a sheet is read from the project or this package, and says which is the project's", () => {
  const own = sheetOf(root, join(root, 'prototypes/one/styles.css'));
  assert.deepEqual(
    own?.map((r) => [r.file, r.own]),
    [
      ['prototypes/one/more.css', true],
      ['prototypes/one/styles.css', true],
    ],
  );
  const kit = sheetOf(root, join(PACKAGE, 'kit', 'dials.css'));
  assert.ok(kit && kit.length > 0 && kit.every((r) => !r.own));
  assert.equal(kit[0].file, '@milesroxas/design-hub/kit/dials.css');
  for (const file of [join(top, 'outside.css'), 'prototypes/one/fixtures.json', '/etc/hosts', 'nothing.css'])
    assert.equal(sheetOf(root, file), null, file);
});

test("words are found in the prototype's own fixtures", () => {
  assert.deepEqual(wordsOf(root, 'one', 'Autumn'), {
    file: 'prototypes/one/fixtures.json',
    path: ['real', 0, 'name'],
  });
  assert.equal(wordsOf(root, 'one', 'Nowhere'), null);
  assert.equal(wordsOf(root, 'two', 'Autumn'), null);
  assert.equal(wordsOf(root, '../one', 'Autumn'), null);
});
