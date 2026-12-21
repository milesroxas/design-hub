/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Edit } from '../core/desktop.ts';
import { EditRefused, pathOfWords, rulesOf, stamped, withDeclaration, withText } from './source.ts';

const rules = (css: string, sheets: Record<string, string> = {}) =>
  rulesOf(css, {
    file: 'kit/a.css',
    own: true,
    read: (path) => (sheets[path] === undefined ? null : { css: sheets[path], file: `kit/${path.slice(2)}` }),
  });
const css = (more: Partial<Extract<Edit, { kind: 'css' }>>) =>
  ({
    kind: 'css',
    file: 'kit/a.css',
    line: 1,
    column: 1,
    selector: '.a',
    prop: 'padding',
    from: '4px',
    to: '8px',
    ...more,
  }) as Extract<Edit, { kind: 'css' }>;

test('host elements say where they were written, components do not, and no line moves', () => {
  const code = [
    'type Box<T> = { v: T };',
    'export const A = () => (',
    '  <Card title="x">',
    '    <h3 className="t">{1 < 2 ? <b /> : null}</h3>',
    '    <Foo.Bar /><svg:a />',
    '  </Card>',
    ');',
  ].join('\n');
  const out = stamped(code, 'prototypes/a/index.tsx') ?? '';
  assert.match(out, /<h3 data-dh-src="prototypes\/a\/index\.tsx:4:5" className="t">/);
  assert.match(out, /<b data-dh-src="prototypes\/a\/index\.tsx:4:32" \/>/);
  assert.match(out, /<Card title="x">/);
  assert.match(out, /<Foo\.Bar \/><svg:a \/>/);
  assert.equal(out.split('\n').length, code.split('\n').length);
  assert.equal(stamped('export const a = 1;', 'a.tsx'), null);
  assert.equal(stamped('export const a = <div', 'a.tsx'), null, 'Vite says what is wrong with it');
});

test('a sheet reads as its rules in order: imports in place, nesting resolved, conditions kept', () => {
  const read = rules(
    [
      "@import './b.css';",
      "@import url('./c.css') layer(base) print;",
      "@import 'https://example.com/x.css';",
      '.a { padding: 4px; &:hover { color: red; } .b { gap: 1px !important }',
      '  @media (width > 1px) { color: blue; } }',
      '@media (max-width: 640px) { .a, .c { padding: 0 } }',
      '@keyframes k { from { opacity: 0 } }',
      '.empty {}',
    ].join('\n'),
    { './b.css': '.b { margin: 0 }', './c.css': '.c { margin: 0 }' },
  );
  assert.deepEqual(
    read.map((r) => [r.file, r.line, r.selector, r.match, r.conditions.map((c) => `${c.kind} ${c.params}`)]),
    [
      ['kit/b.css', 1, '.b', '.b', []],
      ['kit/c.css', 1, '.c', '.c', ['layer base', 'media print']],
      ['kit/a.css', 4, '.a', '.a', []],
      ['kit/a.css', 4, '&:hover', ':is(.a):hover', []],
      ['kit/a.css', 4, '.b', ':is(.a) .b', []],
      ['kit/a.css', 5, '@media (width > 1px)', '.a', ['media (width > 1px)']],
      ['kit/a.css', 6, '.a, .c', '.a, .c', ['media (max-width: 640px)']],
    ],
  );
  assert.deepEqual(read[4].decls, [{ prop: 'gap', value: '1px', important: true }]);
});

test('a CSS edit changes one value of one rule and no other byte', () => {
  const source =
    '\uFEFF/* 4px */\r\n.a { padding: 4px; }\r\n.a  {\r\n\tpadding : 4px /* why */ !important;\r\n\tcolor: red\r\n}\r\n.b { padding: 4px; }';
  assert.equal(
    withDeclaration(source, css({ line: 3, to: 'var(--space-5)' })),
    source.replace('padding : 4px', 'padding : var(--space-5)'),
  );
  assert.equal(
    withDeclaration(source, css({ line: 2, prop: 'gap', from: null })),
    source.replace('.a { padding: 4px; }', '.a { padding: 4px; gap: 8px; }'),
  );
  const tokens = ':root { --a: #fff; --b: #fff; }';
  assert.equal(
    withDeclaration(tokens, css({ selector: ':root', prop: '--b', from: '#fff', to: '#000' })),
    ':root { --a: #fff; --b: #000; }',
  );
  // The declarations of an @media nested in a rule.
  const inner = '.a { @media print { padding: 4px } }';
  assert.equal(
    withDeclaration(inner, css({ column: 6, selector: '@media print' })),
    inner.replace('4px', '8px'),
  );
});

test('a CSS edit is refused when the file moved on, or the value is more than one value', () => {
  const source = '.a { padding: 4px; }\n.b { padding: 4px; }';
  const refused = (edit: Partial<Extract<Edit, { kind: 'css' }>>) =>
    assert.throws(() => withDeclaration(source, css(edit)), EditRefused, JSON.stringify(edit));
  refused({ line: 2 });
  refused({ column: 3 });
  refused({ from: '5px' });
  refused({ from: null });
  refused({ prop: 'gap', from: '4px' });
  for (const to of [
    '',
    ' 8px',
    '8px; color: red',
    '8px } .x { color: red',
    '8px !important',
    '8px\n9px',
    '8px /*',
    '"8px',
    'url(',
  ])
    refused({ to });
  for (const prop of ['', 'Padding', 'a b', 'padding:x', '--']) refused({ prop, from: null });
});

const FIXTURES = `{
  "real": [
    { "id": "1", "name": "Spring \\"launch\\"", "tags": ["a", "b"], "n": 1.5 },
    { "id": "2", "name": "Autumn", "tags": [], "cover": null }
  ],
  "missing": [{ "id": "m1", "name": "b" }]
}
`;

test('words are found in the fixtures only when one text holds them', () => {
  assert.deepEqual(pathOfWords(FIXTURES, 'Spring "launch"'), ['real', 0, 'name']);
  assert.deepEqual(pathOfWords(FIXTURES, 'Autumn'), ['real', 1, 'name']);
  assert.equal(pathOfWords(FIXTURES, 'b'), null, 'a tag and a name');
  assert.equal(pathOfWords(FIXTURES, 'name'), null, 'a key is no text');
  assert.throws(() => pathOfWords('{', 'x'));
});

test('a fixture edit changes one text and no other byte, and is refused when it moved on', () => {
  const edit = (more: Partial<Extract<Edit, { kind: 'fixture' }>>) =>
    withText(FIXTURES, {
      kind: 'fixture',
      file: 'prototypes/a/fixtures.json',
      path: ['real', 0, 'tags', 1],
      from: 'b',
      to: 'c\n"d"',
      ...more,
    });
  assert.equal(edit({}), FIXTURES.replace('"a", "b"', '"a", "c\\n\\"d\\""'));
  assert.throws(() => edit({ from: 'x' }), EditRefused);
  assert.throws(() => edit({ path: ['real', 7, 'name'] }), EditRefused);
  assert.throws(() => edit({ path: ['real'] }), EditRefused);
});
