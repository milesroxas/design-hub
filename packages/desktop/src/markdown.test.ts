import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from './markdown.ts';

test('markdown becomes HTML', () => {
  assert.match(render('**Done.** See `Card.css`.'), /<strong>Done\.<\/strong> See <code>Card\.css<\/code>/);
});

test('raw HTML in an answer is shown as text, never run', () => {
  const html = render('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>');
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;script&gt;/);
});

test('a link goes to a web page or nowhere', () => {
  assert.match(render('[docs](https://example.com/a)'), /<a href="https:\/\/example\.com\/a">docs<\/a>/);
  const bad = render('[x](javascript:alert(1)) and ![pic](https://example.com/p.png)');
  assert.doesNotMatch(bad, /<a |<img|javascript:/);
});
