# Studio members: join a studio and start contributing

Status: slices 1 to 3 shipped. Slice 3: every project command, share included, runs through the studio site as the signed-in person; a share is claimed, names who sent it and from which commit, and for a project with a repo comes only from the pushed tip. No project command reads the studio's keys. The studio page's design is on main. Slice 4's four parts are on main: the GitHub home, usernames and pending changes; Work on this; New project; Remove from studio's GitHub side. The page passed its browser check and UI review, the test studio `dh-test` runs this build, and `work` ran for real there (cloned, found, no repo). Left in slice 4: Miles's own walkthrough on a second Mac (answer 9), which is also the first real run of `project new`, `github run` and a removal against GitHub.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), and the code that holds what a studio, a client and a project are and how the studio site serves them: `core/review/` (model, policy, store, service), `server/session.ts`, `server/gate.ts`, `server/api.ts`, `scripts/lib/builds.ts`, `scripts/lib/linked.ts`. This plan changes how a person's Mac talks to the studio; it does not repeat those. Earlier plans are shipped and deleted; `README.md` here says how to read one.

## 1. Problem and success

Today only the person who holds a studio's folder can share, pull comments or start a project, and that folder holds the studio's master keys: the database, the file store and `GATE_SECRET`, which signs anyone in as anyone on any client. A teammate who wants to contribute needs a copied studio folder with its `.env`, a seat on the Vercel team, a clone of each project repo and a terminal. Nobody can be removed without rotating every key. Every change shows as "CLI", and two people who share the same project overwrite each other without a warning.

The first member is Max, who has a GitHub account. People without one come later (section 7).

| It is working when | Proved by |
| --- | --- |
| A member goes from an invite to a project running on their Mac without a terminal or a secret | Walkthrough by Miles as a second person on a second Mac (answer 9), then Max after the publish: invite, studio page, **Work on this**, one **Allow**, the project's Prototypes page |
| A member's Mac never holds a studio key | No project command reads the studio folder; a Mac with only a member's access shares, pulls comments and starts a project |
| Removing a member ends their access | Gate and API tests: after **Remove from studio**, the next call from each of their Macs and the next API call from each of their browsers is refused; a page already signed in stops within `CHECK_SECONDS` (five minutes), as every revoke does today |
| A share never drops someone else's newer work silently | Share tests: live work that is not in your copy stops the share; replacing it takes a yes that names whose work goes |
| Every change carries a name | A comment resolved, a share sent and a project started each record the person, never "CLI" |
| Today's studio people and clients see no change in what they can reach | Policy tests: a studio person with `clients: 'all'` passes every check today's studio person passes, and no other, apart from the owner-only ops of M13 |

## 2. Decisions

M1 to M12 are Miles's, from the design session and his answers in section 7. M13 to M20 follow from them and from the review of the code.

