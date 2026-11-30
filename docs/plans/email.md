# Email sign-in: a way back in without asking the studio

Status: planned, four slices, none built. Replaces slice 7 of `collaboration.md` and changes its D7 to D9.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), `studios.md` sections 2, 4, 6 and 7, and in `collaboration.md` section 10, which records how a link and a session work today. This plan adds to those; it does not repeat them.

## 1. Problem and success

A one-time link signs in one browser on one machine. A client who clears their browser, or opens the hub on a second computer, is locked out until the studio makes and sends a new link. That is awkward for the client and the studio, every time.

| It is working when | Proved by |
| --- | --- |
| A client gets back in alone, on any device | Deployed walkthrough: a signed-out browser, the client types their email, enters the code from the mail, and lands on the page they asked for |
| A studio that has not set email up changes in nothing | Gate tests: with no mailer the sign-in page has no form and every answer is byte for byte today's |
| Links still work with email on | Gate tests: a one-time link signs in whether or not a mailer is configured |
| Nobody learns who is on the list | Gate tests: a known, unknown, revoked and ended address get the same page, status and headers, and only the known one gets mail |
| A code cannot be guessed or flooded | Service tests: the limits in E6, row by row |
| A broken mail provider locks nobody out | Gate tests: a mailer that fails changes no answer, and a link still signs in |
| Setup is one command | `design-hub studio email` on a real studio, ending in a mail that arrives |

## 2. Decisions

E1 to E3 are Miles's. E4 to E14 follow from them and from the studios rules; the builder does not reopen them.

| # | Decision | Reason |
| --- | --- | --- |
| E1 | Email sign-in is a second way in, beside one-time links. Links are never turned off. This reverses D8 of `collaboration.md`. | A broken mail provider or a person with no address on record locks nobody out, and the studio can still hand a link over in a meeting. The cost: an unused link that leaks still opens once, as today. |
| E2 | The mail carries a one-time code, typed into the browser that asked. Not a link. | The mail can be read on a phone and the code typed on a laptop. |
| E3 | Email belongs to the studio and is optional. It is on when the studio site has a mail key and a sender address, and one command sets both. | S1, S8, S14: one of everything per studio, and a studio that wants only links sets up nothing. |
| E4 | It covers Client and Studio people. A client's host signs in that client's people; `studio.<apex>` signs in Studio people. The handoff from the studio hub stays as it is. | One rule on every host. A Studio person on a client's host gets the same answer as an unknown address. |
| E5 | An email is optional on a person. Someone without one signs in by link only. Within one client's people, or within the studio's own, an address belongs to one live person. | Nobody has to be re-added when a studio turns email on. |
| E6 | A code is 8 digits, lasts 10 minutes, and dies after 5 wrong tries. A person has one live code: a new one replaces the old. A person is sent at most one code a minute and 5 an hour. | 8 digits, 5 tries and 5 codes an hour keep a guess under one in a million an hour for one address. |
| E7 | The answer never depends on the address. Same page, same status, same headers, and the mail is sent after the response. The page says to ask the studio for a link if no mail arrives. | An outsider cannot list a client's people, by the words or by the time the answer takes. So a failed send is never shown on the page. |
| E8 | A right code signs in that one browser, exactly as a used link does: same cookie, same access end. It signs no other device out. | One session rule (`collaboration.md`, section 10). |
| E9 | After a right code the person goes to the page they first asked for, when it is a path on that host; otherwise to `/`. | A client who followed a link to one prototype lands on it. |
| E10 | Adding a person never sends mail by itself. The studio sends the link, or the address to sign in at, as it does today. | Smallest build. An invite mail is in the backlog with comment notifications (D21). |
| E11 | The sender is an address under the studio's apex, by default `signin@mail.<apex>`. `mail` is never a client's slug. | The DNS port already writes records in that zone. A subdomain keeps the apex's own mail untouched. |
| E12 | Mail goes through one port, with Resend as its first adapter, called by `fetch`. No SDK. | S7. Comment notifications later use the same port. |
| E13 | Each studio has its own Resend account. The deployed site holds a key that can only send, and only from the studio's domain. The full key stays in the studio folder's `.env`, like the Cloudflare token. | S1: two studios share no account or secret. A site that leaks its env cannot change the account. |
| E14 | The People tab says how links behave. With email off, it offers a prompt to copy for Claude that sets it up; with email on, it says a person with an address can sign in alone. This is D9, kept. | The studio learns the option at the moment it shares. |

## 3. Settled designs

**What a person sees.** Signed out, with email on: today's sign-in page, plus one field for their email and a **Send code** button. After it: a page with one field for the code, the sentence "If that address is on the list, a code is on its way", **Send another** and what to do if nothing arrives. A wrong code shows the same page with "That code did not work". After 5 wrong tries, or 10 minutes, the code is dead and the page says to ask for a new one. Nothing on either page names the client (S10). The code field takes digits with spaces or without, and is marked for the browser's one-time-code autofill.

