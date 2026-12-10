# Analytics: see how clients and the studio use the hub

Status: planned, nothing built. Two slices. Answers A1 to A4 are Miles's; the rest follow from them and from the code.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), and the code this plan touches: `server/mailer.ts` (`chooseMailer`, the pattern for an optional provider read from the site's env), `server/api.ts` (the `me` query), `scripts/studio.ts` (`studio email`, the pattern for a command that writes the studio's `.env`, sets the site's env and deploys), `shell/main.tsx` and `shell/hub.ts` (where the hub learns who is signed in), `shell/studio/page.tsx` (the studio page's same read).

## 1. Problem and success

A studio shares prototypes with a client and then learns nothing until the client comments. It cannot tell whether the client opened the latest share, which prototypes, states and variants they looked at, or where they got stuck. Miles also has no view of how people use Design Hub itself: which features earn their place, which are ignored, where people stall. Both questions are answered by the same data from the same pages, since Miles's studios are where Design Hub is used today.

Later work, user testing above all, needs the same footing: one place events go, one person id, one set of property names.

| It is working when | Proved by |
| --- | --- |
| A studio owner turns analytics on with one sentence to Claude, and off the same way | `studio analytics` tests: the key lands in the `.env` and on the site, `--off` takes both away; a run on the test studio `dh-test` |
| A signed-in person's visit shows in the studio's PostHog: who, which client, project and prototype, from which build | Browser check on `dh-test` with a real PostHog project: pageviews arrive with every property of section 3 |
| A session can be watched back, with typed text hidden | A recording of the check above plays; the comment box's text shows as masked |
| A studio with analytics off loads nothing from PostHog and sends nothing | API test: `me` carries no `analytics`; the browser check on a studio without a key shows no request to PostHog |
| Local work is never tracked | `design-hub dev` and `pnpm dev` send nothing, whatever the shell's env holds: the dev server's `me` carries no `analytics` |
| Nothing new needs a paid plan | PostHog's free tier (1M events, 5,000 recordings a month), no Vercel change, no group analytics |

## 2. Decisions

| # | Decision | Reason |
| --- | --- | --- |
| A1 | Analytics is a studio setting. One PostHog project per studio sees every client and project on its site, each event tagged with them. Turning it on or off needs no re-share of any project. | One studio site serves every client's hub (studios.md). A key per project would mean a share per change and a PostHog project per client. |
| A2 | Product analytics for Design Hub itself is Miles's studios pointing at his PostHog. No data leaves anyone else's studio, and the CLI sends nothing. Telemetry from other studios waits until there are other studios, and then is opt-in. | His studios are where Design Hub is used today. Collecting from installs he does not own needs consent this plan does not need yet. |
| A3 | Every signed-in person's session is recorded, studio people and clients alike, with typed input masked. Recordings are filtered by person kind in PostHog. | Shows how clients move through prototypes and how the team uses the hub. 5,000 recordings a month covers a studio. |
| A4 | Design Hub shows no notice to clients. The studio tells its clients itself, outside Design Hub. The studio README says so in one line beside the command. | Miles's choice. A studio already has a relationship and a contract with each client. |
| A5 | The browser learns the setting from the `me` answer it already asks for: `analytics: { key, host }` for a signed-in person on a site that has a key, absent otherwise. No new endpoint, no build-time key. | One read on every load already exists. A key baked into builds would need a re-share to turn off. |
| A6 | The site reads `POSTHOG_KEY` and `POSTHOG_HOST` from its own env only, through one function, `chooseAnalytics(env)`, as `chooseMailer` does. The dev server never calls it. | Miles's shell exports keys of its own; a dev server that read `process.env` would track local work (as TypeSafe once nearly did). |
| A7 | PostHog loads only when the `me` answer carries a key, by a dynamic import, so a studio with analytics off ships its code in a chunk nobody fetches. Gate pages (sign-in, link, code, connect) never load it: their CSP allows no script but their own, and stays that way. | Off means off. The gate's strict policy is a security boundary worth more than a sign-in funnel. |
| A8 | The person id is the store's person id. Person properties: name, kind (`studio` or `client`), and the client's slug for a client. Never an email, a GitHub username or a comment body. | Enough to know who without copying contact details into a third party. Names are already what the studio sees. |
| A9 | Event properties, not PostHog groups, carry the client and project. | Group analytics is a paid add-on; filters on a property answer the same questions. |
| A10 | The browser posts straight to PostHog. No reverse proxy. Ad blockers will drop some visits. | A proxy runs the studio's `proxy.ts` on every event batch and needs a gate exception. Named here so it can be chosen later (section 6). |
| A11 | A small fixed set of named events (section 3) beside autocapture and pageviews. Their names and properties live once, in `core/analytics.ts`, and the shell sends only those. | Autocapture finds clicks; named events answer the questions that matter without decoding CSS selectors. One list is what user testing will extend. |
| A12 | Kit components (Variants, dials, ViewTools) carry `data-ph-capture-attribute-*` attributes, so autocapture records which variant, dial or tool was used. The kit imports nothing for analytics. | The kit is public API a project may shadow; an attribute costs a shadowing project nothing and breaks nothing. |

## 3. Settled designs

**Turning it on.** The owner says "turn on analytics for my studio" and pastes a PostHog project key. Claude runs:

```bash
design-hub studio analytics --studio <slug> --key phc_… --region us   # or eu
design-hub studio analytics --studio <slug> --off
```

The project key is a public token (it ships in every page that loads PostHog), so it is a flag, not a file. The command checks its shape (`phc_` then letters and digits), writes `POSTHOG_KEY` and `POSTHOG_HOST` (`https://us.i.posthog.com` or `https://eu.i.posthog.com`) to the studio folder's `.env`, sets both on the site, and deploys, as `studio email` does. `--off` removes both and deploys. It answers one JSON object: `{ studio, analytics: "on" | "off", host }`. A self-hosted PostHog takes `--host <https URL>` in place of `--region`.

**What the browser does.** `shell/analytics.ts` holds `startAnalytics(me)`, called once where the hub and the studio page read `me`. With no `analytics` in the answer it returns and does nothing. With one it imports `posthog-js` and calls `init` with:

| Option | Value | Why |
| --- | --- | --- |
| `api_host` | the answer's host | |
| `person_profiles` | `'identified_only'` | Every person is signed in and identified, so no anonymous profiles. |
| `capture_pageview` | `'history_change'` | The hub routes by path and the guide by hash; both fire a history event. |
| `autocapture` | on | Clicks, rage clicks and dead clicks for heatmaps. |
| `session_recording` | `maskAllInputs: true` | A3. |
| `disable_surveys` | true | Not used yet; user testing turns it on. |

Then `identify(person.id, { name, kind, client })` and `register` of the super properties below. `track(event, props)` is a no-op until `startAnalytics` has run, so callers never check.

**Super properties, on every event.**

| Property | Value |
| --- | --- |
| `studio` | The studio's slug |
| `site` | `studio` on the studio's own host, else the client's slug |
| `client` | The client in scope, on a client host |
| `project` | The project slug, when the page is under one |
| `prototype` | The prototype slug, when one is open; cleared when it closes |
| `person_kind` | `studio` or `client` |
| `client_view` | true while Studio's Client view is on |
| `build` | The project's build id, when the page knows it |
| `hub_version` | Design Hub's version, from the build line |

`prototype` and `client_view` change as the person moves; the shell re-registers them on route and on the switch.

**Named events (slice 2).** These answer the studio's questions without reading selectors.

| Event | When | Properties beside the super ones |
| --- | --- | --- |
| `comment_added` | A thread or a reply is sent | `audience`, `kind`, `reply` (bool) |
| `thread_resolved` | A thread is resolved or reopened | `resolved` (bool) |
| `client_view_switched` | Studio turns Client view on or off | `on` (bool) |
| `prototype_audience_set` | A prototype is marked internal or client-facing | `audience` |
| `prompt_copied` | Any Copy-prompt button (Work on this, update, people) | `prompt` (which one) |
| `state_opened` | A prototype's state is picked | `state` |

**The questions it answers, as a starter dashboard.** Built in the studio's PostHog by Claude through the PostHog MCP after slice 2, not in code:

- Did the client open the latest share? Pageviews by `client` and `build`.
- Which prototypes and states do clients spend time on? Pageviews and `state_opened` by `prototype`, `person_kind = client`.
- Which hub features get used? Each named event per week, split by `person_kind`.
- Where do people stall? Rage and dead clicks by page; recordings filtered to them.

## 4. Risks and edge cases

| Case | What happens |
| --- | --- |
| An ad blocker blocks PostHog | That visit is missing. The hub works as before: `startAnalytics` catches a failed import and stays a no-op. |
| PostHog is down or slow | posthog-js queues and drops; nothing in the hub waits on it. |
| A client's recording shows another client's work | Cannot: a client's page only ever holds their own client's work (the gate and the service decide). A recording shows what the person saw. |
| A studio person's recording shows internal comments | Yes, to whoever opens the studio's PostHog, which is the studio. |
| The studio runs an older site than the projects' hub | `me` without `analytics` reads as off. The hub never fails on its absence. |
| A project shadows a kit file | It loses the capture attributes on that file and nothing else. |
| Miles's two studios share one PostHog project | Works: `studio` tells them apart. |
| Free-tier limits | PostHog stops ingesting past the month's quota unless billing is set; the hub is unaffected. |

## 5. Slices

Each slice ends with `pnpm check`, `pnpm test`, `pnpm quality` and `release-check` clean, and is a release of both packages.

**Slice 1: on, identified, recorded.** `core/analytics.ts` (event and property names, the key and host checks), `server/analytics.ts` (`chooseAnalytics`), `analytics` on the `me` answer for a signed-in person, `shell/analytics.ts` with pageviews, autocapture, recording and super properties, called from the hub and the studio page. `studio analytics` with `--key`, `--region`, `--host` and `--off`. `posthog-js` added to the package's dependencies. The studio README's line (A4) and a line in the `miles-design-hub` skill so Claude knows the sentence. Done when the section 1 rows for turning on, pageviews, recordings, off and local work pass on `dh-test`.

**Slice 2: named events and the kit's attributes.** The six events of section 3, sent through `track`. `data-ph-capture-attribute-*` on Variants, dials and ViewTools. Then the starter dashboard in Miles's PostHog, made through the MCP. Done when each event shows in PostHog with its properties from a browser check on `dh-test`, and the dashboard answers its four questions from that data.

UI gate: slice 1 adds no visible UI. Slice 2 adds attributes and calls only, so it needs the browser check, not a design review.

## 6. Later, and what this plan keeps ready for it

None of these is built. Each names what it would reuse.

| Later | What it reuses | What it would add |
| --- | --- | --- |
| User testing: a studio sets a task, a client does it, the studio watches | The person id, `track`, recordings, the event list in `core/analytics.ts` | A `test` super property naming the session's test; PostHog surveys turned on; task start and finish events, recorded server-side through the review API so an ad blocker cannot drop an outcome |
| Telemetry from other studios (A2) | The same events | A Design Hub PostHog project, an opt-in on `studio create`, anonymous ids |
| CLI and Mac events (shares, joins) | `chooseAnalytics` | Server-side capture from `/api/mac`, by person id |
| A reverse proxy (A10) | | A `/_ph/` path the gate lets through, rewritten to PostHog, and its cost on the studio's free plan measured first |
| A notice or an opt-out for clients (A4) | `startAnalytics` | A line on the sign-in page and a person setting `startAnalytics` reads |
