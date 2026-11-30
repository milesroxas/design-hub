# Studios: one hub per client, on any provider

Status: ready to build. Nothing is open. Collaboration slice 7 (email sign-in) waits until this plan has shipped, and is then built on studio people.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), and in `collaboration.md` sections 10 to 13, which record how the gate, the session, the store and the build boundary work today. This plan changes those; it does not repeat them.

## 1. Goal

Today one project is one Vercel project, one store, one address and one people list. After this plan:

| Must be true | Proved by |
| --- | --- |
| A client signs in once and sees every project they have with the studio | Deployed walkthrough: one link, the client's hub lists their projects, each opens |
| No client reaches another client's anything | Service and gate tests: a session for client A, on client B's host or naming B's ids, gets the same 404 or `not_found` as an unknown id, on every op; A's token never verifies on B's host |
| Two studios share nothing | Two deployed studios have no secret, store, account or env var in common |
| Any apex domain works | Setup passes on Vercel DNS (wildcard), Cloudflare DNS (API), and any other provider (a record printed for a person to add) |
| A studio picks its database | One conformance suite over `KV` passes for every adapter; the gate and service suites run on each |
| A new client takes one command | `design-hub client add` makes the client, its address and DNS record, and prints the first sign-in link |

## 2. Rules

| # | Rule |
| --- | --- |
| S1 | A **studio** is the tenant: one hosting account, one database, one file store, one `GATE_SECRET`, one apex domain. Studios share nothing. |
| S2 | A studio has **clients**; a client has **projects**. A Client person belongs to one client and sees every project of it. A Studio person sees every client. |
| S3 | A client's address is `<client>.<apex>`; a project is `/<project>/` below it. Studio people use `studio.<apex>`. Never one address or sign-in per project. |
| S4 | No account across studios. A person in two studios is two records. A machine keeps a local list of its studios. |
| S5 | The client boundary is code: the client is in every store key, signed into the session, and checked against the request's host on every request, in the gate and again in every function. No function trusts a header the gate set. |
| S6 | One **studio site** per studio serves everything: the gate, the review API, each client's hub, the studio hub and every project's files. A project stays its own repo and publishes its build into the studio. |
| S7 | Providers sit behind four ports: database (`KV`), files (`Files`), host, DNS. First adapters: Upstash; Vercel Blob (private); Vercel host; Vercel DNS, Cloudflare DNS, manual. Then Postgres (Neon, Supabase, any Postgres). |
| S8 | One database and one file store per studio, never per project. |
| S9 | With per-host DNS a client's subdomain is public (certificate logs). `client add` says so and takes `--host <codename>`. A wildcard logs only `*.<apex>`. |
| S10 | A host that is not a known client gets the same 404 as an unknown path. A client host never serves anything that lists other clients. A signed-out page on a client host is today's sign-in page, word for word, with no client name on it. |
| S11 | Start clean. No migration code. `carbon-signal-design` and `hub-e2e` keep no links, sign-ins, people or comments. Carbon Signal is shared into the Suits & Sandals studio at a preview address only. Moving its real address is not part of this plan: Miles does it himself once email sign-in is set up, and no slice does it or asks about it. |
| S12 | Studio is the only deployed mode once slice 5 ships. `bootstrap --vercel` and `--review` are removed, not kept beside it. `design-hub dev` stays as it is: no gate, the local store. |
| S13 | Default access length resolves person, then client, then studio, then `3m`. |
| S14 | A studio runs on free plans: Vercel Hobby, Upstash free, Vercel Blob free. No feature may need a paid plan. Design Hub is a free tool, and a client only comes in to comment. |

## 3. Settled designs

These were the open questions. Build them as written.

**How a build reaches the studio (was Q1).** `share` builds the project with base `/<project>/` and uploads `dist/` to the studio's file store under `c/<client>/<project>/<build>/…`, where `<build>` is a new random id per share, never a counter: an id must not come back for the life of the store, even after a project is deleted and made again. When every file is up, it writes `<build>` on the project's record. The studio site reads that pointer and serves the file through the `Files` port. So a share is atomic, a half-finished upload is never served, and the last 3 builds are kept and older ones deleted. No project has a deployment of its own.

