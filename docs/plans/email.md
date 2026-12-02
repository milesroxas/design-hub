# Email sign-in: a way back in without asking the studio

Status: all four slices built and on main, with email on for the Suits & Sandals studio. 0.14.0 is packed and waits for its npm publish. Replaces slice 7 of `collaboration.md` and changes its D7 to D9.

Read before building: `AGENTS.md` (root and `packages/design-hub/`). The orchestrator also reads `studios.md` sections 6 and 7. A builder or reviewer reads `studios.md` sections 2 and 4, and in `collaboration.md` section 10, which records how a link and a session work today. This plan adds to those; it does not repeat them.

## 1. Problem and success

A one-time link signs in one browser on one machine. A client who clears their browser, or opens the hub on a second computer, is locked out until the studio makes and sends a new link. That is awkward for the client and the studio, every time.

| It is working when | Proved by |
| --- | --- |
| A client gets back in alone, on any device | Deployed walkthrough: a signed-out browser, the client types their email, enters the code from the mail, and lands on the page they asked for |
| A studio that has not set email up gets no new way in | Gate tests: with no mailer the sign-in page has no form, the code routes answer as any unknown path does, and under the cap every status, header and redirect is today's. Only the pages' look changes, for every studio (section 3) |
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
| E5 | An email is optional on a person. Someone without one signs in by link only. Within one client's people, or within the studio's own, an address belongs to one live person. Live means not revoked: a person past their access end keeps their address, so a longer access brings their sign-in back. | Nobody has to be re-added when a studio turns email on. |
| E6 | A code is 8 digits, lasts 10 minutes, and dies after 5 wrong tries. A person has one live code: a new one replaces the old. A person is sent at most one code a minute and 5 an hour. | 8 digits, 5 tries and 5 codes an hour keep a guess under one in a million an hour for one address. |
| E7 | The answer never depends on the address. Same page, same status, same headers, and the mail is sent after the response. The page says to ask the studio for a link if no mail arrives. | An outsider cannot list a client's people, by the words or by the time the answer takes. So a failed send is never shown on the page. Sending after the response is the whole timing rule: the store reads a known address adds are not evened out. |
| E8 | A right code signs in that one browser, exactly as a used link does: same cookie, same access end. It signs no other device out. | One session rule (`collaboration.md`, section 10). |
| E9 | After a right code the person goes to the page they first asked for, when it is a path on that host; otherwise to `/`. | A client who followed a link to one prototype lands on it. |
| E10 | Adding a person with an email mails them an invite, when mail is on: who it is from, their one-time link, and the address to sign in at with their email from then on. Studio can add without mailing. The link is still shown to Studio, with whether the mail was sent. | The studio stops copying links into messages by hand, and the first mail teaches the way back in. The link in it is the one Studio would have pasted anyway, and it opens once. |
| E11 | The studio names the sender, an address at its apex or below it. A domain the Resend account already has verified is used as it is, with no DNS change. A new one is set up by the command, by default `mail.<apex>`; `mail` is never a client's slug. | Suits & Sandals already sends from `suits-sandals.com` through Resend. For a new domain the DNS port already writes records in that zone, and a subdomain keeps the apex's own mail untouched. |
| E12 | Mail goes through one port, with Resend as its first adapter, called by `fetch`. No SDK. | S7. Comment notifications later use the same port. |
| E13 | A studio uses a Resend account its owner has, which may be one another site of theirs already sends from. Design Hub gets a key of its own there, never another site's. The deployed site holds a key that can only send, and only from the sender's domain. The full key stays in the studio folder's `.env`, like the Cloudflare token. Two studios never share a key. | Miles: Suits & Sandals uses the account `sas-site` sends from. A key of its own can be revoked alone, and a site that leaks its env cannot change the account. The account's allowance is then shared with that other site. |
| E14 | The People tab says how links behave. With email off, it offers a prompt to copy for Claude that sets it up; with email on, it says a person with an address can sign in alone. This is D9, kept. | The studio learns the option at the moment it shares. |

## 3. Settled designs

**What a person sees.** Signed out, with email on: today's sign-in page, plus one field for their email and a **Send code** button. After it: a page with one field for the code, the sentence "If that address is on the list, a code is on its way", **Send another** and what to do if nothing arrives: look in the spam folder first, then ask the studio for a link. A wrong code shows the same page with "That code did not work". After 5 wrong tries, or 10 minutes, the code is dead and the page says to ask for a new one. Nothing on either page names the client (S10). The code field takes digits with spaces or without, and is marked for the browser's one-time-code autofill.

