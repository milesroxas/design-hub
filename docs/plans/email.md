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

E1 to E3, E10 and the shared Resend account in E13 are Miles's. The rest follow from them and from the studios rules; the builder does not reopen them.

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
| E10 | Adding a person with an email mails them an invite, when mail is on: who it is from, their one-time link, and the address to sign in at with their email from then on. Studio can add without mailing. The link is still shown to Studio, with whether the mail was sent. | The studio stops copying links into messages by hand, and the first mail teaches the way back in. The link in it is the one Studio would have pasted anyway, and it opens once. |
| E11 | The studio names the sender, an address at its apex or below it. A domain the Resend account already has verified is used as it is, with no DNS change. A new one is set up by the command, by default `mail.<apex>`; `mail` is never a client's slug. | Suits & Sandals already sends from `suits-sandals.com` through Resend. For a new domain the DNS port already writes records in that zone, and a subdomain keeps the apex's own mail untouched. |
| E12 | Mail goes through one port, with Resend as its first adapter, called by `fetch`. No SDK. | S7. Comment notifications later use the same port. |
| E13 | A studio uses a Resend account its owner has, which may be one another site of theirs already sends from. Design Hub gets a key of its own there, never another site's. The deployed site holds a key that can only send, and only from the sender's domain. The full key stays in the studio folder's `.env`, like the Cloudflare token. Two studios never share a key. | Miles: Suits & Sandals uses the account `sas-site` sends from. A key of its own can be revoked alone, and a site that leaks its env cannot change the account. The account's allowance is then shared with that other site. |
| E14 | The People tab says how links behave. With email off, it offers a prompt to copy for Claude that sets it up; with email on, it says a person with an address can sign in alone. This is D9, kept. | The studio learns the option at the moment it shares. |

## 3. Settled designs

**What a person sees.** Signed out, with email on: today's sign-in page, plus one field for their email and a **Send code** button. After it: a page with one field for the code, the sentence "If that address is on the list, a code is on its way", **Send another** and what to do if nothing arrives. A wrong code shows the same page with "That code did not work". After 5 wrong tries, or 10 minutes, the code is dead and the page says to ask for a new one. Nothing on either page names the client (S10). The code field takes digits with spaces or without, and is marked for the browser's one-time-code autofill.

