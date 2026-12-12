import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyLinks, ON_CLIPBOARD, writeClipboard } from './links.ts';

const link = 'https://acme.example.com/invite/AbC_12-x';

test('moves every sign-in link to the clipboard and says where it went', () => {
  const taken: string[] = [];
  const out = copyLinks(
    {
      person: { id: 'p1', name: 'Rae' },
      link,
      links: { client: link },
      next: `Send ${link} to Rae.`,
      notice: 'A local one: /invite/local_9',
    },
    (text) => taken.push(text) > 0,
  );
  assert.deepEqual(taken, [`${link}\n/invite/local_9`]);
  assert.deepEqual(out, {
    person: { id: 'p1', name: 'Rae' },
    link: ON_CLIPBOARD,
    links: { client: ON_CLIPBOARD },
    next: `Send ${ON_CLIPBOARD} to Rae.`,
    notice: `A local one: ${ON_CLIPBOARD}`,
    copied: true,
  });
  assert.ok(!JSON.stringify(out).includes('/invite/'));
});

test('an answer with no link is left as it is, and the clipboard untouched', () => {
  let called = false;
  const result = { people: [{ id: 'p1', name: 'Rae' }], list: ['a'] };
  assert.equal(
    copyLinks(result, () => {
      called = true;
      return true;
    }),
    result,
  );
  assert.equal(called, false);
});

test('with no clipboard the link stays printed, so it is never lost', () => {
  const out = copyLinks({ link }, () => false) as Record<string, unknown>;
  assert.equal(out.link, link);
  assert.equal(out.copied, false);
  assert.match(String(out.copyError), /no clipboard/);
});

test('writeClipboard tries each tool the platform has, in order', () => {
  const tried: string[] = [];
  const exec = (command: string, args: string[], input: string) => {
    tried.push(`${command} ${args.join(' ')}`.trim());
    assert.equal(input, 'x');
    if (command !== 'xclip') throw new Error('missing');
  };
  assert.equal(writeClipboard('x', 'linux', exec), true);
  assert.deepEqual(tried, ['wl-copy', 'xclip -selection clipboard']);
  assert.equal(
    writeClipboard('x', 'darwin', () => {}),
    true,
  );
  assert.equal(
    writeClipboard('x', 'darwin', () => {
      throw new Error('no pbcopy');
    }),
    false,
  );
  assert.equal(writeClipboard('x', 'plan9', exec), false);
});