**The gate's pages.** The invite landing, the sign-in page with its email form, and the code page are designed as one set in slice 3, not left as today's bare dark card: who invited them (the studio's name), what happens next, and still one press to sign in. Miles chose this design pass over S10's "word for word"; the rest of S10 stays: no client's name on a signed-out page and run no script unless its hash is in the CSP. The design is 3c, looks and words only, on top of 3a's working pages. Miles does it himself with Claude in a session of his own, with `emil-prototype`; the orchestrator never designs these pages.

**The second press.** A double press on Continue or on the code's submit must not leave the browser signed out with the link or code already used. The page that holds the form sets a `try` cookie: random, HttpOnly, Secure, SameSite=Strict, 10 minutes. The claim that uses a link or a code records, under a hash of what was used (the link, or the person's id with the code), the person and a hash of that cookie. A person keeps one such record: a new claim removes their last. A POST whose link or code is already used signs in only when it carries the same `try` cookie inside one minute of the claim, and only after the person is read again. Anyone else gets today's "used" answer. So "of two right answers at once, one signs in" holds between two browsers, and one browser pressing twice is signed in once.

**The cap per network address.** The gate counts sign-in attempts itself, in the store it already has: 10 sign-in POSTs a minute from one network address (Continue on a link, `POST /_gate/code`, `POST /_gate/code/use`) and 60 views a minute of `/invite/*`, so an office behind one address, or a mail scanner opening links, is not shut out. It holds on every host of the studio, with email on or off. Past it the answer is 429 with `retry-after`, the same for every address typed, so E7 holds. It is counted before any person is looked up. A request whose host gives no network address, as in local preview, is not counted. Miles chose this over a Vercel Firewall rule: no other service, no bill, the same on every plan. What it does not do: each counted request still costs one store write, so it stops repeated tries, not a flood aimed at the store's quota.

**The code mail.** Plain text and a simple HTML part: the studio's name, the code in two groups of four, how long it lasts, and one line saying to ignore it if they did not ask. No link, no tracking, no images. The subject starts with the code, so it reads from a notification.

**The invite mail (E10).** Sent when Studio adds a person with an email, from the People tab, the studio hub or `people add`, unless Studio unticks **Email them the link** (`--no-mail`). It says which studio gave them access, carries their one-time link as one button and as plain text, says the link works once on one device, and that afterwards they sign in at the client's address with this email. No tracking, no images. Studio's answer holds the link as today and one of sent, refused or not reached, so a mail that failed is pasted by hand. Sent means Resend took the mail, not that it arrived. In the People tab and the studio hub the add has one more step when mail will go out: the address shown back with **Send to this address?**, since a typo would hand a working link to a stranger. `people add` has no such step: its flag is the yes. Beside sent, it tells Studio to have the person look in their spam folder if the mail does not show. A person added without an email, or with mail off, is added exactly as today. Opening the mail's link in a preview uses nothing up, since only Continue does (`collaboration.md`, section 10).

**When mail breaks.** E7 hides a failed send from the person, so Studio is the one told. Every send records its answer for the studio: the time of the last one that failed and of the last one that worked. While the last failure is the newer, the People tab and the studio hub show one line: "Sign-in emails are failing. Links still work." It clears on the next mail that is sent. Nothing is mailed about it and no client sees it.

**Turning it on.** `design-hub studio email --from "<Name> <signin@mail.<apex>>" --resend-key-file <path> --test <address>`, run in the studio folder or with `--studio <slug>`. In this order, each step safe to repeat:

1. Copy the full key into the studio folder's `.env`.
2. Ask Resend whether the account has the sender's domain. Verified already: go to step 5, and no DNS record is read or written.
3. Otherwise make the domain at Resend, which answers with its DNS records, and add them through the DNS port: Cloudflare by its API; any other provider prints the records and stops, to be run again. Vercel DNS writes by its API only once findings (b) records a real run there. Until then it prints and stops like the rest.
4. Ask Resend to verify, and wait. A domain not verified yet stops the command with "run this again".
5. Make a send-only key limited to that domain, named for the studio, and remove the one an earlier run made.
6. Send a test mail to `--test <address>` and stop if Resend refuses it.
7. Only then set the two secrets on the site and deploy it.

So the secrets exist only on a site whose mail was proved, and email is never half on. `studio email --off` removes the two secrets and deploys; links were never off, so nothing else changes.

**Limits on a free plan (S14).** Resend's free plan allows 3,000 mails a month and 100 a day, for the whole account, so a studio on an account another site sends from shares them with it. E6 caps one person at 5 codes an hour, an unknown address costs nothing, and an invite is one mail per person added. When the allowance is spent, codes stop arriving, an invite answers refused, and links still work. What Resend answers then is taken from its documentation: the learning test never spends the allowance, since `sas-site` sends from it.

