// The mailer port and its Resend adapter, on a fake fetch: no test here
// reaches Resend. The answers are those findings (d) recorded.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseMailer, codeMail, inviteMail, senderName } from './mailer.ts';
import { fakeMailer } from './mailers/fake.ts';
import { resendMailer } from './mailers/resend.ts';

const KEY = 're_test_0123456789abcdef';
const FROM = 'Suits & Sandals <signin@mail.example.com>';
const MAIL = codeMail('Suits & Sandals', 'rae@acme.example', '01234567', 'p1-abc');

type Call = { url: string; init: RequestInit };

/** A fetch that answers `respond` and keeps every call. */
function fakeFetch(respond: (call: Call) => Promise<Response> | Response) {
  const calls: Call[] = [];
  const fetcher = ((url: string, init: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return Promise.resolve(respond(call));
  }) as typeof fetch;
  return { calls, fetcher };
}

/** Everything the adapter writes to the log while `run` runs. */
async function logged<T>(run: () => Promise<T>): Promise<{ value: T; lines: string }> {
  const lines: string[] = [];
  const real = console.error;
  console.error = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  try {
    return { value: await run(), lines: lines.join('\n') };
  } finally {
    console.error = real;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('a send is one POST to Resend: the key as a bearer, the idempotency key, the sender, one recipient, text and HTML', async () => {
  const { calls, fetcher } = fakeFetch(() => json(200, { id: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c' }));
  assert.equal(await resendMailer({ key: KEY, from: FROM, fetcher }).send(MAIL), 'sent');
  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.method, 'POST');
  const headers = new Headers(init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
  assert.equal(headers.get('idempotency-key'), MAIL.key);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(init.body)), {
    from: FROM,
    to: ['rae@acme.example'],
    subject: MAIL.subject,
    text: MAIL.text,
    html: MAIL.html,
  });
  assert.ok(init.signal instanceof AbortSignal);
});

test('every answer but a 200 with an id is refused, read by its status; none repeats the key', async () => {
  const answers: [number, unknown][] = [
    [200, {}],
    [200, { id: '' }],
    [400, { message: 'The associated domain with your API key is not verified' }],
    [401, { name: 'validation_error', message: 'API key is invalid' }],
    [403, { message: 'This API key is not authorized to send emails from example.com' }],
    [409, { name: 'invalid_idempotent_request' }],
    [422, { name: 'validation_error', message: 'Invalid `to` field.' }],
    [429, { name: 'daily_quota_exceeded' }],
    [500, { name: 'internal_server_error' }],
    [418, 'never seen'],
  ];
  for (const [status, body] of answers) {
    const { fetcher } = fakeFetch(() => json(status, body));
    const { value, lines } = await logged(() => resendMailer({ key: KEY, from: FROM, fetcher }).send(MAIL));
    assert.equal(value, 'refused', String(status));
    assert.doesNotMatch(lines, new RegExp(KEY), String(status));
  }
  // A 200 that is not JSON at all.
  const { fetcher } = fakeFetch(() => new Response('<html>', { status: 200 }));
  assert.equal(
    (await logged(() => resendMailer({ key: KEY, from: FROM, fetcher }).send(MAIL))).value,
    'refused',
  );
});

test('a network error, or no answer in time, is down; neither throws nor repeats the key', async () => {
  const failing = (() => Promise.reject(new TypeError(`fetch failed for ${KEY}`))) as unknown as typeof fetch;
  const thrown = await logged(() => resendMailer({ key: KEY, from: FROM, fetcher: failing }).send(MAIL));
  assert.equal(thrown.value, 'down');
  assert.doesNotMatch(thrown.lines, new RegExp(KEY));
  // A fetch that never answers, and ignores its signal: the timer still ends the send.
  const hanging = (() => new Promise(() => {})) as unknown as typeof fetch;
  const hung = await logged(() =>
    resendMailer({ key: KEY, from: FROM, fetcher: hanging, timeoutMs: 20 }).send(MAIL),
  );
  assert.equal(hung.value, 'down');
  // A fetch that honours the signal: aborted at the timeout.
  let aborted = false;
  const honouring = ((_: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      });
    })) as unknown as typeof fetch;
  assert.equal(
    (await logged(() => resendMailer({ key: KEY, from: FROM, fetcher: honouring, timeoutMs: 20 }).send(MAIL)))
      .value,
    'down',
  );
  assert.ok(aborted);
});

test('a studio has a mailer only with both a mail key and a sender', () => {
  assert.equal(chooseMailer({}), null);
  assert.equal(chooseMailer({ RESEND_API_KEY: KEY }), null);
  assert.equal(chooseMailer({ MAIL_FROM: FROM }), null);
  assert.equal(chooseMailer({ RESEND_API_KEY: ' ', MAIL_FROM: FROM }), null);
  const mailer = chooseMailer({ RESEND_API_KEY: KEY, MAIL_FROM: FROM });
  assert.equal(mailer?.name, 'Suits & Sandals');
  assert.doesNotMatch(JSON.stringify(mailer), new RegExp(KEY));
});

test('the chosen mailer sends through the fetch it is given', async () => {
  const { calls, fetcher } = fakeFetch(() => json(200, { id: 'x1' }));
  const mailer = chooseMailer({ RESEND_API_KEY: KEY, MAIL_FROM: FROM }, fetcher);
  assert.equal(await mailer?.send(MAIL), 'sent');
  assert.equal(calls.length, 1);
});