**The gate's pages.** The invite landing, the sign-in page with its email form, and the code page are designed as one set in slice 3, not left as today's bare dark card: who invited them (the studio's name), what happens next, and still one press to sign in. Miles chose this design pass over S10's "word for word"; the rest of S10 stays: no client's name on a signed-out page and run no script unless its hash is in the CSP. A double press on Continue or on the code's submit is handled here too: the second POST must not leave the browser signed out with the link or code already used.

**The code mail.** Plain text and a simple HTML part: the studio's name, the code in two groups of four, how long it lasts, and one line saying to ignore it if they did not ask. No link, no tracking, no images. The subject starts with the code, so it reads from a notification.

**The invite mail (E10).** Sent when Studio adds a person with an email, from the People tab, the studio hub or `people add`, unless Studio unticks **Email them the link** (`--no-mail`). It says which studio gave them access, carries their one-time link as one button and as plain text, says the link works once on one device, and that afterwards they sign in at the client's address with this email. No tracking, no images. Studio's answer holds the link as today and one of sent, refused or not reached, so a mail that failed is pasted by hand. A person added without an email, or with mail off, is added exactly as today. Opening the mail's link in a preview uses nothing up, since only Continue does (`collaboration.md`, section 10).

**Turning it on.** `design-hub studio email --from "<Name> <signin@mail.<apex>>" --resend-key-file <path>`, run in the studio folder or with `--studio <slug>`. In this order, each step safe to repeat:

1. Copy the full key into the studio folder's `.env`.
2. Ask Resend whether the account has the sender's domain. Verified already: go to step 5, and no DNS record is read or written.
3. Otherwise make the domain at Resend, which answers with its DNS records, and add them through the DNS port: Cloudflare and Vercel DNS by their API; any other provider prints the records and stops, to be run again.
4. Ask Resend to verify, and wait. A domain not verified yet stops the command with "run this again".
5. Make a send-only key limited to that domain.
6. Send a test mail to `--test <address>` and stop if Resend refuses it.
7. Only then set the two secrets on the site and deploy it.

So the secrets exist only on a site whose mail was proved, and email is never half on. `studio email --off` removes the two secrets and deploys; links were never off, so nothing else changes.

**Limits on a free plan (S14).** Resend's free plan allows 3,000 mails a month and 100 a day, for the whole account, so a studio on an account another site sends from shares them with it. E6 caps one person at 5 codes an hour, an unknown address costs nothing, and an invite is one mail per person added. When the allowance is spent, codes stop arriving, an invite answers refused, and links still work. The learning test records what Resend answers then.

**Suits & Sandals.** `sas-site` sends through Resend as `team@suits-sandals.com`, and `suits-sandals.com` is verified there: its DKIM and SPF records are live on Cloudflare. So the studio's setup makes no domain and no DNS record. The domain has no DMARC record today; the learning test records where a code lands in Gmail and Outlook without one.

**Not built, on purpose.** A studio-wide daily cap, a limit per network address in the app's own code (slice 4's firewall rule is Vercel's, set outside it), a mailed link for anyone but a newly added person, a mail when a comment is left, a magic link, sign-in with Google or Microsoft. Each is its own backlog item or none.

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
addPerson(at, actor, input)                    // input may carry an email. The service never mails: its caller does (E10)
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
function codeMail(studio, code): Mail;  function inviteMail(studio, person, link, address): Mail;   // the only two mails

// server/api.ts: `people.add` takes `mail?: boolean` (absent is true) and answers `mailed: 'sent' | 'refused' | 'down' | 'off'`
// beside the link. It waits for the send: the caller is Studio, so E7 does not apply. `people add` does the same.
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
| 1 | Learning test against Resend with a real key, output kept in `docs/plans/email-findings.md`: (a) a domain made by the API and the records it answers with; (b) those records added on Cloudflare and on Vercel DNS, and how long verification takes; (c) a send-only key limited to one domain, made by the API; (d) a send, and its answer when the domain is unverified, the address is refused, the day's allowance is spent, and the same idempotency key is sent twice; (e) a send started after the response from the studio site's middleware; (f) a domain the account already has verified, read by the API, and where a code from it lands in Gmail and Outlook. | Each of (a) to (f) records the request, the answer and whether it worked on the free plan. If anything needs a paid plan, or (e) fails, stop and ask Miles. | a scratch project in `sas-team`, on the Resend account `sas-site` uses, with a key made for the test. (a) and (b) use a throwaway subdomain, removed after; nothing of `sas-site` or its domain's records is changed. No product code |
| 2 | Email on a person and the code rules, with no gate: the stored address and its index, `setEmail`, `askCode`, `useCode`, the API op `people.email`, `people add --email` and `people email <id>`, the email field on a person in the People tab and on the studio hub. | `service.test.ts`: E5 and E6 row by row (a second person with the same address is refused, another client's is not; the 6th wrong try, the 11th minute, a second code inside a minute, the 6th in an hour, two right answers at once); every `askCode` refusal answers `null`; an out-of-scope address answers like an unknown one. The `KV` conformance suite unchanged, on memory, Upstash and Postgres. | `core/review/{model,store,service,policy}.ts`, `server/api.ts`, `scripts/people.ts`, `shell/review/People.tsx`, the studio hub's people section in `shell/` |
| 3 | The gate: the mailer port with a fake and the Resend adapter, the form on the sign-in page, the code page, the two POSTs on both kinds of host, the code mail's text, `next`, the code mail sent after the response; and the invite mail on `people.add`, from the People tab, the studio hub and `people add`, with its checkbox and `--no-mail`. The gate's pages designed as one set (section 3, "The gate's pages"), and a second press that cannot burn a link or a code. | `gate.test.ts` with the fake mailer: section 1's rows; with no mailer every answer equals today's; a POST from another origin is refused; `next` to another host goes to `/`; a Studio address on a client's host gets no mail and no session; a Client address on `studio.<apex>` the same; a mailer that fails or hangs changes no answer; the gate suite passes on Postgres too. `api.test.ts`: an add with an email mails one invite holding that person's link and their own client's address, never another's; with `mail: false`, no email or no mailer, nothing is sent and the answer is today's plus `mailed: 'off'`; a refused send still answers the link. `mailer.test.ts`: the adapter's request and each answer the findings recorded. A second POST of Continue or of a right code, sent while the first is in flight or after its answer was dropped, leaves that browser signed in or able to sign in, never signed out with the link or code used. Miles approves the pages' design from `gatePreview` before the slice is committed. | `server/{gate,mailer,api}.ts`, `server/mailers/*`, `vercel/proxy.ts`, `core/prototype.ts` (routes, `mail` reserved), `scripts/people.ts`, `shell/review/People.tsx`, the studio hub's people section, `templates/studio/` |
| 4 | The command and the words: `studio email` and `--off`, `Dns.records` on the three adapters, the People tab's lines (E14), the guide, the skills, the version, and a Vercel Firewall rate limit on `/invite/*` and `/_gate/code` that `miles-deploy` sets or the guide says how to set. Run for real on the Suits & Sandals studio. **Publish.** | One test per step of section 3's order with a fake host, DNS and Resend: a run stopped at any step is finished by the next, a domain already verified gets no DNS call, no secret is set before the test mail is accepted, no key is printed; `release-check`; the deployed walkthrough in section 1 | `scripts/studio.ts`, `scripts/lib/{dns,host,vercel-host,studios}.ts`, `shell/review/People.tsx`, `skills/miles-deploy`, `docs/guide/{sharing,help,setup}.md`, both `package.json` |

Sizes, to be checked at step 0 of each slice: 2 about 1,200 changed lines, 3 about 2,000, 4 about 2,000. A slice over 3,000 is cut into parts first.

## 6. How it is built

Section 6 of `studios.md`, unchanged: one orchestrator, one builder per part, one review, one fix pass, the real run beside the review, and the same bar for what counts as a finding. Slices 2 and 3 add or change UI, so their briefs name Emil's skills. The gate's pages are previewed with `gatePreview`.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | An address of one client that signs in, or is found, on another; a limit in E6 that two requests at once get past |
| 3 | Any answer that differs between a known and an unknown address; a session set without a claimed code; `next` leaving the host; any changed byte with no mailer; an invite that reaches anyone but the person added, or names another client's address |
| 4 | A key printed, committed or set on the site before the test mail; a DNS record overwritten that the studio did not make; the wrong studio or team |

## 7. Working with Miles

Section 7 of `studios.md`, unchanged. What this plan needs from him, asked at the slice that needs it:

- Slice 1: a new full-access key from the Resend account `sas-site` uses, made by Miles for Design Hub and given through the secret prompt. `sas-site`'s own key is never read or reused. A yes to a throwaway test subdomain on `suits-sandals.com`.
- Slice 3: a yes to the gate's pages, from `gatePreview`, before the slice is committed.
- Slice 4: the sender's name and address as clients will see it (`sas-site` uses Suits & Sandals, `team@suits-sandals.com`), a yes to deploying the studio site, and Miles at the keyboard for the publish.
- After the plan, by Miles alone and never asked about: emails on Carbon Signal's people, and the move of its real address (`studios.md`, S11).
- His own studio (`milesroxas`) gets email by running the same command with a Resend account of his choosing and a key of its own, whenever he wants it. No slice does it.