**The mail.** Plain text and a simple HTML part: the studio's name, the code in two groups of four, how long it lasts, and one line saying to ignore it if they did not ask. No link, no tracking, no images. The subject starts with the code, so it reads from a notification.

**Turning it on.** `design-hub studio email --from "<Name> <signin@mail.<apex>>" --resend-key-file <path>`, run in the studio folder or with `--studio <slug>`. In this order, each step safe to repeat:

1. Copy the full key into the studio folder's `.env`.
2. Ask Resend for the sender's domain, which answers with its DNS records.
3. Add those records through the DNS port: Cloudflare and Vercel DNS by their API; any other provider prints the records and stops, to be run again.
4. Ask Resend to verify, and wait. A domain not verified yet stops the command with "run this again".
5. Make a send-only key limited to that domain.
6. Send a test mail to `--test <address>` and stop if Resend refuses it.
7. Only then set the two secrets on the site and deploy it.

So the secrets exist only on a site whose mail was proved, and email is never half on. `studio email --off` removes the two secrets and deploys; links were never off, so nothing else changes.

**Limits on a free plan (S14).** Resend's free plan allows 3,000 mails a month and 100 a day. E6 caps one person at 5 an hour, and an unknown address costs nothing. When the day's allowance is spent, codes stop arriving and links still work. The learning test records what Resend answers then.

**Not built, on purpose.** A studio-wide daily cap, a limit per network address, an invite mail, a mail when a comment is left, a magic link, sign-in with Google or Microsoft. Each is its own backlog item or none.

## 4. Contracts

```ts
// core/review/model.ts
type Person = { /* as today */ email: string | null };   // lower case, trimmed; null is links only
type Code   = { hash: string; expiresAt: string; sentAt: string; hour: string; sent: number };

// core/review/store.ts: new names, built by keyOf like every other key
//   studio:  studio:emails, studio:codes, studio:tries
//   client:  c:<client>:emails, :codes, :tries
// emails: <address> -> person id, claimed with hsetnx, released when the address changes or the person is revoked.
// codes:  <person id> -> Code.   tries: <person id> -> wrong tries on the live code, raised by hincrby.

// core/review/policy.ts: setting an email is the 'people' action, Studio only. No new action.

// core/review/service.ts
addPerson(at, actor, input)                    // input may carry an email
setEmail(at, actor, id, email: string | null): Promise<Person>
askCode(at: HostScope, email: unknown): Promise<{ person: Person; code: string } | null>
//   null for an address that is malformed, unknown, revoked, past its access end, or over a limit in E6.
//   Never throws for those: the gate gives one answer whatever comes back.
useCode(at: HostScope, email: unknown, code: unknown): Promise<Person | null>
//   Raises tries first, refuses past 5, compares in constant time, then claims the code with hdel:
//   of two right answers at once, one signs in. Reads the person again after the claim, as useLink does.

// server/mailer.ts
type Mail = { to: string; subject: string; text: string; html: string; key: string };   // key: idempotency
interface Mailer { send(mail: Mail): Promise<'sent' | 'refused' | 'down'> }
function chooseMailer(env): Mailer | null;     // null unless both RESEND_API_KEY and MAIL_FROM are set
// server/mailers/resend.ts: the adapter. A fake lives beside it for the tests.

// server/gate.ts
// The gate takes a Mailer | null. With null it is today's gate, to the byte.
// POST /_gate/code        { email, next }   -> the code page, always. Mail is handed to the Decision as work after the response.
// POST /_gate/code/use    { email, code, next } -> 303 with the cookie, or the code page again.
// Both need a same-origin POST, as the link's POST does, and both exist on a client's host and on the studio's.
// Decision gains an optional `after: Promise<unknown>`; the Vercel adapter passes it to waitUntil.

// scripts/lib/dns.ts
interface Dns { /* as today */ records(wanted: DnsRecord[]): Promise<'added' | 'exists' | { records: string[] }> }
type DnsRecord = { type: 'TXT' | 'MX' | 'CNAME'; name: string; value: string; priority?: number };
// Never overwrites a record this studio did not make, as ensure() never does.
```

Environment, on the studio site: `RESEND_API_KEY` (send-only) and `MAIL_FROM`. In the studio folder's `.env`: `RESEND_FULL_KEY`. Neither key is ever printed, and no error repeats one.

Request flow, signed out on `acme.<apex>/rebrand/x`: the gate answers the sign-in page (401) with the form, `next` set to `/rebrand/x`. `POST /_gate/code`: `askCode` with the host's scope; the answer is the code page; the mail, if any, is sent after. `POST /_gate/code/use`: `useCode`, then `sessionFor` and a 303 to `next`. A store that does not answer is 503, as everywhere.