| # | Decision | Reason |
| --- | --- | --- |
| M1 | A member can review, build prototypes, share, start a project for an existing client, and add or remove client people. Adding or removing studio people, adding a client and running the studio (deploy, email, DNS) stay with the owner. Owner, admin and contributor roles come later. | What Max needs in his first week. The studio commands need the keys by nature. |
| M2 | One path. Every project command (share, comments, people, project link) acts as a signed-in person through the studio site, the owner's included. The keys stay in the studio folder, used only by `studio` commands and `client add`. `--local` and `design-hub dev` keep this machine's own store. | One path gets tested. The owner's work carries his name. A project never needs the keys. |
| M3 | A Mac gets access by approval in the browser: `design-hub join` shows a code and opens a page on `studio.<apex>`; the signed-in person checks the code and presses **Allow**. Each Mac is its own grant, listed on the person's row, removable alone, and refused on its next request once removed. | Nothing secret is typed, pasted or shown. It is how `gh auth login` and `vercel login` work. A lost laptop costs one row. |
| M4 | A project's source is a GitHub repo, recorded on the project in the studio. Claude runs every git step; a member never sees git. | Two people on one project need merging and history. |
| M5 | The studio has a GitHub home where new repos go. Whether it is an org or a personal account is detected, never asked. An org that lets members create repos: a member starts a project alone. A personal account: the member's **New project** sends the owner a request. Repos elsewhere, such as a client's org, are recorded and never managed. Miles kept the org path when the review offered one way for every home. | Projects already live in different places (client repos go under the client's org). Access is given per repo, so every place works. |
| M6 | The studio site never holds a GitHub token. GitHub changes (give access, take it away, create a repo for a request) run on the owner's Mac, with the owner's own GitHub sign-in, from a list of pending changes the studio keeps. | A token that adds collaborators to personal repos can delete them too. The owner is already signed in. |
| M7 | A member sees every client. The person record keeps the clients they may see, `'all'` for now. A list of clients is a later screen, not a migration. | The client boundary is the promise the product makes. Only the value `'all'` exists until scoping gets its own plan and tests. |
| M8 | Joining starts from the invite. The studio page lists every client and project; **Work on this** copies a prompt for Claude. The setup app's **Join my studio** and a plain "join my studio" to Claude reach the same `design-hub join`. Claude Code is a prerequisite: the studio page says so with a download link. | The invite is the one step a member cannot skip, so it leads to the work. A website cannot start Claude Code. |
| M9 | **Work on this** never makes a second copy. On a Mac that already has the project, Claude finds the folder, pulls and opens it. | "How do I get back to it" and "how do I start" have one answer. |
| M10 | A share comes only from main, with every change committed and pushed, and records who sent it, from which commit, and when. If the live build holds a commit your copy does not have, the share stops: "Max shared newer work. Get it first?" Replacing it anyway takes a yes that names whose work goes. | A client never sees yesterday's work by accident. Variants, not branches, are how a client sees two directions. |
| M11 | **Remove from studio** ends the person's browsers and Macs and queues their GitHub access for removal (M6). The confirmation lists all three, and says copies already on their Mac stay there. | Half removed looks done, so it is the worst state. |
| M12 | A studio person's access has no end date unless one is set. Clients keep three months. | Max would be locked out mid-project. |
| M13 | The owner is one setting in the studio's store, `settings.owner`, a person's id. A person's role is read from it, `owner` or `member`, never stored on the person. Every op on studio people, the studio's access default and another person's Macs is the owner's alone; a member manages only their own Macs. The commands that hold the keys act as the owner. | One owner by construction, no records to migrate, and M1 has a rule the service checks. Roles later add a field; its absence reads as `member`. |
| M14 | The CLI and the site agree on an API number, not a package version. It goes up only when a call changes shape. Every Mac call sends the CLI's number; the site answers the range it serves. A Mac that is too old stops with "Update Design Hub first"; a site that is too old stops with "The studio needs updating: ask <owner>", and the owner's fix is `studio deploy`. Neither half-works. | Every release reaches projects on their next session, before the owner deploys the studio. A check on the package version would lock every member out at each release until that deploy. |
| M15 | Two doors, never mixed. `/api/review` takes the session cookie, same origin, as today. `/api/mac`, on the studio's own host only, takes a Mac token and never reads a cookie; it names the client and project in the request, checked against the store as the studio hub's people ops check a client today. Only a browser session approves a Mac: a Mac token can never approve a Mac, add a studio person or reach the owner-only ops. | A stolen token cannot mint more tokens. A page cannot ride a Mac's access, and a Mac cannot ride a page's. Client hosts keep S10: none reads a `client` parameter. |
| M16 | A Mac learns the studio's address once, at `join`, from the invite's prompt, and keeps it in `~/.design-hub/studios.json` under the studio's id. Its token goes only to that address. A repo's `.design-hub/studio.json` never names a host. | A cloned repo cannot point a Mac's token at someone else's server. |
| M17 | A share goes live by a claim. Of two shares that started from the same live build, the store lets exactly one claim "the build after it" (HSETNX, which every store already has). The claim is the decision; the pointer write follows it, and any later call finishes one that did not land. | Today's pointer step reads and then writes with no lock (`builds.ts` says so). The store has no compare-and-set, and a claim needs no new store operation. |
| M18 | The share rule of M10 is about the commit, not the folder: the copy's HEAD is the pushed tip of the repo's default branch and nothing is uncommitted or untracked. The site cannot read git, so this check runs on the Mac and guards against accidents; the site enforces the claim of M17. A project with no repo recorded shares with no git rule. | A worktree on main's tip is main. The default branch is not always called main. The owner's projects saved to This computer keep working. |
| M19 | GitHub changes run as one command with fixed steps, `design-hub github run`. Every name in a pending change (a GitHub username, a repo, a project slug) is checked by the site when it is queued and by the command before it runs. Claude reads the list out and runs the command; it never builds a `gh` call from what a member typed. | The pending list holds text a member chose, and it runs with the owner's GitHub sign-in. |
| M20 | Main stays releasable after every slice. Through slice 3 nothing a member could reach appeared: each slice's work was reached only by its commands and tests. After slice 3 Miles lifted that: no member and no live project exists yet, so the studio page is designed before slice 4 and slice 4 builds each control with the work behind it. | Another fix may need a release mid-plan. A button with nothing behind it helps nobody, and a page built last would wait on a design that can be done now. |

## 3. Settled designs

**Max's first five minutes.** Miles adds Max under **Studio people**, with his GitHub username if he knows it. Max opens his link, or signs in by email, and lands on the studio page. On a project he presses **Work on this**, which copies a prompt, and pastes it into Claude. The prompt names the studio's address and the project, and has Claude run `npx -y @milesroxas/design-hub@latest join --studio <address>`, so no project needs to be on the Mac yet. Max sees a code in Claude and the same code on the page that opens, presses **Allow**, and the Mac is his. Claude checks he can reach the project's repo, accepts any pending repo invite for him, clones it into his Developer folder, installs, starts it, and opens the Prototypes page. A tool the Mac lacks (Node, pnpm, git, `gh`) is named in plain words and Claude installs it with Max's yes; the setup app's **Join my studio** does the same steps for someone who starts there.

**Approving a Mac.** `join` asks the site to start (`devices.start`, no sign-in, capped per network address as sign-in is). The site answers two values: a code to show (8 letters, 10 minutes, one use) and a secret only `join` holds. `join` opens `studio.<apex>/connect?code=<code>`. The page asks "Allow this Mac? Only if Claude on it shows this code now.", shows the code framed, and under it the Mac's name and who it will work as. The person types nothing; they check that the code matches. **Allow** is a same-origin POST by the signed-in person, and the page cannot be framed. `join` then collects a Mac token with its secret (`devices.collect`), once. The site stores only the token's SHA-256. The token is kept in the macOS Keychain, keyed by the studio's id.

Every Mac call carries the token. The site reads the grant and the person from the store on each call: the Mac is not removed, the person is not revoked, their access has not ended. So removing a Mac or a person is refused on the next call, with no list of Macs to walk. "Last used" is written at most once an hour, and a Mac unused for 90 days must join again.

**One path for project commands.** Today `cliActor()` is a nameless studio person with the store in hand. It becomes a `Review` over HTTP that calls `/api/mac` with the Mac token (M15). The service and its scope checks run on the site, the same code the panel uses, so the CLI can do nothing a signed-in person cannot. `project link` becomes `projects.create`. The HTTP client is tested against the real handler in-process, so the command tests keep running with no network.

**Sharing.** `share` checks, on the Mac, the rule of M18 and that the live build's commit is in this copy's history (after a fetch). Replacing newer work is `share --replace <the live commit>`: Claude asks first, naming whose work goes, and the flag must name the commit that is live. Then `builds.start` answers a build id and an upload permit for each file, scoped to that one path under the project's new build and never able to overwrite; the Mac uploads straight to the file store, so the site's request size limit does not apply. `builds.finish` sends the commit, the file list and the build that was live when the share started. The site checks every file is there, makes the claim of M17, moves the pointer, records "Shared by", and prunes old builds as `share` does today. A share that loses the claim stops with "Max shared while you were sharing" and its files are removed.

The site counts the files it permits each month. On a free studio, a share whose files would pass the month's budget is refused before any upload, with the count and the day it resets. Slice 1 sets the budget; a paid studio has none.

**GitHub, by home.**

| Home | Give access | New project by a member | Take access away |
| --- | --- | --- | --- |
| Org, usable as a home only while its base permission is `none` (answer 6) | Add to the studio's team (one per studio), which has write on every studio repo. Joining the team invites to the org | The member's Claude creates the repo in the org and gives the team write | Remove from the org, which ends the team, every org repo and any repo they made (answer 7). The confirmation says other work in that org goes too |
| Personal account | Add as collaborator on each studio repo; Claude accepts the invites on the member's Mac | A request on the studio page; the owner's Claude creates the repo and adds every member | Remove as collaborator on each studio repo |
| Elsewhere (a client's org) | Shown as "managed by <owner>"; **Work on this** without access says who to ask | Not offered | Shown, never done |

Pending GitHub changes show on the person's row ("Waiting for GitHub access to 2 repos"). They run the next time the owner opens Claude in any linked project: the session hook asks the studio for the list, with a short timeout and no word when the studio does not answer, Claude says in one line what will change, and runs `design-hub github run` (M19). **Copy prompt** runs them at once. A member's GitHub username comes from the owner when adding them, or from `gh` on their Mac at `join`; the line the owner reads names each username, since the Mac reports it.

**Finding a project again (M9).** Each clone and each `project link` is written to `~/.design-hub/projects.json`: the studio's id, client and project to a folder. **Work on this** reads it and checks the folder still holds that link before it pulls. A folder that has moved is looked for by its link file; one not found is cloned.

**The owner's move to one path.** `studio deploy` of this version sets the owner (M13: the one studio person, or `--owner <person>` when there are several, else it stops and says so) and clears the end date of every live studio person (M12), once. After the upgrade, the first project command on the owner's Mac says "This Mac needs to join your studio once" and Claude runs `join`. Studio commands keep reading the studio folder.

## 4. Risks and edge cases

| Case | What happens |
| --- | --- |
| Someone sends Max a `/connect` link for their own code | The code must match what Max's Claude shows, and the page says so beside **Allow**. The Mac's name is the sender's to choose, so the page never rests on it. Codes last 10 minutes and are used once. This is the known weak point of approving by code; a Mac's token reaches only what M1 gives a member, and never the owner-only ops. |
| A stolen Mac | Its row is removed; the next call is refused. The Keychain entry is useless after that. Local copies stay; the confirmation says so. |
| Another program on the Mac reads the token | The Keychain keeps it out of files and backups, not away from code running as the person. Same as `gh`. Removing the Mac ends it. |
| A cloned repo names another studio in its link | The token is found by the studio's id and sent only to the address `join` recorded (M16). A studio this Mac never joined stops with "This Mac has not joined that studio." |
| A removed member's open page | API calls are refused at once. A page already loaded keeps showing until its next check, five minutes at most, as every revoke does today. |
| Max can see a project but not its repo | **Work on this** checks first and stops with "You need access to this project's repo. Miles has been asked." Never a git error. |
| A project saved to This computer, with no repo | **Work on this** is not offered. The owner's Claude offers to create the repo in the studio's home first. Sharing it works as before (M18). |
| Two people edit the same prototype on one day | Claude pulls before work and pushes after each change. A conflict Claude cannot resolve is shown as two choices, never as conflict markers. |
| Two shares at the same moment | One claims the swap (M17); the other stops and loses nothing. |
| A share stops between its claim and the pointer | The next call for the project finishes it: the claim names a build whose files were checked first. |
| A share from a branch, or with work not pushed | Refused until the commit is the pushed tip of the default branch (M18). Claude offers to bring it there. |
| The Mac's Design Hub is older than the site, or newer | M14. A release that changes no call changes nothing for anyone. |
| The studio site is down | No project command works, the owner's included, since none falls back to the keys. The message says the studio did not answer and to try again; `studio` commands still work for the owner to fix it. |
| Old projects linked with the keys | Keep working only after one `join`. No project falls back to the keys. |
| The free plan's limits | Direct uploads and per-call grant reads cost store and file operations. On Vercel's free plan, Blob allows 2,000 advanced operations a month and every file `put` is one: the sample project is 43 files, so a studio gets about 45 shares a month across all its clients, and past the quota all Blob access stops for 30 days. Direct uploads do not change the count. Slice 1 measures a real share's operations, a permit's cost and the grant reads before anything is built on them, and the site's own count refuses a share that would end the quota (section 3). |
| A member removed while GitHub changes are pending | Studio access ends at once. The row shows the GitHub changes still to run until the owner's Claude runs them. |
| Max's GitHub username unknown when he is added | Filled at `join` from `gh`. Until then his GitHub access waits, and **Work on this** says so. |
| A pending change holds an odd name | Refused when queued and again before it runs (M19). |
| Rolling a project back to an earlier build (a backlog idea) | Needs its own design: M17 rests on the pointer never returning to a build it left. |

## 5. Contracts (sketch)

```ts
// core/review/model.ts
type Person = { /* as today */ clients: 'all' | null; github: string | null };
// Studio people: clients 'all' (a profile stored before this reads as 'all'). Client people: clients null.
type Role = 'owner' | 'member';               // read from settings.owner, never stored on a person
type Device = { id: string; person: string; name: string; createdAt: string; lastUsedAt: string; revokedAt: string | null };

// core/review/policy.ts: inScope reads clients === 'all' beside client === null.
// A new action, 'studio', is the owner's alone (M13).

// store, studio's own records:
//   settings.owner            a person's id
//   devices                   hex(sha256(token)) -> Device
//   connect                   hex(sha256(secret)) -> { code, name, expiresAt, person | null }, swept when started
//   github                    a change's id -> { invited, doneAt }: what the owner's Mac reported. The pending list is worked out, never stored
//   usage                     '<month>' -> files permitted that month (HINCRBY)
// project record gains: repo { host: 'github', owner, name } | null, shared { by, commit, at } | null
// builds gains: 'after:<build | none>' -> the build that claimed the swap (HSETNX, M17)

// /api/review (session, same origin): devices.approve, devices.list, devices.revoke, people ops as today
// /api/mac (Mac token; devices.start and devices.collect take none):
//   devices.start, devices.collect, the project ops the CLI uses today (comments, people, projects.create),
//   builds.start (permits), builds.finish (commit, files, expected), github.pending, github.done
// Every /api/mac call sends the CLI's API number; every answer sends the range the site serves (M14).

// ~/.design-hub/studios.json gains, per studio id: the address join recorded (M16)
// ~/.design-hub/projects.json: studio id, client, project -> folder (M9)
```

## 6. Slices

Five slices. Each leaves `pnpm check`, `pnpm test` and `pnpm quality` green and main releasable (M20), one commit per package, on main. The release is cut in slice 5.

| # | Delivers | Checks that must pass |
| --- | --- | --- |
| 1 | Learning test, orchestrator alone, kept in `studio-members-findings.md`: (a) Vercel Blob client uploads into the studio's private store, each permit scoped to one path with no overwrite, on the free plan; the operation count of a real share and whether making a permit costs one; (b) a Mac approval round trip through the studio site's functions, with `/api/mac` passing the gate without a session, started by `npx` from an empty folder; (c) GitHub: reading whether a home is an org and whether members may create repos, team write on org repos, adding and removing a collaborator on a personal repo, accepting an invite from the invitee's `gh`, a collaborator merging a pull request; (d) the Keychain: writing and reading a token with no secret in a command's arguments and no prompt on each read. | Each part records the request, the answer, and whether it worked on free plans. Anything that needs a paid plan stops the plan and goes to Miles. |
| 2 | Access. The model (`clients: 'all'`, `github`, `settings.owner`, the owner-only action, no end date for studio people, the one-time step in `studio deploy`); `design-hub join`, the connect page in the sign-in pages' plain style, `/api/mac` and its gate route, Mac tokens in the Keychain, Macs on the person's row, Remove Mac; removing a person ends their Macs; the API number. | Policy tests: `'all'` passes exactly what today's studio person passes, and a member is refused each owner-only op. The `KV` conformance suite on memory, Upstash and Postgres. Gate and API tests for each row of section 4 about Macs. A code used twice, late, or from another studio is refused. A Mac token is refused on `/api/review`, on a client's host, and for approving a Mac. |
| 3 | One path. The HTTP `Review` and every project command moved to it, share included: permits, `builds.finish` with the claim, pruning on the site, the checks of M18, `--replace`, "Shared by" on the project, the month's file count; names on every change; the owner's one-time `join`. | No project command opens the store or reads the studio folder. Comments and shares record the person. Share tests for each row of M10, M17, M18 and section 4 about shares. Both API mismatches stop cleanly. |
| 4 | GitHub: repo on the project, home detection, **Work on this** as a prompt and its steps (find, pull or clone, access check, invite accept), **New project** both ways, pending changes, the hook's ask and `design-hub github run`, GitHub access queued by **Remove from studio**. The studio page's controls, each built with the work behind it, from Miles's design: Work on this, New project, Shared by, Macs, Remove from studio, GitHub pending, and the connect page's final look. The orchestrator starts only when Miles says the design is on main. | Tests with a fake GitHub for each home in section 3. A pending change with a bad name is refused at both ends. One reviewer on the UI with `emil-ui-review`, and the UI gate, for every part with a page. The walkthrough by Miles on his second Mac, as a second person on the test studio, from the page (answer 9). |
| 5 | The release: the setup app's **Join my studio**; the guide; `miles-design-hub` and `miles-deploy`; whatever the slice 4 walkthrough showed on the page; the real run on Miles's studio; the version; `release-check`; publish. Max joins after the publish, from the published package (answer 9). | One reviewer on any UI it touches with `emil-ui-review`; the walkthrough in section 1, by Miles on his second Mac against his real studio. |

On main: slice 4 part 1 (the GitHub home, usernames, pending changes, `design-hub github home|run`, the hook's ask, `people github`, the People page's waiting panel). Decided beyond this plan:
- The pending list is not stored. Each read works it out from the studio as it is (the home, live members with a username, repos the owner recorded) less what the owner's Mac reported done. No event queues anything, so none can be missed. The store keeps a mark per change id: an invite sent, or done.
- Only a repo the owner or the key holder recorded gives access. The owner's `project link --repo` of a repo a member recorded takes it over; the command always asks the site, a repo already recorded too.
- A GitHub username is shown only to the owner and the key holder, set only on the studio's own host, never the home's own account and never one another live person holds. `join` fills it from `gh` for a person who has none.
- For part 4: removal is the same sum the other way. A mark that is done, whose person is revoked, is access to take away.

On main: slice 4 part 2 (Work on this: `design-hub work`, the door's `projects.get`, `~/.design-hub/projects.json`, the page's button). Decided beyond this plan:
- `work --studio --client --project [--into]` answers `found`, `cloned` or `not_updated`. It only ever fast-forwards the default branch, never over a changed or ignored file; anything else is `not_updated` with what Claude offers. Uncommitted work that the update does not touch stays and is `found`.
- A copy is looked for in `projects.json`, then by its link file five folders below `--into` (default `~/Developer`) and below `~/Design`. A clone goes to `<into>/<repo name>`, never over a folder that is there.
- The studio page's project list says only whether a project has a repo, never its name. Work on this shows only on a project with one.
- The page has had no browser check yet: it gets the UI gate with parts 3 and 4, before the walkthrough.

On main: slice 4 part 3 (New project: `design-hub project new` and `project drop`, requests per client, the door's `projects.plan`, `requests.add`, `requests.remove`, the page's New project, request rows and Create it). Decided beyond this plan:
- A new repo is named `<client>-<project>`, private, in the studio's home (Miles). `project new` is safe to run again: each step is skipped when done, and an empty private repo of that name recorded on no other project is carried on with.
- A request stores its id, name, who asked and when; one per name per client, 20 at most. Create it's prompt carries the request's id, never the name a member typed. A request is removed by id, by the owner or whoever asked, with `project drop --request`; the page has no decline control.
- On an org home every member waits to join the team, with or without a repo; the team gets write only on repos the owner recorded, and on one a member made, from that member at creation. The owner's `project new` gives the team write itself and marks it done.
- On a personal home the owner's `project new` adds no collaborator: the waiting list holds one change per member, and `next` says to run `github run`.
- Copied prompts run `@latest`: before the publish, the walkthrough Mac needs Claude pointed at the tarball.

On main: slice 4 part 4 (Remove from studio's GitHub side: removals on the waiting list, `github run` makes them, the confirmation and the removed row say so; `shell/studio/soon.ts` is gone). Decided beyond this plan:
- One rule, from the marks: within the current home, a give the studio made by sending an invite, whose username no live studio person holds now, is a removal. It covers a removed person, one whose access ended, and a username changed or cleared. Marking a removal done deletes the give's mark, so the same username added again is given again.
- The studio never takes away what it did not give: a person who was a collaborator or in the org before, the home's own account, the account `gh` is signed in as (`own_account`), a username a live person holds.
- A mark stores `{ invited, doneAt }`; `invited` stays true once done and is what says the studio made the give. Marks from before this part that were done after an invite lost the flag: only the test studio has any.
- Org removal needs `admin:org`: `github run` checks it before the run's first change when an org removal waits and stops with `gh_scope` and the fix. A removal whose repo is gone on GitHub is done.
- After the home moves, nothing given in the old home is removed (open with Miles).

Shipped: slice 3, in three parts (comments, people and project link; share; the git rules). Decided beyond this plan:
- A Mac never adds or changes the studio's own people, the owner's Mac included: that is the studio page, or `people --studio` in the studio folder with the keys. "Sign out everywhere" ends browsers only (Miles). Six store reads a call stay. `devices.collect` and `whoami` are capped at 120 a minute per address.
- `project link --studio` takes the address or a slug. The link's slug is a label: commands find the studio by its id. A Mac that has not joined, a door not deployed, a studio down and an unknown op from an older door each stop with a `code` and a `fix`.
- A permit lasts 60 minutes, not 10, the same hour after which an unused build is forgotten. A share is at most 2,000 files, 100 MB a file and 1 GB. `api/mac.ts` gets 30 seconds; `studio deploy` brings an older folder up to it.
- The budget counts first and gives the count back when the sum passes 1,800; a share that fails after its start keeps its count. Only Vercel's `hobby` is free; a plan read that fails records free and says so.
- A share is three door calls: `builds.ready` before the build (the repo, the live share, and every stop that needs no build), `builds.start` (it must name the build the Mac saw live, and records a digest of the file list), `builds.finish` (the same list, the commit, `replace` checked before the claim).
- The repo is set with `project link --repo <owner>/<name>` or its GitHub address, only when the folder's origin is that repo, and records who set it; that person or the owner changes or clears it. A project may be a subfolder of its repo. An origin through an ssh alias or `insteadOf` passes. No stop offers to repoint a remote. A shallow copy has its own stop.
- The API number is still 1: no release carried the door between the parts. `setBuild` and `startBuild` stay for `design-hub dev` and tests only, held by a test.
- Left open, on the board as "Mac door review notes left open": a `settle` stalled between its last chain read and its pointer write can show a build one share old until the next call (closing it needs a compare-and-set); `builds.start` has no cap of its own.

For slice 4 (from slice 3): the page notes listed under "For slice 5" from slices 2 and 3 are this slice's now; Miles moved the studio page into this slice (M20), so ask him first whether his design is on main, and stop if it is not; the reviewer also hunts for a member control that reaches an owner-only op, anything on the studio page a member or a client should not see, and a secret in a copied prompt; the project's `repo { host, owner, name, by, at }` exists and is set only by `project link --repo`; nothing detects a home, creates a repo or reads the git remote unasked; `repoOf` in `core/review/model.ts` is the name rule, and a bare repo name must never be a command's argument; `~/.design-hub/projects.json` (M9) is not built; `Person.github` is still never filled and `join` does not send the `gh` username; the git helper is `scripts/lib/git.ts` (no shell, no prompt, 60 seconds); the test studio `dh-test` has client `acme`, projects `dh-test-one`, `dh-test-two` (repo `milesroxas/dh-test-share`) and `dh-test-three`, people Max Test (owner), Eve Test and Mia Test.
For slice 5 (from slice 3): "Shared by" is recorded on the project (`shared { by, commit, at }`) and shown nowhere yet; the repo's setter is recorded too; `studio deploy` answers `macDoor: added` when it only raised the time limit; the stops' codes are listed in `miles-deploy`.

Shipped: slice 2, in three parts (the owner, Mac approval, Macs on the person's row). Decided beyond this plan:
- `join` is two runs, since Claude shows a command's output only when it ends: the first answers the code and opens the page, `join --wait 100` collects. The secret waits in the Keychain (service `design-hub-join`); the waiting join is found by its address under `pending` in `studios.json`.
- While `settings.owner` is not set, every studio person passes what they pass today. The key-holding CLI acts as the owner. A member cannot change their own record either.
- The one-time step counts a person as live when not revoked and not past their end date, clears only end dates still ahead, and chooses an owner again when the stored one is no longer live. `--owner` takes an id or an exact name.
- `studio deploy` writes the Mac door only when the folder's installed package has it; otherwise `macDoor` is `waiting` with the fix. An existing studio moves its package up first, then deploys.
- A signed-out visit to `/connect?code=` keeps the code for ten minutes, only for a navigation the person made themselves (`Sec-Fetch-Site` absent, `none` or `same-origin`), and sign-in returns there.
- `join` records a studio only after the token is collected, never re-points an id it knows at another address, and follows no redirect. Tokens start with `t` and secrets with `s`, so neither can read as a flag to `security`.
- A Mac that joins again sends its old token with `devices.collect` and the site replaces that row. The Mac's name decides nothing.
- A member's hub hides the owner-only controls, "Turn on email sign-in" and "New client" included. `whoami` makes 6 store reads. The test studio `dh-test` is on free Neon: sas-team has no free Upstash plan.

For slice 3 (from slice 2): the token helper is `scripts/lib/mac.ts` with `scripts/lib/keychain.ts`; the API number is 1; ask Miles whether "Sign out everywhere" also ends the person's Macs (today it leaves them); cap `devices.collect` and `whoami` before every command uses the door; decide whether 6 store reads a call is fine; the client-host review panel does not read the role; the owner's "This Mac needs to join" message must also cover `macDoor: waiting`; the test studio `dh-test` exists with owner "Max Test".
For slice 4 (from slice 2): `Person.github` and its check exist, `people add` has no `--github`, and `join` does not send the `gh` username yet; in the walkthrough Claude runs `join --wait 100` again until Allow.
For slice 5 (from slice 2): the connect page and the Macs lines keep the plain look until the design; buttons on the studio page show no keyboard focus ring in dark (on the board); a member's Studio people page says nothing about who manages it.

Shipped: slice 1. Findings in `studio-members-findings.md`; section 5 there is what the build uses. Decided beyond this plan:
- A permit is a Blob client token, one per file, made on the site at no cost. Not a presigned URL: it refused `text/javascript`.
- The file budget is 1,800 files over 32 day counts, not a count per calendar month (section 5's `usage` key is a day).
- The Keychain write goes over stdin from Node with no shell, every value checked first; the label never holds the studio's name.
- `/api/mac` reads the caller's address itself (`ipAddress`); nothing private goes in the gate's `next({ headers })`, which returns to the caller.
- An existing studio folder never gets new template files: `studio deploy` must write `api/mac.ts` and its `vercel.json` entry.
- On an org home, the team does not fence a member in: the org's base permission does, and removal means removal from the org, which needs `admin:org` on the owner's Mac.

For slice 2: findings section 2 (the two header forms, the round trip) and section 4 with section 5's Keychain paragraph; `studio.json` already holds `owner`; the Mac's name from `scutil --get ComputerName`; count the store reads a Mac call makes in the real run; `/api/mac` answers set `cache-control: no-store` themselves; the one-time step checks `owner` names a live person; the real run uses a `dh-test-` studio in sas-team.
For slice 3: findings section 1 and section 5's budget and permit paragraphs; the permit carries `typeOf(path)` and the Mac sends it back to the letter; the site takes a file's type from its path, never from the Mac; two shares starting together must not both pass the budget; a share bigger than the budget says so; free or paid is recorded by `studio deploy` (answer 8).
For slice 4: findings section 3; answers 6 and 7 in section 7 (an org needs base permission `none`; removal is from the org); check `admin:org` before queuing a removal and say how to add it; `npx -y --package=file:<tgz> design-hub join` for the walkthrough before the publish.
For slice 5: nothing new from slice 1.

Why five. The model had no check of its own until a Mac used it, so it joins the slice that does. Moving "every project command" to one path while share stayed on the keys could never pass its own check, so share moves with the rest; step 0 of section 8 still cuts a slice over 3,000 lines into parts. The learning test stays alone: it writes no product code and can stop the plan. The page was to stay alone, waiting on Miles's design session; after slice 3 he moved it into slice 4, designed first (M20), and slice 5 became the release.

## 7. Answered questions

Miles answered the first four after the design session, the fifth after the review, six to eight after slice 1, and the ninth at the start of slice 4.

1. **Client people.** A member adds and removes client people (Dana at Acme), as any studio person can today. Only the owner adds or removes studio people, since that touches Macs and GitHub.
2. **When GitHub changes run.** At the owner's next Claude session in any linked project, after a one-line notice, or at once from **Copy prompt**. As section 3 says.
3. **A member with no GitHub account.** Parked until after Max has joined. When it comes: question cards for choices, the private secret card for anything secret.
4. **The Suits & Sandals studio's GitHub home.** Miles's personal account for now. It moves to the `suits-sandals-lab` org once he has tested everything end to end. So slice 4 must make a change of home cheap: the home is one value in `studio.json`, new repos go to the new home, existing repos keep working where they are (access is per repo, M5), and moving a repo is never part of changing the home.
5. **One way for every GitHub home, or the org path.** The review offered access per repo on every home, with a member's **New project** always a request to the owner. Miles kept the org path: on an org, the studio's team and a member creating repos alone (M5).
6. **Fencing members on an org.** Slice 1 found that an org's base permission gives every member read on every org repo. Miles: an org is a studio's home only while its base permission is `none`. The owner's Mac reads it (only an owner can) when the home is set and before each access change, and stops with the setting to change otherwise.
7. **Removal on an org.** Slice 1 found that leaving the team keeps the base permission and admin on any repo the member made. Miles: **Remove from studio** removes the person from the org, and the confirmation says so, with "other work in <org> goes too". This replaces "leaving the org is asked separately" and needs `admin:org` on the owner's Mac.
8. **Free or paid.** Miles: `studio deploy` reads the Vercel team's plan with the owner's sign-in and records it in the studio's store, never asked. A read that fails counts as free, so the file budget is on. An upgrade lifts it at the next `studio deploy`.
9. **Who walks it through first.** Miles, not Max. He plays the member himself on his Mac mini, with the `team@suits-sandals.com` email and its GitHub account, on the test studio in slice 4 and on his real studio in slice 5. The unpublished build reaches that Mac as a tarball he moves over. Max is involved only once everything is refined: he joins after the publish, from the published package, outside the slices. Where sections 1, 3 and 8 say "the walkthrough with Max", read this. In the real runs before it, the member's GitHub steps (accepting an invite) run only on that Mac; the test org is `suits-sandals-lab`, with a `dh-test-studio` team and `dh-test-` repos, and that account may be invited to it and removed again.

## 8. How it is built and working with Miles

One orchestrator (Fable 5.2, medium) runs one slice at a time and writes no product code itself. It starts by pulling main and tells Miles one line at each phase.

0. **Look, size, ask.** Read only, look at every account and repo the slice names. Over 3,000 changed lines, cut the slice into parts that each work end to end and leave the three checks green, and run steps 1 to 4 once per part. Then ask Miles for everything the slice needs from him, in one stop.
1. **Build.** One builder (Opus 5.5, high). Its brief names the slice's row and the sections of this file it needs, never "read everything", and the findings file only by the parts it names. It runs the three checks. Every agent's report is 15 lines at most, with detail in a scratchpad file.
2. **Run and review at once.** The orchestrator runs the slice for real as soon as the checks pass. Meanwhile one reviewer (Fable 5.2, high) reads the diff in fresh context, with this file and not the builder's report. Slices 2 and 3 get two reviewers, each a full read, since they change who can do what. **Findings** are only what a normal person doing normal steps hits (a broken command, the wrong studio, a secret shown, data exposed or deleted) or what lets someone reach a client's work they should not, each with a failing input. Everything else is a **note**, one line each.
3. **Fix, once.** Resume the builder with every finding, every defect the real run showed, and the notes a normal person would meet. Each fix adds a test that failed before it. Other notes go to the backlog as one item.
4. **Prove, then commit.** The three checks, the reviewer's failing inputs again, the real run again for what changed. No second round, except a fix that changed a rule in the gate, the session or the store's scope gets one fresh read of that fix alone.

Simple first: the builder takes the simplest build that is correct and keeps clients apart. A change made only for speed or cost waits for Miles's choice. UI slices name Emil's skills in every brief: `emil-forms-and-inputs` for the connect page and the add-person form, `emil-interaction-details` for the copied prompt and the Allow step, `emil-unslop-writing` for every line Max reads, and the reviewer runs `emil-ui-review`.

**Working with Miles.** Questions go through the question UI, two per stop at most, recommended option first, written for someone who does not read the code. A report to him is three lines: done, safe, what is needed from him. Ask only for money, creating or deleting anything on an account, DNS, publishing, anything a client or Miles sees on screen, and changes made only for speed or cost. A secret or login only he has goes through the secret prompt. A publish needs him at the keyboard. Anything found outside the slice goes to the `Design Hub/Toolkit` board with `roxas-vault`. No dates in anything written.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | Any check where `'all'` passes something today's studio person does not, or a Client passes anything new; a member who passes an owner-only op. A Mac token that works after removal, on another studio, for another person, on `/api/review` or on a client's host; a cookie that works on `/api/mac`; a connect code that works twice or late; a token or secret in a log, an argument or the store |
| 3 | A project command that still reads the studio folder or the store; a change recorded without a person; a permit that writes outside its build path or over a file; a pointer moved without the claim, or two shares that both go live; a `client` or `project` in a Mac call that reaches past what the person may see |
| 4 | A repo created or access given that the owner did not see listed; a name from a member reaching a `gh` call unchecked; a git error shown to a member; the hook slowing or failing a session when the studio does not answer |

## 9. What the review changed

The plan was read against the code before any slice began. Miles's decisions stand. These are the gaps it closed.

| Gap | Fix |
| --- | --- |
| The version check compared package versions, so every release would lock members out until the owner deployed the studio. | An API number that moves only when a call changes (M14). |
| The pointer swap needed "only if the live build is still that one", and the store has no compare-and-set. | A claim with HSETNX, finished by the next call if it stops half way (M17). |
| "Removed at once" was not true of a loaded page: the gate trusts a session for five minutes. | Said as it is (section 1, section 4). API and Mac calls are refused at once. |
| M1 had no rule in the code: today every studio person may add studio people. | The owner-only action and one owner setting, in place of a role on every person (M13). |
| Nothing said how a Mac call passes the gate, which lets nothing through without a session, or that a token must not approve another Mac. | Two doors (M15). |
| A member has no studio folder, so a linked project could not find the studio's address; a link file that named one could steal a token. | The address is recorded at `join` under the studio's id (M16). |
| The approval sketch had no approve step, and the code shown on screen was also what collected the token. | `devices.approve` by session only; a separate secret that `join` alone holds (section 3). |
| Share rules named "main" and refused every worktree; projects with no repo were not covered; "a yes that names whose work goes" had no flag. | The rule is the commit (M18); `--replace <commit>`. |
| The quota guard had no way to know the month's use. | The site counts the files it permits (section 3). |
| The pending GitHub list carries a member's text to the owner's GitHub sign-in. | One fixed command, names checked at both ends (M19). |
| `design-hub join` runs before any project is on the Mac; finding a project again had no method; pruning had no home once the Mac lost the keys. | `npx` in the prompt, `projects.json`, pruning on the site (section 3). |
| Existing studio people have an end date and no owner is named. | One step in `studio deploy` (section 3). |
| Seven slices, two of which could not pass their own checks alone. | Five (section 6). |
