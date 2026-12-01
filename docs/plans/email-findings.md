# Email sign-in: what the learning test found

Slice 1 of `email.md`. Run against the Resend account `sas-site` sends from, with a full-access key made for Design Hub (named `design-hub` there, kept as `RESEND_FULL_KEY` in the Suits & Sandals studio folder's `.env`). The throwaway domain was `dh-mail-test.suits-sandals.com`, the scratch site `dh-mail-test` in `sas-team`. Both are removed, with the four DNS records and the test's send-only key. `sas-site`, its key and the records of `suits-sandals.com` were not touched. Seven mails were sent, all to Resend's own test inboxes.

Everything below worked on the account as it is. The API does not say which plan an account is on. Every send answered with `x-resend-daily-quota` and `x-resend-monthly-quota` headers, which only a free plan has a daily number for, so the account is taken to be free. Nothing asked for a paid plan.

All requests go to `https://api.resend.com` with `Authorization: Bearer <key>` and a JSON body. An error is always `{ statusCode, name, message }`, except two that carry no `name` (marked below).

## (a) A domain made by the API

Worked.

- `POST /domains { "name": "dh-mail-test.suits-sandals.com" }` answers 201 with `id`, `status: "not_started"`, `region: "us-east-1"` and `records`.
- Four records came back, not three. Each has `record`, `name`, `type`, `value`, `status`, `ttl: "Auto"`, and `priority` on the MX:

| record | type | name | value |
| --- | --- | --- | --- |
| DKIM | TXT | `resend._domainkey.dh-mail-test` | `p=MIGf…` (one string, 216 characters) |
| SPF | MX | `send.dh-mail-test` | `feedback-smtp.us-east-1.amazonses.com`, priority 10 |
| SPF | TXT | `send.dh-mail-test` | `v=spf1 include:amazonses.com ~all` |
| SPF | CNAME | `rsend.dh-mail-test` | `send.forge.rmta.net` |

- A `name` is relative to the apex (`suits-sandals.com`), not to the domain asked for. The full name is `<name>.<apex>`.
- The MX value has no dot at its end. The TXT values have no quotes.
- The same `POST` a second time answers 403 `validation_error`, "The … domain has been registered already." So a command that may run twice reads `GET /domains` first and never relies on the create.
- `DELETE /domains/<id>` answers 200 `{ deleted: true }`.
- The free plan holds 3 verified domains (Resend's documentation, "Account quotas and limits"). This account holds one.

## (b) The records on DNS, and how long verification takes

Cloudflare: worked. Vercel DNS: untested.

- Cloudflare: `POST /zones/<zone>/dns_records`, one call per record, with the token in the studio folder. The zone id is read from `GET /zones?name=<apex>`. Sent: the full name, `ttl: 1` (automatic), the TXT content inside double quotes, `priority: 10` on the MX, and `proxied: false` on the CNAME. All four answered 200. A `comment` on each record marks it as made by Design Hub.
- `POST /domains/<id>/verify` answers 200 with `{ object, id }` only. It starts the check and says nothing about the result.
- `GET /domains/<id>` then shows `status` on the domain and on each record: `not_started`, then `pending`, then `verified`.
- Time: the CNAME was `verified` 41 seconds after the records were written, and the whole domain between 63 and 82 seconds. One run, one zone. The records were served by Cloudflare's nameservers and by 1.1.1.1 and 8.8.8.8 inside the first minute.
- Removal: `DELETE /zones/<zone>/dns_records/<id>` per record, by the ids the create answered with. A read by `name.endswith` showed none left.
- Vercel DNS: `sas-team` lists `suits-sandals.com`, but its nameservers are Cloudflare's, so Vercel serves no zone for it. Nothing was made or bought. `Dns.records` on Vercel DNS stays "print and stop" in slice 4.

## (c) A send-only key limited to one domain

Worked.

- `POST /api-keys { "name": "…", "permission": "sending_access", "domain_id": "<id>" }` answers 201 with `{ id, token }`. The token is shown this once.
- The key can be made while the domain is still unverified. A send with it then answers 400, "The associated domain with your API key is not verified…", with no `name` field.
- With the domain verified, the key sends from that domain only. From another verified domain of the same account it answers 403, "This API key is not authorized to send emails from suits-sandals.com", with no `name` field.
- It reads nothing: `GET /domains` and `GET /api-keys` answer 401 `restricted_api_key`. So the deployed site cannot ask Resend anything. It can only send.
- `GET /api-keys` with the full key lists `id`, `name`, `created_at`, `last_used_at`. No token, no permission and no domain: an earlier run's key is found by its name alone.
- `DELETE /api-keys/<id>` answers 200 `{ deleted: true }`. The next send with that key answers 401 `validation_error`, "API key is invalid", at once.

## (d) A send and its answers

`POST /emails { from, to: [..], subject, text, html }`. Worked.

| Case | Status | Body |
| --- | --- | --- |
| Good send | 200 | `{ "id": "<uuid>" }` |
| Same `Idempotency-Key`, same body | 200 | the first mail's `id` again. No second mail is made |
| Same `Idempotency-Key`, other body | 409 | `invalid_idempotent_request`. The key is held 24 hours |
| Domain not verified, or not on the account | 403 | `validation_error`, "The … domain is not verified…" |
| `to` malformed (`not an address`, `someone@invalid`) | 422 | `validation_error`, "Invalid `to` field…" |
| `subject` missing | 422 | `validation_error`, "Missing `subject` field." |
| Key wrong or deleted | 401 | `validation_error`, "API key is invalid" |
| Limited key, another domain | 403 | no `name` (see c) |
| Limited key, its domain unverified | 400 | no `name` (see c) |
| An address that bounces (`bounced@resend.dev`) | 200 | `{ id }`. The bounce shows only later, as `last_event: "bounced"` on `GET /emails/<id>` |
| Day's allowance spent | 429 | `daily_quota_exceeded`. **Not observed**, from the documentation |
| Month's allowance spent | 429 | `monthly_quota_exceeded`. **Not observed**, from the documentation |
| More than 10 requests a second | 429 | `rate_limit_exceeded`. **Not observed**, from the documentation |

- The idempotency key is the header `Idempotency-Key`. A send without it is always a new mail: three sends in a row with a malformed header made three mails.
- So "sent" is a 200 with an `id`. It never means the mail arrived (section 3 of the plan says the same).
- Every answer carries `ratelimit-limit: 10`, `ratelimit-remaining` and `ratelimit-reset: 1`. The limit is 10 requests a second for the whole account, so it is shared with `sas-site`. A 429 also carries `retry-after` (documentation).
- The free plan's 100 a day and 3,000 a month count sent and received mails, and each recipient of one mail counts as one. The day resets at midnight UTC (documentation).
- Reading mails back (`GET /emails`, `GET /emails/<id>`) needs the full key.

## (e) A send started after the response, from the site's middleware

Worked, on a scratch site built like a studio site: `framework: null`, `proxy.entrypoint: "proxy.ts"` in `vercel.json`, Node, `@vercel/functions` 3.x.

- The middleware called `waitUntil(promise)` from `@vercel/functions` and returned its `Response` straight away. The promise waited 4 seconds, then called Resend by `fetch` with a 5 second `AbortSignal.timeout`.
- The response came back in 0.21 seconds, stamped 01:39:43.728. Resend made the mail at 01:39:47.902, 4.2 seconds after the answer, and delivered it.
- So work handed to `waitUntil` in routing middleware runs to its end after the response, for at least 4 seconds, on the free allowance. One run. What happens past the function's time limit was not tried.
- The site's log names the runtime `serverless-middleware`. Its env held a send-only key and a sender, set with `vercel env add <NAME> production --scope sas-team` reading the value from stdin.

## (f) A domain the account already has verified

Worked, read only.

- `GET /domains` answers `{ data: [ { id, name, status, created_at, region, capabilities } ] }`. `suits-sandals.com` is there with `status: "verified"` and `capabilities.sending: "enabled"`.
- `GET /domains/<id>` adds `records`, each with its own `status`. This older domain has three records (DKIM TXT, SPF MX, SPF TXT) and no CNAME, and all three are `verified`.
- The match is by `name` in the list: the sender's domain, or a parent of it, with `status: "verified"`. No DNS is read to decide.
- For Suits & Sandals, step 2 of "Turning it on" finds the domain verified, so the command writes no record and goes to the send-only key.

## What the build takes from this

- The adapter (3a) maps: 200 with an `id` to `sent`; every other status, the 4xx above, 429 and 5xx, to `refused`; no answer in 5 seconds or a network error to `down`. Two errors have no `name`, so the status is the thing to read, never the name alone.
- A failed key (401) and a spent allowance (429) both look the same to a person, as E7 wants: the page never changes.
- The code mail's idempotency key (person id and code hash) makes a second press a single mail, for 24 hours.
- The site cannot check its own mail health by asking Resend (c), so "When mail breaks" has to be the recorded answer of each send, as planned.
- `studio email` (4) writes four records, not three, and must handle a CNAME. Its full name is `<name>.<apex>`.
- `studio email` finds an earlier send-only key by name, makes the new one, then deletes the old: a deleted key dies at once, so the site is redeployed with the new key before the old one is removed.
- `vercel project rm` takes no `--yes` on CLI 59. The scratch project was removed with `vercel api -X DELETE /v9/projects/<id>?teamId=<team id>` on a checked id.