**The studio site** is a thin folder, like a project: one-line entry files that import from the package, a `vercel.json`, a `studio.json` (slug, apex, providers; no secrets) and a gitignored env file. `studio create --dir <path>` scaffolds it from `templates/studio/` and deploys it. Its hub pages (client hub, studio hub) are built from `shell/`. A package upgrade reaches it by `design-hub studio deploy`.

**A project knows its place** from `.design-hub/studio.json` (studio slug, client, project), written by `project link` and committed. The machine finds the studio folder, and so its credentials, through `~/.design-hub/studios.json`.

**Cost per request.** The host-to-client lookup is cached in memory for 60 seconds per instance, so archiving a client takes effect within 60 seconds. The session check stays at one store read per 5 minutes. A file is served `private, no-store` with no `ETag`, as the hub is today: every view reads the file from the store, and there is no repeat-load 304. Miles chose this after slice 1: on Vercel the cheap repeat needs a relayed header, a second source for the etag and another way to reissue the session, and each fails without a visible sign. The cost is a cap on a free plan of about 4,500 to 9,000 full project views a month for a studio (`studios-findings.md`, section 4). The 304 can be added later if a studio meets that cap.

**Before sign-in (was Q5).** Nothing beyond today's page (S10).

**Personal studio's account (was Q3).** Miles's own paid Vercel account, separate from `sas-team`. Nothing to buy.

**Names that are never a slug.** Client: `studio`, `www`, `api`. Project and prototype: every first path segment the gate answers (`invite`, `api`, `_gate`, `_p`, `assets`, `guide`, `index.html`, `favicon.svg`).

## 4. Contracts

```ts
// core/review/model.ts
type Client  = { slug: string; host: string; name: string; access: Access | null; createdAt: string; archivedAt: string | null };
type Project = { slug: string; client: string; name: string; build: string | null; createdAt: string };
type Person  = { /* as today */ client: string | null };      // null: Studio, every client
type Scope   = { client: string; project?: string };

// core/review/policy.ts
function inScope(actor: Person, scope: Scope): boolean;       // Studio, or actor.client === scope.client
// can() calls inScope first. Out of scope answers not_found, the same as an unknown id, never forbidden.

// core/review/store.ts: prefix hub4:, every key built from a scope by one function
//   studio:  studio:people, studio:revoked, studio:epochs, studio:links, studio:settings, clients, hosts
//   client:  c:<client>:people, :revoked, :epochs, :links, :projects
//   project: c:<client>:p:<project>:audiences, :counters, :comments:<prototype>, :controls:<prototype>
// Field shapes inside each key do not change (dial:<id>, variant:<name>, <prototype>:internal).

// core/review/service.ts: every method takes a Scope. The API builds it from the host and the `project` parameter.

// server/session.ts
type Gate = { secret: string; site: string; client: string | 'studio' };
// p5.<id>.<epoch>.<kind>.<client>.<expires>.<checkedAt>.<sig>, client signed. Cookie stays __Host-, host-only.
// p4 and older never verify (S11).

// ports
interface KV    { /* as today: hget, hset, hdel, hgetall, hincrby, sadd, smembers */ }
interface Files { put(path, body, type): Promise<void>; get(path): Promise<{ body; type } | null>; list(prefix): Promise<string[]>; remove(paths): Promise<void> }
interface Dns   { mode: 'wildcard' | 'per-host' | 'manual'; ensure(host: string): Promise<'added' | 'exists' | { record: string }> }
interface Host  { link; setSecret; deploy; addDomain; provisionDatabase; provisionFiles }   // scripts only

// core/prototype.ts: the one place a path is read
function routeOf(host: string, pathname: string): Route;      // replaces prototypeOfPath; keeps its fail-closed path rules
```

