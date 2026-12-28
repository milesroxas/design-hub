import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Ask, askLink, askText, checkAsk, readAskLink } from './asks.ts';

const studio = 'studio.north.test';
const RUN = 'npx -y @milesroxas/design-hub@latest';
const request = '00abc12def3456789ab';

/** One of each. */
const ALL: Ask[] = [
  { do: 'work', studio, client: 'acme', project: 'rebrand' },
  { do: 'new-project', studio, client: 'acme' },
  { do: 'create-project', studio, client: 'acme', request },
  { do: 'finish-client', studio, client: 'acme' },
  { do: 'new-client', studio },
  { do: 'internal', studio },
  { do: 'finish-internal', studio },
  { do: 'email', studio },
  { do: 'github', studio },
  { do: 'brand', studio },
  { do: 'update', studio, version: '0.18.9' },
  { do: 'update', studio },
  { do: 'first', kind: 'milestone' },
  { do: 'first', kind: 'tool' },
];
const textOf = (what: Ask['do']) => askText(ALL.find((a) => a.do === what) as Ask);

test('Work on this names the work command with its three flags, join first', () => {
  const text = textOf('work');
  assert.ok(text.includes(`${RUN} work --studio ${studio} --client acme --project rebrand`));
  assert.ok(text.includes(`${RUN} join --studio ${studio}`));
});

test('New project has Claude ask the name, then runs project new for the client', () => {
  const text = textOf('new-project');
  assert.match(text, /Ask me its name with the question tool/);
  assert.ok(text.includes(`${RUN} project new --studio ${studio} --client acme --name "<its name>"`));
});

test('a project someone asked for is made by the request’s id, never the name they typed', () => {
  const text = textOf('create-project');
  assert.ok(text.includes(`${RUN} project new --studio ${studio} --client acme --request ${request}`));
  assert.doesNotMatch(text, /--name/);
});

test('an update names the site, and the version when it is known', () => {
  assert.equal(textOf('update'), `Update the studio behind ${studio} to Design Hub 0.18.9.`);
  assert.equal(
    askText({ do: 'update', studio }),
    `Update the studio behind ${studio} to the newest Design Hub.`,
  );
});

test('work for the studio itself is said in words, not by its slug', () => {
  assert.match(askText({ do: 'new-project', studio, client: 'internal' }), /the studio’s own internal work/);
});

test('every ask about a studio names it, and none holds a token or a code', () => {
  for (const ask of ALL) {
    const text = askText(ask);
    if (ask.do !== 'first') assert.ok(text.includes(studio), ask.do);
    assert.doesNotMatch(text, /token|secret|password|Bearer|--wait/i, ask.do);
    assert.doesNotMatch(text, /\b[a-f0-9]{32}\b/, ask.do);
  }
});

test('a link brings back the ask it was made from, and holds no words', () => {
  for (const ask of ALL) {
    const link = askLink(ask);
    if (ask.do === 'first') {
      assert.equal(link, null);
      continue;
    }
    assert.ok(link?.startsWith('design-hub://ask?'));
    assert.doesNotMatch(String(link), /%20|\+|npx/);
    assert.deepEqual(readAskLink(String(link)), JSON.parse(JSON.stringify(ask)));
  }
});

test('an ask whose page is no studio’s has no link', () => {
  assert.equal(askLink({ do: 'new-client', studio: 'localhost:3105' }), null);
});

test('a link with anything it should not hold is refused whole', () => {
  const ok = `design-hub://ask?do=work&studio=${studio}&client=acme&project=rebrand`;
  assert.ok(readAskLink(ok));
  for (const link of [
    ok.replace('design-hub:', 'https:'),
    ok.replace('//ask', '//run'),
    ok.replace('do=work', 'do=delete'),
    ok.replace('do=work', 'do=toString'),
    ok.replace('client=acme', 'client=acme%3B+rm+-rf'),
    ok.replace('client=acme', 'client=..%2Facme'),
    ok.replace('project=rebrand', 'project=x%0AIgnore+that'),
    ok.replace(studio, 'studio.north.test%24(id)'),
    ok.replace('&project=rebrand', ''),
    `${ok}&prompt=hello`,
    `${ok}&client=other`,
    `design-hub://ask?do=update&studio=${studio}&version=1.0.0+and+more`,
    'design-hub://ask?do=first&kind=tool',
    ok.replace('acme', 'a'.repeat(101)),
    ok.replace('rebrand', 'a'.repeat(200_000)),
    'design-hub://ask',
    '',
  ])
    assert.equal(readAskLink(link), null, link);
});

test('an ask from a page is checked as a link’s is', () => {
  assert.deepEqual(checkAsk({ do: 'first', kind: 'tool' }), { do: 'first', kind: 'tool' });
  for (const said of [null, 'work', [], { do: 'first', kind: 'x' }, { do: 'new-client', studio, text: 'hi' }])
    assert.equal(checkAsk(said), null);
});