## 5. Slices

Each slice leaves `pnpm check`, `pnpm test` and `pnpm quality` green. One commit per package, on main. Slices 2 and 3 are committed and not published; the release is cut after slice 4, as 0.14.0, both packages at one version.

| # | Delivers | Checks that must pass | Files |
| --- | --- | --- | --- |
| 1 | Learning test against Resend with a real key, output kept in `docs/plans/email-findings.md`: (a) a domain made by the API and the records it answers with; (b) those records added on Cloudflare and on Vercel DNS, and how long verification takes; (c) a send-only key limited to one domain, made by the API; (d) a send, and its answer when the domain is unverified, the address is refused, the day's allowance is spent, and the same idempotency key is sent twice; (e) a send started after the response from the studio site's middleware. | Each of (a) to (e) records the request, the answer and whether it worked on the free plan. If anything needs a paid plan, or (e) fails, stop and ask Miles. | a scratch project in `sas-team`; no product code |
| 2 | Email on a person and the code rules, with no gate: the stored address and its index, `setEmail`, `askCode`, `useCode`, the API op `people.email`, `people add --email` and `people email <id>`, the email field on a person in the People tab and on the studio hub. | `service.test.ts`: E5 and E6 row by row (a second person with the same address is refused, another client's is not; the 6th wrong try, the 11th minute, a second code inside a minute, the 6th in an hour, two right answers at once); every `askCode` refusal answers `null`; an out-of-scope address answers like an unknown one. The `KV` conformance suite unchanged, on memory, Upstash and Postgres. | `core/review/{model,store,service,policy}.ts`, `server/api.ts`, `scripts/people.ts`, `shell/review/People.tsx`, the studio hub's people section in `shell/` |
| 3 | The gate: the mailer port with a fake and the Resend adapter, the form on the sign-in page, the code page, the two POSTs on both kinds of host, the mail's text, `next`, the mail sent after the response. | `gate.test.ts` with the fake mailer: section 1's rows; with no mailer every answer equals today's; a POST from another origin is refused; `next` to another host goes to `/`; a Studio address on a client's host gets no mail and no session; a Client address on `studio.<apex>` the same; a mailer that fails or hangs changes no answer; the gate suite passes on Postgres too. `mailer.test.ts`: the adapter's request and each answer the findings recorded. | `server/{gate,mailer}.ts`, `server/mailers/*`, `vercel/proxy.ts`, `core/prototype.ts` (routes, `mail` reserved), `templates/studio/` |
| 4 | The command and the words: `studio email` and `--off`, `Dns.records` on the three adapters, the People tab's lines (E14), the guide, the skills, the version. Run for real on the Suits & Sandals studio. **Publish.** | One test per step of section 3's order with a fake host, DNS and Resend: a run stopped at any step is finished by the next, no secret is set before the test mail is accepted, no key is printed; `release-check`; the deployed walkthrough in section 1 | `scripts/studio.ts`, `scripts/lib/{dns,host,vercel-host,studios}.ts`, `shell/review/People.tsx`, `skills/miles-deploy`, `docs/guide/{sharing,help,setup}.md`, both `package.json` |

Sizes, to be checked at step 0 of each slice: 2 about 1,200 changed lines, 3 about 1,500, 4 about 2,000. A slice over 3,000 is cut into parts first.

## 6. How it is built

Section 6 of `studios.md`, unchanged: one orchestrator, one builder per part, one review, one fix pass, the real run beside the review, and the same bar for what counts as a finding. Slices 2 and 3 add or change UI, so their briefs name Emil's skills. The gate's pages are previewed with `gatePreview`.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | An address of one client that signs in, or is found, on another; a limit in E6 that two requests at once get past |
| 3 | Any answer that differs between a known and an unknown address; a session set without a claimed code; `next` leaving the host; any changed byte with no mailer |
| 4 | A key printed, committed or set on the site before the test mail; a DNS record overwritten that the studio did not make; the wrong studio or team |

## 7. Working with Miles

Section 7 of `studios.md`, unchanged. What this plan needs from him, asked at the slice that needs it:

- Slice 1: a Resend account for the Suits & Sandals studio and its full key, through the secret prompt. A yes to DNS records on `suits-sandals.com`.
- Slice 4: the sender's name and address as clients will see it, a yes to deploying the studio site, and Miles at the keyboard for the publish.
- After the plan, by Miles alone and never asked about: emails on Carbon Signal's people, and the move of its real address (`studios.md`, S11).
- His own studio (`milesroxas`) gets email by running the same command with a second Resend account, whenever he wants it. No slice does it.