Request flows:

- **`acme.<apex>/rebrand/x`.** Host names client `acme`; unknown or archived is the plain 404. Session: the token must be signed to `acme`, or be Studio's. Stale token: the store check as today, which also compares `person.client`. `routeOf`: project `rebrand` must belong to `acme`; the prototype audience is checked as today. Then the file is read from `c/acme/rebrand/<build>/…`.
- **Studio opens a client.** `studio.<apex>` writes a one-time handoff record (one client, 60 seconds) and redirects to `<client>.<apex>/_gate/handoff/<token>`. The client host claims it with `hdel`, as a link is claimed, and sets its own Studio cookie.
- **Any API op.** `actorFrom`, then `Scope` from host and `project`, then the service, where `inScope` and `can` decide.

The `KV` port stays Redis-shaped. Postgres is one table `(key, field, value)`: `hincrby` is `UPDATE … RETURNING`, `hdel` returns its row count. Cloudflare KV cannot claim a link atomically, so it is never an adapter.

Archiving a client or deleting a project removes its keys and its files, so a slug used again starts clean.

## 5. Slices

Each slice works end to end and leaves `pnpm check`, `pnpm test` and `pnpm quality` green. One commit per package, on main. A slice over 3,000 changed lines is cut into parts before it is built (section 6, step 0). Test deployments go in `sas-team` only, never `o-linn-team`.

Releases: slices 2 to 4 are committed but not published, since each alone would sign every deployed person out for no gain. Publish after slice 5 (the first release a project can use), after 6, and after 7. Both packages publish at one version.

| # | Delivers | Checks that must pass | Files |
| --- | --- | --- | --- |
| 1 | Learning tests, output kept in `docs/plans/studios-findings.md`: (a) a private Vercel Blob store read and streamed by a function behind middleware, with timings; (b) a wildcard domain on a Vercel DNS apex; (c) a per-host domain on Cloudflare through its API. | (a) passes if the store is unreadable without the token and a 200 KB file's median first byte is under 400 ms. Every test also records whether it worked on a Hobby account (S14). If (a) fails, or anything needs a paid plan, stop and ask Miles (section 7). | scratch projects in `sas-team` |
| 2 | The scoped store and rules: `hub4:` keys, `Scope` on every service method, `Person.client`, `inScope`, the `p5` token, the reserved names. A site still runs as one fixed client and project. | `policy` table with the scope row; `service.test.ts`: every op from a client-A actor on a client-B scope answers like an unknown id; `session.test.ts`: A's token fails on B; a `KV` conformance suite on the memory store and the fake Upstash; `design-hub new invite` is refused | `core/review/*`, `core/prototype.ts`, `server/{api,session,local}.ts` |
| 3 | The hub under a base path: the API path, `/_p/`, the registry base and every `href="/"` in `shell/` become relative to the build's base. | The build tests (`REFUSED`, `LEAKS`, `BUILDS`) pass with base `/x/`; a base of `/` builds byte for byte as before | `shell/*`, `vite/*`, `core/prototype.ts` |
| 4 | The studio site: `templates/studio/`, the gate by host, `routeOf`, the `Files` port with the Vercel Blob adapter and an in-memory one, files served by build pointer, the client hub listing projects, the API scoped by host. One test studio in `sas-team` with two clients, set up by hand with scripts the findings file records. | `proxy.test.ts`: unknown host is 404; a cross-client cookie is the sign-in page; another client's project is 404; a file of a build that is not the pointer's is 404; the files function alone, without the gate in front, refuses the same requests; a file response is `private, no-store` with no `ETag` | `vercel/*`, `server/*`, `core/*`, `shell/*`, `templates/studio/` |
| 5 | The commands: `studio create | deploy | link`, `client add | archive | access`, `project link`, `share` into a studio, the studio list, the DNS adapters, `bootstrap`'s deploy flags removed. Carbon Signal shared into the Suits & Sandals studio at a preview address (S11). Docs and skills follow. **Publish.** | One test per command with a fake host, DNS and file store; `share` keeps 3 builds and gives each a random id; after `studio deploy` no older deployment of the studio site can be reached (`studios-findings.md`, section 1, pinning); `release-check`; the deployed walkthrough in section 1 | `scripts/*`, `scripts/lib/*`, `skills/miles-deploy`, `template/`, `SCRIPTS` in `scripts/skills.ts`, `docs/guide/sharing.md` |
| 6 | The studio hub on `studio.<apex>`: every client, their people and projects, the People tab per client, the handoff. **Publish.** | `proxy.test.ts`: a handoff works once, only on its client host, and not after 60 seconds; a Client cookie on `studio.<apex>` is the sign-in page | `shell/*`, `vercel/*`, `server/session.ts` |
| 7 | The ports opened: the gate free of `@vercel/functions` behind a thin Vercel adapter, the host port in `scripts/`, the Postgres adapter. A second studio on `milesroxas.com` on its own account. **Publish.** | The `KV` conformance, gate and service suites pass on Postgres; listing both studios' env vars shows nothing in common | `server/stores/*`, `vercel/*`, `scripts/lib/*` |