**Suits & Sandals.** `sas-site` sends through Resend as `team@suits-sandals.com`, and `suits-sandals.com` is verified there: its DKIM and SPF records are live on Cloudflare. So the studio's setup makes no domain and no DNS record. The domain has no DMARC record today. Where a code lands in Gmail and Outlook is not tested: Miles chose to skip it, so a code in spam is learned from a client.

**Not built, on purpose.** A studio-wide daily cap, a Vercel Firewall rule (billed by usage on a Pro team, and the gate's own cap works on every plan), a mailed link for anyone but a newly added person, a mail when a comment is left, a magic link, sign-in with Google or Microsoft. Each is its own backlog item or none. Known and accepted: someone who knows a person's address can ask for that person's 5 codes in an hour, so the person waits or uses a link. It opens nothing, and a reviewer reports it as a note. Also accepted: a flood of requests still spends the store's quota, one write each. Only a rule at the host's edge stops that; the guide names a Vercel Firewall rule as an optional extra, free on Hobby and billed by usage on Pro.

## 4. Contracts

```ts
// core/review/model.ts
type Person = { /* as today */ email: string | null };   // lower case, trimmed; null is links only. A stored person with no email reads as null: no migration
type Code   = { hash: string; expiresAt: string; sentAt: string };
//   hash: an HMAC of the code under a key the service is given (on a site, the gate's secret), never a bare digest:
//   8 digits can be tried in full. core/ stays pure: it reads no environment.

// core/review/store.ts: new names, built by keyOf like every other key
//   studio:  studio:emails, studio:codes, studio:tries, studio:sends, studio:claims
//   client:  c:<client>:emails, :codes, :tries, :sends, :claims
// emails: <address> -> person id, claimed with hsetnx, released when the address changes or the person is revoked.
// codes:  <person id> -> Code. A dead or expired code stays until a new code replaces it or a right answer removes it.
// tries:  <person id> -> wrong tries on the live code, raised by hincrby, cleared when a new code is made.
// sends:  <person id>:<hour> -> codes made that hour, raised by hincrby before a code is made: the count is the limit,
//         so two asks at once cannot both be the 5th. The last hour's field is removed on the next ask.
//         One a minute is read from Code.sentAt. Two asks at once may both send; both count toward the hour.
// hits:   studio:hits:<minute>, a hash of <hash of the network address> -> count, raised by hincrby. The count is the cap.
//         The hash of two minutes before is removed with del on the next count. The address is the one the host's adapter gives.
// mail:   studio:mail, a hash of failedAt and okAt, set after every send by whoever called the mailer (section 3, "When mail breaks").
// claims: <hash of the used link, or of the person id with the code> -> { person, by: hash of the try cookie, at }, and
//         <person id> -> that hash, so a person's earlier claim is removed when a new one is written (section 3, "The second press").

// core/review/policy.ts: setting an email is the 'people' action, Studio only. No new action.

// core/review/service.ts
addPerson(at, actor, input)                    // input may carry an email. The service never mails: its caller does (E10)
setEmail(at, actor, id, email: string | null): Promise<Person>   // changing or clearing an address removes that person's live code
askCode(at: HostScope, email: unknown): Promise<{ person: Person; code: string } | null>
//   null for an address that is malformed, unknown, revoked, past its access end, or over a limit in E6.
//   Never throws for those: the gate gives one answer whatever comes back.
useCode(at: HostScope, email: unknown, code: unknown): Promise<Person | null>
//   Raises tries first, refuses past 5, compares in constant time, then claims the code with hdel:
//   of two right answers at once, one signs in. Reads the person again after the claim, as useLink does.

// server/mailer.ts
type Mail = { to: string; subject: string; text: string; html: string; key: string };
//   key: idempotency. Code mail: the person id and the code's hash, so each new code is a new mail. Invite: the link's id.
interface Mailer { send(mail: Mail): Promise<'sent' | 'refused' | 'down'> }
//   Never throws. An answer the adapter does not know is 'refused'; no answer in 5 seconds, or a network error, is 'down'.
//   Either way Studio still gets the link, and a code page answers as always.
function chooseMailer(env): Mailer | null;     // null unless both RESEND_API_KEY and MAIL_FROM are set
function codeMail(studio, code): Mail;  function inviteMail(studio, person, link, address): Mail;   // the only two mails

// server/api.ts: `people.add` takes `mail?: boolean` (absent is true) and answers `mailed: 'sent' | 'refused' | 'down' | 'off'`
// beside the link. `access` answers `mail: 'off' | 'on' | 'failing'` to Studio only. `people.add` waits for the send: the caller is Studio, so E7 does not apply. `people add` does the same.
// server/mailers/resend.ts: the adapter. A fake lives beside it for the tests.

// server/gate.ts
// The gate takes a Mailer | null. With null there is no form and no code route: under the cap, every status, header and redirect is today's.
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

Each slice leaves `pnpm check`, `pnpm test` and `pnpm quality` green. One commit per package, on main. Slice 3 is built as three parts, 3a to 3c, in that order, each with its own build, review and fix. Slices 2 and 3 are committed and not published; the release is cut after slice 4, as 0.14.0, both packages at one version.

| # | Delivers | Checks that must pass | Files |
| --- | --- | --- | --- |
| 1 | Learning test against Resend with a real key, run by the orchestrator alone (section 6), output kept in `docs/plans/email-findings.md` under the headings (a) to (f), 150 lines at most: (a) a domain made by the API and the records it answers with; (b) those records added on Cloudflare, and on Vercel DNS only if `sas-team` already has a zone there (none: marked untested, and nothing is made or bought), and how long verification takes, waited for 10 minutes at most; (c) a send-only key limited to one domain, made by the API; (d) a send, and its answer when the domain is unverified, the address is refused, and the same idempotency key is sent twice. The answer when the day's allowance is spent is copied from Resend's documentation and marked not observed: the whole test sends 10 mails at most, since `sas-site` sends from the same allowance; (e) a send started after the response from the studio site's middleware; (f) a domain the account already has verified, read by the API. | Each of (a) to (f) records the request, the answer and whether it worked on the free plan. If anything needs a paid plan, or (e) fails, stop and ask Miles. | a scratch project in `sas-team`, on the Resend account `sas-site` uses, with a key made for the test. (a) and (b) use a throwaway subdomain, removed after; nothing of `sas-site` or its domain's records is changed. No product code |
| 2 | Email on a person and the code rules, with no gate: the stored address and its index, `setEmail`, `askCode`, `useCode`, the API op `people.email`, `people add --email` and `people email <id>`, the email field on a person in the People tab and on the studio hub. | `service.test.ts`: E5 and E6 row by row (a second person with the same address is refused, another client's is not; the 6th wrong try, the 11th minute, a second code inside a minute, the 6th in an hour, two right answers at once); every `askCode` refusal answers `null`; an out-of-scope address answers like an unknown one. The `KV` conformance suite unchanged, on memory, Upstash and Postgres. | `core/review/{model,store,service,policy}.ts`, `server/api.ts`, `scripts/people.ts`, `shell/review/People.tsx`, the studio hub's people section in `shell/` |
| 3a | The code at the gate, on today's pages: the mailer port with a fake and the Resend adapter, the form on the sign-in page, the code page, the two POSTs on both kinds of host, the code mail's text, `next`, the code mail sent after the response, the second press, the cap per network address, and each code send's answer recorded for the studio (section 3, "When mail breaks"). | `gate.test.ts` with the fake mailer: section 1's rows; with no mailer there is no form and no code route, and under the cap every status, header and redirect equals today's; a POST from another origin is refused; `next` to another host goes to `/`; a Studio address on a client's host gets no mail and no session; a Client address on `studio.<apex>` the same; a mailer that fails or hangs changes no answer; the gate suite passes on Postgres too. `mailer.test.ts`: the adapter's request and each answer in findings (d); an answer it has never seen is `refused`, a hang is `down`, and neither throws. A code send that fails is recorded for the studio, and the next that is sent clears it. The second press: a second POST of Continue or of a right code from the same browser, sent while the first is in flight or after its answer was dropped, signs that browser in; the same POST from another browser, or a minute later, is refused as used. The cap: the 11th POST in a minute from one address is 429 whatever was typed, 20 views of an invite are not, another address is not slowed, and the next minute passes. | `server/{gate,mailer}.ts`, `server/mailers/*`, `vercel/proxy.ts`, `core/prototype.ts` (routes, `mail` reserved), `core/review/{store,service}.ts` (the claim), `templates/studio/` |
| 3b | The invite mail on `people.add`, from the People tab, the studio hub and `people add`, with its checkbox and `--no-mail`. | `api.test.ts`: an add with an email mails one invite holding that person's link and their own client's address, never another's; with `mail: false`, no email or no mailer, nothing is sent and the answer is today's plus `mailed: 'off'`; a refused send still answers the link; a failed invite is recorded as 3a records a failed code; `access` answers `mail: 'failing'` to Studio while the last failure is the newer, and `on` again after the next mail that is sent; a Client never gets the field. The add in the People tab and the studio hub sends nothing before the address is confirmed. | `server/{api,mailer}.ts`, `scripts/people.ts`, `shell/review/People.tsx`, the studio hub's people section |
| 3c | The gate's pages designed as one set (section 3, "The gate's pages"), by Miles with Claude in a separate session, with `emil-prototype` and `gatePreview`. Looks and words only: no route, status, header or rule changes. No builder is spawned: after 3b the orchestrator tells Miles the pages are ready to design, stops, and starts again when he says the design is on main. | One reviewer on the design's diff; 3a's gate tests green with only their page text changed; no script without its hash in the CSP; no client's name on a signed-out page. | `server/gate.ts` (the pages only) |
| 4 | The command and the words: `studio email` and `--off`, `Dns.records` on the three adapters (Vercel DNS prints its records until findings (b) holds a real run there), the People tab's lines (E14), the guide (with the optional Vercel Firewall rule of section 3), the skills, the version. Then, in this order: run for real on the Suits & Sandals studio from a packed build of this checkout, do section 1's walkthrough, run `release-check`, and only then **publish**. | One test per step of section 3's order with a fake host, DNS and Resend: a run stopped at any step is finished by the next, a domain already verified gets no DNS call, no secret is set before the test mail is accepted, no key is printed; `release-check`; the deployed walkthrough in section 1 | `scripts/studio.ts`, `scripts/lib/{dns,host,vercel-host,studios}.ts`, `shell/review/People.tsx`, `skills/miles-deploy`, `docs/guide/{sharing,help,setup}.md`, both `package.json` |

Shipped: slice 1. Every part of (a) to (f) worked on the account as it is, nothing needed a paid plan, and the record is `email-findings.md`. Decided in the test: the throwaway domain was `dh-mail-test.suits-sandals.com` and the scratch site `dh-mail-test` in `sas-team`, both removed with their four DNS records and the test's send-only key; the mails went to Resend's own test inboxes, seven in all; the full key is named `design-hub` at Resend and is kept as `RESEND_FULL_KEY` in the Suits & Sandals studio folder's `.env`, by Miles's choice, so slice 4 does not ask for it again; Vercel DNS is untested, since `sas-team` serves no zone there; the account's plan cannot be read by the API and is taken to be free from the daily quota header on each send; the three 429 answers are from Resend's documentation, not observed.

For slice 3a:
- Read findings (c), (d) and (e).
- A 200 with an `id` is `sent`; every other status is `refused`; read the status, since two errors carry no `name`.
- The header is `Idempotency-Key`, held 24 hours; the same key with another body answers 409.
- `waitUntil` from `@vercel/functions` runs the send after the response in the site's middleware.
- The deployed key reads nothing at Resend, so mail health is only what each send answered.

For slice 3b:
- Read findings (d).
- A bounce answers 200 like any send, so `sent` never means arrived.

For slice 4:
- Read findings (a), (b), (c) and (f).
- Resend answers four records, one a CNAME, each named relative to the apex.
- Making a domain twice answers 403: read `GET /domains` first.
- `suits-sandals.com` is verified there, so the Suits & Sandals run writes no DNS record.
- A deleted key dies at once: set the new key on the site and deploy before removing the old one, which changes the order of steps 5 and 7 for a second run.
- An earlier send-only key is found by its name only.
- The free plan holds 3 verified domains; this account holds one.
- Do not ask Miles for the Resend key: it is in the studio folder's `.env`.

Shipped: slice 2, in one part, committed and not published. One review, no findings; eight notes were fixed in the one fix pass, the rest are the backlog item "Email code review notes left unfixed". Decided in the build: the service is given its key as `codeKey`, and `server/api.ts` passes the gate's secret; the `emails` entry is claimed before the profile is written and it alone decides who gets a code, so an entry whose holder is revoked, gone or on another address is taken by the next person, and saving the same address again mends a person whose entry was lost; wrong tries are counted per code, in the field `<person id>:<the code's end time>`, so a new code starts at zero with nothing to reset; the 5 an hour count by clock hour; sign out everywhere and a revoke end the live code, and a revoke frees the address; an address is at most 254 characters, of the shape a browser's email field takes, and setting one on a revoked person is refused; `people.email` with no `email` field is 422, and `null` or empty clears; the CLI clears with `people email <id> --clear`; a person's own row offers Add email or Change email and nothing else; a refused address is shown as the server's sentence, under its field. After the review, three passes on Miles's notes redid the People list in the panel and the studio hub, read by no reviewer: the add form is closed behind Add person with Kind and Access under Options, a row is the name, the address, at most two badges and one menu holding every action, and a focused field shows a stronger border with no ring, in the shell's styles only, so `kit/ui` is unchanged. The real run was the sample project, by the CLI and the API; the People tab was opened by the builder, not by the orchestrator. Not built, since they are for speed only: one combined read for the address and the person, removing only the last hour's count.

For slice 3a:
- `askCode` and `useCode` have no caller yet; `askCode` answers `{ person, code }` or `null` and throws only when the service has no `codeKey`.
- Every service the gate builds must be given `codeKey`, the gate's secret, as `server/api.ts` does.
- The claim record of the second press is not built: `core/review/store.ts` has no `claims` key yet.
- The service suite now runs on the fake Upstash too (`server/stores/service.upstash.test.ts`).

For slice 3b:
- `people.add` already takes `email` and refuses a taken or malformed one with 422 before any person is written.
- The add form in `People.tsx` opens from Add person, has the email field and ignores a second submit while one is in flight: the confirm step goes there.

For slice 4:
- The People tab's lines (E14) go beside the email field in `shell/review/People.tsx`, which the studio hub reuses.

Shipped: slice 3a, in one part, committed and not published. Two full reviews and a UI review; one finding (Safari 14 to 16.3 got 403 on Send code and Sign in), fixed with a test that failed first, and one fresh read of the fixes with no findings. The rest are the backlog item "Code sign-in review notes left unfixed". Decided in the build: the second press is kept under the store key `used`, since `claims` was taken, and it is written first, with `hsetnx`, before the link or code is removed; the cap counts sign-in POSTs and invite views apart, takes the address from `x-real-ip` as Vercel sets it (`ipAddress()` in `vercel/proxy.ts`, which the gate is handed and never reads itself) and keeps it only as an HMAC; which error the code page shows comes from its own hidden fields, never from the address; the mailer carries the studio's name, read from `MAIL_FROM`; one more key, `asks`, a count per person per minute, so two asks at once make one code and one mail, which is stricter than section 4; a page that holds a code form answers `referrer-policy: same-origin`, as the link page does, and every other page keeps `no-referrer`; a `next` whose path parses to `//` goes to `/`; the help reads "Or get a sign-in code by email." and "No code? Check spam or ask the studio.", one line each at 390 wide, and the second wraps at 320; the code page says "has access" where section 3 says "is on the list", and its errors are "That code did not work. Try again.", "That code expired. Send another." and "Too many tries. Send another.". After the build Miles changed the sign-in page and the gate's type himself, so 3c starts from these: the page reads "Sign in with the link the studio sent you." then "Each link works once, on one device." and "Need a new link? Ask the studio."; on every gate page the line under the title takes the ink color, the title sits 12px above it, and line heights are unitless. He also changed the People list, so 3b builds on this: Add person is a quiet row under the list, not a filled button above it; a row with one action shows it by name and only rows with several keep the menu; the People card opens above the comment bar by the options button; a menu takes `within`, a selector for its card, and stays inside it (`placeMenu` in `kit/ui/layer.ts`). With no mailer two headers are not today's, both from the plan: the style hash in the CSP on every gate page, and the `try` cookie on a view of a live link. These pages run no script, so a press shows no busy state; the second press rule is what a double press meets. `pnpm dev` previews every state at `/_gate/?page=` (`email`, `code`, `code-wrong`, `code-expired`, `code-tries`, `code-long`, `slow`). The real run was the real gate on this machine with a mailer that wrote the code to a file, driven in a browser by the orchestrator; nothing was deployed and no mail was sent. Not seen in a browser: Continue pressed twice on a link, the studio host's form, forced colors, a real touch device, a real Safari before 16.4. Not built, since they are for speed or cost only: an expiry on the cap's keys, one combined read for the second press.

For slice 3b:
- The port is `server/mailer.ts`: `chooseMailer(env)`, `codeMail`, and `senderName(from)` for the studio's name. `inviteMail` is not written yet.
- Record every invite's answer with the service's `recordMail(answer)`, as the gate does for a code.
- The fake is `server/mailers/fake.ts` (`fakeMailer`), which keeps what it was sent.
- `server/api.ts` is not given a mailer yet: the gate alone builds one.
- The 3c design is on main before this slice (`a23a401`), so the invite mail matches its pages' words: the link's page is titled "Sign in as <name>" and says "Next time, sign in with your email."

For slice 3c:
- The pages are in `server/gate.ts`; every state opens at `/_gate/?page=` in `pnpm dev`.
- A page with a code form must keep `referrer-policy: same-origin`, and each help line must stay one line at 390.
- A dead code still shows Sign in as the main button, and the mail is white in a dark mail client: both are left for the design.
- The design is on main (`a23a401`), not yet reviewed: no card, the studio's name (the mailer's, else the site's) over the title, the email form first on the sign-in page, and a dead code shows only Send another. The mail in a dark mail client was not touched. The invite's page still names the person's team.

For slice 4:
- The site reads `RESEND_API_KEY` and `MAIL_FROM` through `chooseMailer`; the studio's name in a mail is the name part of `MAIL_FROM`.
- `mail` is a reserved client name now, with no check for a studio that already has a client called that.
- The guide should say a code form needs Safari 14 or newer, and that with no script a press shows no busy state.

Shipped: slice 3b, in one part, committed and not published. One review with one finding (a double press on Create link in the People card could send the invite before the address was read back), fixed with a test that failed first; a UI review with three fails (an error scrolled out of view, the mail's button 40px tall, Escape's focus), cleared in the one fix pass and checked against the new screenshots. The rest are the backlog item "Invite mail review notes left unfixed". Decided in the build: the invite's idempotency key is `invite-<person id>`, since the link's id is a hash only the service sees; the page sends `mail: false` unless the address check was shown, so nothing is mailed before it; **Email them the link** sits under Options; a Studio person added on a client's host gets no invite (`mailed: 'off'`), since they sign in by email only at `studio.<apex>`, so the panel hides the checkbox for kind Studio and the studio hub mails both kinds; after the check opens, Send link ignores a mouse press for 600 ms (`checkSettled` in `shell/review/view.ts`); Back puts focus in the address and Escape returns it to Create link; the answer reads "Emailed to <name>" with the spam line; the failing line shows in every open People panel. `mailCode` in `server/gate.ts` now shares `sendAndRecord` with the invite, with no answer, status or header changed. The real run was `pnpm dev` on the sample project with a mailer that wrote each mail to a file, driven in a browser by the orchestrator; nothing was deployed and no mail was sent. Not seen in a browser: `people add` on a real studio, a real touch device, forced colors and `prefers-contrast: more`, the mail in a dark mail client, a Studio-kind add on a real client's host. After the slice Miles had a person's access end ("Until 1 Mar 2027") drawn as plain text in the quiet tone, not a badge, in the panel and the studio hub; Ended and Revoked stay badges. Then he had the list split in two, Client first and then Studio, with the role badges gone: an empty group is hidden, a group of more than 3 shows 3 and folds the rest behind "Show N more", and adding a person opens their group. The studio hub's sections hold one kind each, so they show no group heading.

For slice 3c:
- The invite mail is `inviteMail` in `server/mailer.ts`, in the 3c pages' words ("Sign in as <name>", "Next time, sign in with your email"); like the code mail it stays white in a dark mail client.
- 3b changed no gate page; its one change in `server/gate.ts` is `mailCode` calling the shared `sendAndRecord`.

For slice 4:
- `people add` mails only when the studio folder's `.env` holds `RESEND_API_KEY` (the send-only key) and `MAIL_FROM`, the names the site reads; `RESEND_FULL_KEY` alone does not. `studio email` writes both there too.
- The People tab's lines (E14) go beside the failing line, which `People.tsx` already shows in the panel and the studio hub.

Shipped: slice 3c, in one part, committed and not published. The design is Miles's own (`a23a401`), read by one reviewer with no findings: every status, header, cookie, redirect and form is as before it, each page holds one style block whose hash is in the CSP and no script, and the line over the title comes only from `MAIL_FROM` or the site's name on every host. One note went to the one fix pass, with a test that failed first: the link's page said "Next time, sign in with your email." to anyone when the studio had a mailer, so it now says so only to a person whose address gets a code on that host (a Client with an email on their client's host, a Studio person with one on the studio's), and everyone else reads "For another device, ask the studio for a new link." The preview gained `?page=link-no-email`. No UI reviewer ran, since the look is Miles's. The real run was `pnpm dev` and the gate preview, driven in a browser by the orchestrator at 390 wide; nothing was deployed and no mail was sent. Not seen in a browser: the real gate's link page for a person with no email, forced colors, a real touch device, the pages at 320 wide. The rest are the backlog item "Sign-in pages review notes left unfixed".

For slice 4:
- The link's page still names the person's team, which for a Client is the client's name, to the holder of a live link only.
- The files function's own signed-out page shows the site's name over the title, not the studio's, since it is given no mailer.
- "For another device, ask the studio for a new link." wraps to two lines at 320 wide.

Shipped: slice 4, in one part, committed, not yet published: npm's sign-in link ran out unapproved, so 0.14.0 waits for the two `npm publish` lines. One review with one finding (`studio email` said "on" for a studio folder still on 0.13.0, whose site has no code form), fixed with a test that failed first: the command refuses a folder older than 0.14.0 before anything is written. A UI review passed all 17 lines. The rest are the backlog item "Email setup review notes left unfixed".
Decided in the build: the send-only key is named `design-hub-<slug>-<first 8 of the studio id>`; the full key is read from a file once and from `RESEND_FULL_KEY` after; both secrets are removed and then set, since a set alone keeps the old value; `--off` clears both from the site and the folder's `.env` and keeps the full key; a sender domain, or a parent of it under the apex, that the studio serves as a host is refused, which covers an old client called `mail`; a sender's name that needs quotes gets them; a key typed in place of its file is never echoed.
On Cloudflare the command waits up to two minutes for Resend to verify; on Vercel DNS and manual the first run prints the records and stops at once, and the run after waits. A refused test mail carries Resend's status and message.
The People tab reads "Email sign-in is off, so people sign in by link only." with "Copy a prompt to turn it on", or "People with an email can sign in with a code."; `pnpm dev` shows neither unless `DESIGN_HUB_DEV_MAIL` is `off`, `on` or `failing`.
On accounts: email is on for Suits & Sandals as `Suits & Sandals <team@suits-sandals.com>`, with no DNS record written and one send-only key at Resend; the site runs a packed build of this checkout, and a second run swapped the key with the site up throughout. The walkthrough ran on a test client, `dh-walk`, since archived with its DNS record: the invite and the test mail reached Miles's inbox, he read the code from it, and the signed-out browser was signed in and sent to the page it asked for.
`release-check --term "carbon signal"` names only `docs/plans/email.md` and `docs/plans/studios.md`, which are not in either package; both packed packages hold no client's name.
Not seen in a browser: the copy-by-hand field, 320 wide, forced colors, a real touch device, the People tab on the real studio hub. Not built, since they are for speed only: a backoff while Resend verifies, skipping the install when the folder is current.

After this plan:
- Publish 0.14.0, both packages, then move the Suits & Sandals folder to it (`pnpm add @milesroxas/design-hub@0.14.0`, `studio deploy`).
- Where a code lands in Gmail and Outlook is still untested; `suits-sandals.com` has no DMARC record.
- A prototype a Client may not see answers "Not found" after sign-in, as before email.

Sizes, to be checked at step 0 of each part: 2 about 1,200 changed lines, 3a about 1,600, 3b about 800, 3c about 600, 4 about 2,000. A part over 3,000 is cut again first.

## 6. How it is built

Section 6 of `studios.md`: one orchestrator, one builder per part, one review, one fix pass, the real run beside the review, and the same bar for what counts as a finding. Where these lines differ from it, these win:

- Slice 1 is the orchestrator's own work: no builder, no reviewer, no fix pass.
- One reviewer per part. 3a gets two at once, each a full read, since it changes the gate. What `studios.md` says of its own slices 4 and 6, and its hunt table, does not apply here.
- The second press is built in 3a and read by 3a's reviewers. It starts no extra read of its own.
- 2 and 3b add or change UI, so their briefs name Emil's skills. 3c is Miles's own session (section 5): the orchestrator waits for it, then runs one reviewer on its diff and one fix pass. Slice 4 starts only after that.
- E7 is the whole timing rule. The time a store read takes for a known address is not a finding.
- A builder reads from `email-findings.md` only the lettered parts its brief names.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | An address of one client that signs in, or is found, on another; the 5 an hour or the 5 wrong tries got past by two requests at once |
| 3a | Any answer that differs between a known and an unknown address; a session set without a claimed code; a second press that signs in a browser other than the one that pressed first; `next` leaving the host; a changed status, header or redirect with no mailer; a cap that answers a known address differently, or that a caller resets by a header it chooses |
| 3b | An invite that reaches anyone but the person added, or names another client's address |
| 3c | A script with no hash in the CSP; a client's name on a signed-out page; a route or rule changed by the design |
| 4 | A key printed, committed or set on the site before the test mail; a DNS record overwritten that the studio did not make; the wrong studio or team |

## 7. Working with Miles

Section 7 of `studios.md`, unchanged. What this plan needs from him, asked at the slice that needs it:

- Slice 1: a new full-access key from the Resend account `sas-site` uses, made by Miles for Design Hub and given through the secret prompt. `sas-site`'s own key is never read or reused. A yes to a throwaway test subdomain on `suits-sandals.com`.
- Part 3c: Miles designs the gate's pages with Claude in a session of his own and says when the design is on main. The orchestrator stops after 3b until then.
- Slice 4: Miles reads one code from his own inbox for section 1's walkthrough, since no agent can open a mailbox, in the same stop as the deploy's yes. The sender's name and address as clients will see it (`sas-site` uses Suits & Sandals, `team@suits-sandals.com`), a yes to deploying the studio site, and Miles at the keyboard for the publish.
- After the plan, by Miles alone and never asked about: emails on Carbon Signal's people, and the move of its real address (`studios.md`, S11).
- His own studio (`milesroxas`) gets email by running the same command with a Resend account of his choosing and a key of its own, whenever he wants it. No slice does it.
