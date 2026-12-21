import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffOf, LINES_MOST, lineDiff, tally } from './diff.ts';

const show = (lines: { sign: string; text: string }[]) => lines.map((l) => l.sign + l.text);

test('a changed line is one out and one in, with the lines around it kept', () => {
  const lines = lineDiff('.card {\n  padding: 16px;\n}', '.card {\n  padding: 20px;\n}');
  assert.deepEqual(show(lines), [' .card {', '-  padding: 16px;', '+  padding: 20px;', ' }']);
  assert.deepEqual(tally(lines), { added: 1, removed: 1 });
});

test('an added and a removed line', () => {
  assert.deepEqual(show(lineDiff('a\nb', 'a\nx\nb')), [' a', '+x', ' b']);
  assert.deepEqual(show(lineDiff('a\nx\nb', 'a\nb')), [' a', '-x', ' b']);
  assert.deepEqual(show(lineDiff('', 'a')), ['+a']);
  assert.deepEqual(show(lineDiff('a', '')), ['-a']);
});

test('an edit, a write and several edits each give a diff; any other tool gives none', () => {
  const edit = diffOf('Edit', { file_path: '/p/a.css', old_string: 'a', new_string: 'b' });
  assert.deepEqual(edit && show(edit.lines), ['-a', '+b']);
  assert.equal(edit?.file, '/p/a.css');
  const write = diffOf('Write', { file_path: '/p/new.ts', content: 'one\ntwo' });
  assert.deepEqual(write && show(write.lines), ['+one', '+two']);
  const many = diffOf('MultiEdit', {
    file_path: '/p/a.css',
    edits: [
      { old_string: 'a', new_string: 'b' },
      { old_string: 'c', new_string: 'd' },
    ],
  });
  assert.deepEqual(many && show(many.lines), ['-a', '+b', ' ⋯', '-c', '+d']);
  assert.equal(diffOf('Bash', { command: 'ls' }), null);
  assert.equal(diffOf('Edit', null), null);
  assert.equal(diffOf('Edit', { file_path: '', old_string: 'a', new_string: 'b' }), null);
});

test('a long diff is cut, and says so', () => {
  const content = Array.from({ length: LINES_MOST + 5 }, (_, n) => `line ${n}`).join('\n');
  const write = diffOf('Write', { file_path: '/p/long.txt', content });
  assert.equal(write?.lines.length, LINES_MOST);
  assert.equal(write?.cut, true);
});