Shipped: slice 1. All three tests passed on paid teams; the record is `studios-findings.md`, to be read before slices 4, 5 and 7. Decided in the build: test (b) ran one level below the apex, as `*.dh-test.milesroxas.com` on the personal account, because `sas-team` holds no apex on Vercel DNS; nothing ran on a free account, since none exists, so every S14 answer is from Vercel's docs; Miles decided S14 stands although Vercel's free plan is for "personal or non-commercial use". Decided after the build, by Miles: keep it simple, so files are sent fresh each time and there is no repeat-load 304 (section 3). What the findings say about `If-None-Match`, the relay header, etags and what a 304 drops is background only. Carried into this plan from the findings: a random build id that never comes back (section 3), and `studio deploy` putting older deployments out of reach, since a signed-in request can pin one up to 12 hours old (slice 5). On a free plan: about 45 shares and about 4,500 to 9,000 full project views a month.

Shipped: slice 2. One review round, no findings. Decided in the build: the fixed scope is `{ client: 'site', project: 'site' }` (`SITE_SCOPE` in `server/session.ts`), used by the gate, the API, the dev server and the CLI until slice 4; Studio people live under the `studio:` keys, a scope finds its own client's people first and then the studio's, and `listPeople` gives the scope's Client people plus every Studio person; a profile never stores `client`, which comes from where the record lives, and a profile in the wrong place is no person; one more key, `c:<client>:p:<project>:prototypes`, holds the prototypes with comments; default access stays studio-wide (`studio:settings`) until slice 5; a token is signed to the gate's client, a Studio person's too, so a Studio token from client A does not verify on B (stricter than "or be Studio's" in section 4, and what the handoff in slice 6 needs); out of scope, an op by id answers the unknown-id error, a lookup (`locate`, `sessionPerson`, `peekLink`, `useLink`) answers `null`, and a list op answers `not_found`; the shell's `can()` takes the person's own client as its scope, for which buttons show only; `/invite/<malformed>` maps to no prototype. For slice 4, from the review: build the gate's client and the API's scope from one host lookup, never two; refuse a bad `project` slug with a 404 before the service, since a bad key part throws and today answers 503; never build a scope from an unknown host.