test('the sender’s name is the name in MAIL_FROM, or its address', () => {
  assert.equal(senderName('Suits & Sandals <signin@mail.example.com>'), 'Suits & Sandals');
  assert.equal(senderName('"Miles, Roxas" <a@b.example>'), 'Miles, Roxas');
  assert.equal(senderName('<a@b.example>'), 'a@b.example');
  assert.equal(senderName('a@b.example'), 'a@b.example');
});

test('the code mail: the code first in the subject, in two groups of four, how long it lasts, no link and no image', () => {
  const mail = codeMail('Suits <&> Sandals', 'rae@acme.example', '01234567', 'p1-abc');
  assert.equal(mail.to, 'rae@acme.example');
  assert.equal(mail.subject, '0123 4567 is your sign-in code for Suits <&> Sandals');
  assert.equal(mail.key, 'code-p1-abc');
  assert.match(
    mail.text,
    /^Your sign-in code for Suits <&> Sandals:\n\n0123 4567\n\nIt works once and lasts 10 minutes\.\n\n/,
  );
  assert.match(mail.text, /If you did not ask for it, ignore this email\./);
  assert.match(mail.html, /Your sign-in code for Suits &lt;&amp;&gt; Sandals:/);
  assert.match(mail.html, />0123 4567</);
  for (const part of [mail.text, mail.html]) assert.doesNotMatch(part, /https?:|<a |<img|<script|—/);
});

test('the invite: what they are invited to, by whom and as whom, the link as a button and as text, once on one device, and the address to sign in at next time', () => {
  const link = 'https://zebra.example.com/invite/abc_DEF-123';
  const person = {
    id: 'p1',
    name: 'Rae <b>Chen</b>',
    email: 'rae@acme.example',
    kind: 'client',
    team: 'Acme <&> Co',
  } as const;
  const mail = inviteMail('Suits <&> Sandals', person, link, 'zebra.example.com');
  assert.equal(mail.to, 'rae@acme.example');
  assert.equal(mail.key, 'invite-p1');
  assert.equal(mail.subject, 'Review prototypes for Acme <&> Co');
  assert.equal(
    mail.text,
    `Review prototypes for Acme <&> Co\n\nSuits <&> Sandals invited you as Rae <b>Chen</b>. This link works once, on one device.\n\n${link}\n\nNext time, sign in with your email at https://zebra.example.com\n`,
  );
  // Every name is escaped; the link is the button and the plain text; the address is a link of its own.
  assert.match(mail.html, />Review prototypes for Acme &lt;&amp;&gt; Co</);
  assert.match(mail.html, />Suits &lt;&amp;&gt; Sandals invited you as Rae &lt;b&gt;Chen&lt;\/b&gt;\./);
  assert.match(mail.html, /<a href="https:\/\/zebra\.example\.com\/invite\/abc_DEF-123"[^>]*>Sign in<\/a>/);
  assert.match(mail.html, /word-break:break-all">https:\/\/zebra\.example\.com\/invite\/abc_DEF-123</);
  assert.match(mail.html, /<a href="https:\/\/zebra\.example\.com"[^>]*>zebra\.example\.com<\/a>/);
  assert.doesNotMatch(mail.html, /<b>/);
  for (const part of [mail.text, mail.html]) {
    assert.doesNotMatch(part, /<img|<script|—/);
    assert.deepEqual([...new Set(part.match(/https:\/\/[^/"<\s]+/g))], ['https://zebra.example.com']);
  }
});

test('a Studio person is invited to join the studio, named in the subject, and told they will see every client', () => {
  const person = {
    id: 'p2',
    name: 'Miles',
    email: 'miles@studio.example',
    kind: 'studio',
    team: 'Suits & Sandals',
  } as const;
  const mail = inviteMail(
    'Suits & Sandals',
    person,
    'https://studio.example.com/invite/x',
    'studio.example.com',
  );
  assert.equal(mail.subject, 'Join the Suits & Sandals studio');
  assert.match(
    mail.text,
    /^Join the studio\n\nSuits & Sandals invited you as Miles\. You will see every client’s projects\. This link works once, on one device\.\n/,
  );
  assert.match(mail.html, />Join the studio</);
});

test('the invite’s Sign in button is at least 44px tall: its line height and its top and bottom padding', () => {
  const { html } = inviteMail(
    'Studio',
    { id: 'p1', name: 'Rae', email: 'rae@acme.example', kind: 'client', team: 'Acme' },
    'https://a.example/invite/x',
    'a.example',
  );
  const style = html.match(/<a href="https:\/\/a\.example\/invite\/x" style="([^"]+)"/)?.[1] ?? '';
  const lineHeight = Number(style.match(/(?:^|;)line-height:(\d+)px/)?.[1] ?? 0);
  const vertical = Number(style.match(/(?:^|;)padding:(\d+)px/)?.[1] ?? 0);
  assert.match(style, /display:inline-block/);
  assert.ok(lineHeight + 2 * vertical >= 44, style);
});

test('the fake mailer keeps every mail and answers what the test sets', async () => {
  const mailer = fakeMailer();
  assert.equal(await mailer.send(MAIL), 'sent');
  mailer.answer = 'refused';
  assert.equal(await mailer.send(MAIL), 'refused');
  mailer.answer = 'throw';
  await assert.rejects(mailer.send(MAIL));
  assert.equal(mailer.sent.length, 3);
});