Shipped: slice 3. One review round, no findings. Decided in the build: Vite's `base` is the one source of the base, set by `hubConfig({ root, base: '/<project>/' }, 'build')`, which is what `share` calls in slice 5, and no command or flag was added; a base is `/` or `/<project slug>/` and anything else is refused; the shell builds its paths from `import.meta.env.BASE_URL`, which folds to the old text at `/`; `kit/dials.tsx` changed too, outside the row's files, since it holds the "All prototypes" link, so a project that shadows it with an older copy keeps a link to the host root; `core/prototype.ts` did not change; the walkthrough links and the page-path read test `BASE_URL === '/'` in place, since a shared helper changed how the build splits its files and so the bytes at `/`; the three build tables run at `/` and at `/x/`, and a new test scans a `/x/` build for a root path outside `/x/`, which catches the forms this slice fixed but not every form (`location.assign('/')` passes it). "Byte for byte" was judged against a set: the unchanged tree already builds to two or more outputs run to run (a Rolldown flag in one shared chunk), and every build after the change equalled one of them. For slice 4, from the review: a sign-in link from the server is `/invite/<token>` at the host root, so the client host's gate answers it, not the project; every project build still carries `_gate/geist.woff2`, while the gate's pages ask for it at the host root, so the studio site serves the font; a comment's anchor stores the full page path, base included; an author's `guide.md` link written from the root is copied as written; two projects of one client share an origin, and so the hub's `localStorage` keys.

Shipped: slice 4. Three review rounds; the last had no findings. Round one found that a tab or newline in a file path walked out of the build folder, round two that the review function alone told a signed-out caller which projects exist; both are fixed with tests that failed first. The test studio is `dh-test-studio` in `sas-team`, with clients `acme` and `bravo` on two `vercel.app` hosts; its record is `studios-findings.md`, section 5, and every check passed on the live site. Decided in the build: the single-site gate and API (`createProxy`, `reviewFunction`, `SITE_SCOPE`) stay beside the studio ones until slice 5 removes them; the gate rewrites `/<project>/<file>` to `/api/files?path=…` and `/<project>/api/review` to `/api/review?…&project=<p>`, over any `project` the caller sent; the files function and the review function each run the gate's own check, in the order host, session, project, so a caller out of scope gets one 401 whatever the project, and a stale session is checked against the store in both; one rule (`isSegment`) says what a path segment may hold, and anything else, a control character, `%`, `?`, `#` or a backslash, is the plain 404 before a store is asked, with a second guard in the Blob adapter; a missing path with no `.` in its last segment gets the build's `index.html`, and a missing file is 404; a project with no build is 404 everywhere and is not listed; a new policy action, `setup`, Studio only, guards adding clients and projects and setting a build; `clientOfHost` needs the host entry and the client record to agree and the client not archived, unknown hosts are cached too, the cache holds 500 hosts, and a store failure is never cached; the host is read from `x-forwarded-host`, then `Host`, then the URL, lower case, no port, with a dot; a build id is `[a-z0-9]{16,64}`; a studio site that is not set up says only "This site is not set up yet."; the client hub is headed "Projects", shows slug and name only, and says "You are signed out" on a 401; new package surface: a `./studio` export, `buildHub`, `studioConfig` and `buildStudio` from `./vite`, and the dependency `@vercel/blob`; the seed is a script in the studio folder, one project per client, and a second build is published with `publishBuild`. Decided by Miles: the test studio shares the free `hub-e2e-review` database, since the Marketplace gives a team one free Upstash database; so a real second studio on a team needs its own Upstash account or a paid plan (S14, slice 7). Not built, since they are for speed or cost only: project records kept in memory, the gate leaving the project check to the files function, a smaller client hub bundle. For slice 5, from the reviews: `client add` must check the host (under the apex, never the apex, `studio.` or `www.`) and claim a host atomically, since `addClient` reads then writes; a token is signed to the client slug only, so an archived client's slug used again takes old tokens for up to 5 minutes; `share` must skip dotfiles and clean up a build that fails part way; add one POST row to the test that holds the review function's session-first order; `shell/hub.ts` and `shell/controls.ts` still read the gate's text 401 as "no API"; while the test studio shares a database with `hub-e2e`, Studio people and links are one set for both. For slice 6: no project page links back to the client hub at `/`.

Shipped: slice 5, as 0.11.0. It came to about 6,000 lines, so it was built in three parts: 5a the `studio` and `client` commands, 5b `project link` and `share`, 5c the single-site mode removed with the docs, skills and version. Decided in the build: a database belongs to one studio and says so (`hub4:studio:mark` holds the `id` in `studio.json`; every command checks it where it opens the store; `studio create` refuses another studio's database); `KV` gains `del`, `hsetnx` and `delPrefix`; a client op needs the client's live record, read once per review API op; a scope is swept by key prefix, and `client add` clears the client's files too, so a slug used again starts clean; an archived slug or host waits 2 minutes before it is used again; the client's `createdAt` is in the token's signed message, the token's text unchanged; `client add` writes the client, waits until the zone's own nameservers serve the host, asks the host for a proof only this studio's gate can answer (`/_gate/proof/<ask>`), and only then makes links; a client is added once `provenAt` is set, and until then gets no project, build or link; `studio create` and `studio deploy` install and build in the folder first, since Vercel needs the lockfile; a linked call runs only when the folder is linked to the studio's project and team by id, and the CLI's project and team env vars are stripped; `studio deploy` deletes every other deployment with `vercel api -X DELETE` and the CLI's flag that skips its confirmation, on a checked id, and fails unless one deployment is left; `--database <name>` connects a database the team has, and a new one is only ever asked for on the free plan; the link is `.design-hub/studio.json` with `{ studio, id, client, project }`; a build id is 32 random hex characters, builds are numbered in the store, a build started before the live one never goes live, and the three kept are the live build and the two before it; `people` and `comments` use the studio's store only in a linked project, the local store anywhere else, and refuse in a studio folder; `site` is a reserved client name, kept for the dev server's scope; `skills`, `upgrade` and the hook refuse a studio folder; a project on an earlier version that still has `proxy.ts`, `api/review.ts` or `vercel.json` is told what is left, and if it pushes with them it answers 500 on every path (measured on `hub-e2e`). On accounts: the Suits & Sandals studio is project `sas-studio` in `sas-team`, slug `suits-sandals`, Cloudflare per-host DNS, folder `~/.design-hub/studios/suits-sandals`; it took the free database `hub-e2e-review`, wiped, so `hub-e2e` and `dh-test-studio` no longer work. Carbon Signal was still on the copied app from before the package, so its repo was converted on a local branch, `design-hub-package`, not pushed, with all seven prototypes matching before and after; it is shared at `carbon-signal-next.suits-sandals.com/product/`, and its real address and password stay until Miles has compared the two. Decided by Miles: side by side first; the four pre-flight steps Carbon Signal fails (lint, elyx, guides, states) were skipped for that preview only; and from here a review finding is fixed only if a normal person doing normal steps hits it or a client or outsider can reach another client's work, with everything else filed as a note. Not built, since they are for speed or cost only: parallel uploads, content-addressed files, the Cloudflare zone id kept after its first lookup, the pre-flight's build reused by `share`.

Shipped: slice 6, as 0.12.0, in two parts: 6a the studio host, the handoff and the hub page with clients and projects, 6b people on the hub, the `people` command for Studio people, the way back, the docs and the version. Five reviews; one finding, in 6b (`people` with `--studio` wrote a person before it refused), fixed with a test that failed first. Decided in the build: the studio host is a store entry, `hosts[studio.<apex>] = 'studio'`, written by `studio create` and `studio deploy`, so the template and the env did not change; those two commands add the DNS record and the domain, wait for the host, ask it for a proof (`/_gate/proof/<ask>`, answered before any session, mark `hostProvenAt` in `studio:settings`) and print the owner's link once, on the run that first proves it; the studio host serves only `/`, `/_studio/*`, `/api/review`, `/invite/*`, `/_gate/handoff`, the proof, the font and the favicon, and holds only `kind: studio` tokens signed to `studio`; Open is a same-origin form POST to `/_gate/handoff`, the record sits under the client's keys, the person is read fresh from the store on each Open, and the redirect is built from the stored host and slug only; a waiting, archived or unknown client and an unbuilt project get the plain 404, and a browser gets a gate page with "Back to the clients"; the hub's data is the op `clients`, which exists on the studio host only; on the studio host the people ops take a `client` parameter, checked like the handoff's, and no `client` means the studio's own people, while a client host never reads `client`; a client's section lists its Client people, Studio people have their own section, and a person's own row has no actions; a Client person's link is on the client's host and a Studio person's on the studio host; `people` runs for Studio people in the studio folder or with `--studio <slug>`, refuses Client people there, has no `--kind` default (client in a project, studio in studio mode), and refuses before any write while the studio host is unproven; `people link <id> --studio <slug>` is how an owner gets another link; `client add` prints the client person's link only; `client list` is new; a project hub under a base path links to "All projects" at `/`; a comment whose send met a 401 is kept in the tab with the person's id and the page path, and comes back once to that person on that page. On accounts: `studio.suits-sandals.com` is live on `sas-studio`, a Cloudflare record made by the command. Carbon Signal is still at `carbon-signal-next.suits-sandals.com`; Miles compared it with the live site and approved it. Decided by Miles after the publish: the switch of its real address is out of this plan (S11), so `carbon-signal.suits-sandals.com` stays on its old project with its password, and the branch `design-hub-package` in `carbon-signal-design` stays unmerged. Not built, since they are for speed only: one read for all clients' projects in `clients`.

For slice 6:
- `studio create` adds no `studio.<apex>` domain; the studio hub adds it.
- A Studio link is not tied to one host, and `client add` prints one for the owner on each new client's host; the handoff should replace that.
- A waiting client (no `provenAt`) must get no handoff.
- `people add --kind studio` works from any linked project; the studio hub is where Studio people belong.
- No command or page lists a studio's clients.
- The review panel's signed-out card has no Reload button and loses a typed comment.

For slice 7:
- The Postgres adapter needs `del`, `hsetnx` and `delPrefix`, each with its conformance row.
- The file store has no owner mark; only the database does.
- A second studio needs a database of its own: the mark refuses a shared one.
- The host port is `scripts/lib/host.ts`; the gate still imports `@vercel/functions`.
- The second studio needs its own `studio.<apex>`: `studio create` adds and proves it, and the mark `hostProvenAt` is per database.
- The host proof answers for whichever host the request names, so a server that holds the DNS name could relay it; the client proof has the same shape.
- A sign out everywhere does not cancel a handoff made in the 60 seconds before it.
- The notes no review fixed are one backlog item, "Studio hub review notes left unfixed".

## 6. How it is built

One orchestrator (Fable 5.2, medium) runs one slice at a time and writes no product code itself. It starts by pulling main, so the plan and the code are current, and it tells Miles one line at each phase, with the minutes the phase took.

0. **Look, size, ask.** Before any agent is spawned. Look, read only, at every account and repo the slice's row names: the team's projects, domains and stores, and the state of any project the row moves. Size the slice from its row. Over 3,000 changed lines, cut it into parts that each work end to end and leave the three checks green, tell Miles the cut in one line, and run steps 1 to 4 once per part. Then ask Miles for everything the slice needs from him, in one stop (section 7).
1. **Build.** Spawn one builder (Opus 5.5, high). Its brief names what to read, section by section: the slice's row, the sections of this file it needs, and the sections of `collaboration.md` and `studios-findings.md` it changes or relies on. No brief says "read everything", and the findings file is never read whole. The builder runs the three checks and reports what it built and what it could not. Every agent's report is 15 lines at most, with the detail in a file in the scratchpad that the orchestrator reads only when it needs it.
2. **Run it and review it, at the same time.** The orchestrator runs the part on the real account (a deploy, a command, a DNS record) as soon as the checks pass. While it does, one reviewer (Fable 5.2, high) reads the diff in fresh context, with this file and not the builder's report. Slices 4 and 6 get two reviewers at once, each a full read. The reviewer reports two lists. **Findings:** only what a normal person doing normal steps hits (a broken command, the wrong team or studio, a secret shown, a site or data exposed or deleted), or what lets a client or an outsider reach another client's work. Each has a failing input and one line: who triggers it, and how likely. **Notes:** everything else, one line each, which includes anything that needs a Studio person to do something unusual or against an error message, a timing coincidence, and wording.
3. **Fix, once.** Resume the part's builder with its context, so it keeps every decision it made, and give it every finding, every defect the real run showed, and the notes a normal person would meet, in one brief, in the order to fix them. A new fixer (Opus 5.5, high) is spawned only when the builder cannot be resumed. Each fix adds a test that failed before it. The other notes go to the backlog as one item. A note never starts a review.
4. **Prove, then commit.** The orchestrator runs the three checks, runs the reviewer's own failing inputs again, and repeats the real run for what changed. There is no second round, with one exception: a fix that added or changed a rule in the gate, the session or the store's scope is read once by a fresh reviewer, that fix only, under the same bar. What it finds gets one more fix and proof. Nothing else reopens the part, and no review result is a reason to stop and ask Miles.

**Where a sub-agent pays.** A builder that keeps its long work out of the orchestrator's context, a reviewer that has not seen how the code was written and can change nothing, and independent work that can run at the same time. Two agents never edit the same files at once. Work that depends on the step before it stays with the agent that did that step, since an agent handed a summary guesses at the decisions behind it. A lookup or a check that takes a few commands is the orchestrator's own.

**Simple first.** The builder takes the simplest build that is correct and keeps clients apart. A change made only for speed or cost, which no check in section 5 and no boundary needs, is not built or reviewed until Miles has chosen it: one question, saying what it buys.

**UI work.** Slices 4 and 6 build new screens (the client hub, the studio hub, the People tab per client), and slice 3 touches the hub's links. Any builder or fixer that adds or changes UI loads Emil's skills before writing it (`emil-design-foundations`, `emil-component-design`, `emil-ui-polish`, and whichever others fit), and the reviewer runs `emil-ui-review` on the result beside its security hunt. An agent unsure which skill fits loads `emil-ask-emil`, which routes to the right one. The orchestrator says this in every brief for a slice with UI. New screens are built on `kit/ui` and the hub's own system look, as `shell/` is today.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | A service read or write path that skips the scope; a key built outside the one key function |
| 3 | A path left absolute; a changed byte in a base `/` build |
| 4 | Any way a host, path, cookie or direct function call reaches another client's project, file or comment |
| 5 | A command that touches the wrong studio or team; a secret printed or committed |
| 6 | A handoff used twice, late, or on another host; a Client reaching the studio host |
| 7 | An op that is atomic on Upstash and not on Postgres |

## 7. Working with Miles

- Every question to Miles goes through the question UI, never as prose. At most two per stop, the recommended option first.
- Write each question for someone who does not know the code: say what he will notice and what it costs, in one or two short sentences. No file names, function names or product plumbing words.
- Never ask Miles to read code, a diff or a long report. A report to him is three lines: is it done, is it safe, what is needed from him.
- Make engineering choices without asking. Ask only for: spending money, creating or deleting anything on an account, a domain or DNS change, publishing a release, anything that changes what a client or Miles sees on screen, and a change made only for speed or cost (section 6, "Simple first"). A review result is never a reason to ask: the bar in section 6 decides.
- A secret or login only Miles has (the Cloudflare token for `suits-sandals.com`, an npm publish confirmation) is asked for through the secret prompt, at the slice that needs it.
- A publish needs Miles at the keyboard, since npm's sign-in link lasts about 5 minutes. Ask at the start whether he will be there at the end. If a link expires once, hand him the two `npm publish <tgz> --access public` lines and finish the rest.
- Anything found that is outside the current slice goes to the backlog with the `roxas-vault` skill (board `Design Hub/Toolkit`), then work continues. One line reports it.
- No dates in anything written.
