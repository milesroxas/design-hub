# Studio members: join a studio and start contributing

Status: design agreed with Miles, every question answered (section 7). No code yet. Next: slice 1.

Read before building: `AGENTS.md` (root and `packages/design-hub/`), and the code that holds what a studio, a client and a project are and how the studio site serves them: `core/review/` (model, policy, store, service), `server/session.ts`, `server/gate.ts`, `scripts/lib/builds.ts`. This plan changes how a person's Mac talks to the studio; it does not repeat those. Earlier plans are shipped and deleted; `README.md` here says how to read one.

## 1. Problem and success

Today only the person who holds a studio's folder can share, pull comments or start a project, and that folder holds the studio's master keys: the database, the file store and `GATE_SECRET`, which signs anyone in as anyone on any client. A teammate who wants to contribute needs a copied studio folder with its `.env`, a seat on the Vercel team, a clone of each project repo and a terminal. Nobody can be removed without rotating every key. Every change shows as "CLI", and two people who share the same project overwrite each other without a warning.

The first member is Max, who has a GitHub account. People without one come later (section 7).

| It is working when | Proved by |
| --- | --- |
| A member goes from an invite to a project running on their Mac without a terminal or a secret | Walkthrough with Max: invite, studio page, **Work on this**, one **Allow**, the project's Prototypes page |
| A member's Mac never holds a studio key | No project command reads the studio folder; a Mac with only a member's access shares, pulls comments and starts a project |
| Removing a member ends their access at once | Gate and API tests: after **Remove from studio**, the next request from each of their Macs and browsers is refused |
| A share never drops someone else's newer work silently | Share tests: live work that is not in your copy stops the share; replacing it takes a yes that names whose work goes |
| Every change carries a name | A comment resolved, a share sent and a project started each record the person, never "CLI" |
| Today's studio people and clients see no change in what they can reach | Policy tests: a studio person with `clients: 'all'` passes every check today's studio person passes, and no other |

## 2. Decisions

M1 to M12 are Miles's, from the design session and his answers in section 7. The rest follow from them.

| # | Decision | Reason |
| --- | --- | --- |
| M1 | A member can review, build prototypes, share, start a project for an existing client, and add or remove client people. Adding or removing studio people, adding a client and running the studio (deploy, email, DNS) stay with the owner. Owner, admin and contributor roles come later. | What Max needs in his first week. The studio commands need the keys by nature. |
| M2 | One path. Every project command (share, comments, people, project link) acts as a signed-in person through the studio site, the owner's included. The keys stay in the studio folder, used only by `studio` commands and `client add`. | One path gets tested. The owner's work carries his name. A project never needs the keys. |
| M3 | A Mac gets access by approval in the browser: `design-hub join` shows a code and opens a page on `studio.<apex>`; the signed-in person checks the code and presses **Allow**. Each Mac is its own grant, listed on the person's row, removable alone, and refused on its next request once removed. | Nothing secret is typed, pasted or shown. It is how `gh auth login` and `vercel login` work. A lost laptop costs one row. |
| M4 | A project's source is a GitHub repo, recorded on the project in the studio. Claude runs every git step; a member never sees git. | Two people on one project need merging and history. |
| M5 | The studio has a GitHub home where new repos go. Whether it is an org or a personal account is detected, never asked. An org that lets members create repos: a member starts a project alone. A personal account: the member's **New project** sends the owner a request. Repos elsewhere, such as a client's org, are recorded and never managed. | Projects already live in different places (client repos go under the client's org). Access is given per repo, so every place works. |
| M6 | The studio site never holds a GitHub token. GitHub changes (give access, take it away, create a repo for a request) run on the owner's Mac, with the owner's own GitHub sign-in, from a list of pending changes the studio keeps. | A token that adds collaborators to personal repos can delete them too. The owner is already signed in. |
| M7 | A member sees every client. The person record keeps the clients they may see, `'all'` for now. A list of clients is a later screen, not a migration. | The client boundary is the promise the product makes. Only the value `'all'` exists until scoping gets its own plan and tests. |
| M8 | Joining starts from the invite. The studio page lists every client and project; **Work on this** copies a prompt for Claude. The setup app's **Join my studio** and a plain "join my studio" to Claude reach the same `design-hub join`. Claude Code is a prerequisite: the studio page says so with a download link. | The invite is the one step a member cannot skip, so it leads to the work. A website cannot start Claude Code. |
| M9 | **Work on this** never makes a second copy. On a Mac that already has the project, Claude finds the folder, pulls and opens it. | "How do I get back to it" and "how do I start" have one answer. |
| M10 | A share comes only from main, with every change committed and pushed, and records who sent it, from which commit, and when. If the live build holds a commit your copy does not have, the share stops: "Max shared newer work. Get it first?" Replacing it anyway takes a yes that names whose work goes. | A client never sees yesterday's work by accident. Variants, not branches, are how a client sees two directions. |
| M11 | **Remove from studio** ends the person's browsers and Macs at once and queues their GitHub access for removal (M6). The confirmation lists all three, and says copies already on their Mac stay there. | Half removed looks done, so it is the worst state. |
| M12 | A studio person's access has no end date unless one is set. Clients keep three months. | Max would be locked out mid-project. |
| M13 | A person record gets a `role`, `owner` or `member`, with no screen. The owner is `owner` in `studio.json`. | Roles arrive later without moving data. |
| M14 | The CLI and the site check each other's version on every call. An older Design Hub on the Mac stops with "Update Design Hub first"; an older studio site stops with "The studio needs updating: ask <owner>" and the owner's fix is `studio deploy`. Neither half-works. | Every release reaches projects on their next session, before the owner deploys the studio. |

## 3. Settled designs

**Max's first five minutes.** Miles adds Max under **Studio people**, with his GitHub username if he knows it. Max opens his link, or signs in by email, and lands on the studio page. On a project he presses **Work on this**, which copies a prompt, and pastes it into Claude. Claude runs `design-hub join`: Max sees a code in Claude and the same code on the page that opens, presses **Allow**, and the Mac is his. Claude checks he can reach the project's repo, accepts any pending repo invite for him, clones it into his Developer folder, installs, starts it, and opens the Prototypes page.

**Approving a Mac.** `join` asks the site for a code (8 letters, 10 minutes, one use) and opens `studio.<apex>/connect`. The page shows the code, the Mac's name and "Allow this Mac to work as Max?". The person types nothing; they check that the code matches. After **Allow**, `join` collects a Mac token and stores it in the macOS Keychain, keyed by studio. Every call carries it; the site reads the grant from the store on each call, so a removed Mac is refused at once. "Last used" is written at most once an hour.

**One path for project commands.** Today `cliActor()` is a nameless studio person with the store in hand. It becomes a `Review` over HTTP that calls the studio's API with the Mac token. The service and its scope checks run on the site, the same code the panel uses, so the CLI can do nothing a signed-in person cannot.

**Sharing.** `share` checks, on the Mac: on main, nothing uncommitted, pushed, and the live build's commit is in this copy's history (after a fetch). Then `builds.start` answers a build id and an upload permit for each file, scoped to that project's build path; the Mac uploads straight to the file store, so the site's request size limit does not apply. `builds.finish` sends the commit and the file list, plus the build that was live when the share started. The site checks every file is there and swaps the pointer only if the live build is still that one; otherwise the share stops with "Max shared while you were sharing".

**GitHub, by home.**

| Home | Give access | New project by a member | Take access away |
| --- | --- | --- | --- |
| Org | Add to the studio's team (one per studio), which has write on every studio repo. Joining the team invites to the org | The member's Claude creates the repo in the org and gives the team write | Remove from the team. Leaving the org is asked separately, since the org may hold other work |
| Personal account | Add as collaborator on each studio repo; Claude accepts the invites on the member's Mac | A request on the studio page; the owner's Claude creates the repo and adds every member | Remove as collaborator on each studio repo |
| Elsewhere (a client's org) | Shown as "managed by <owner>"; **Work on this** without access says who to ask | Not offered | Shown, never done |

Pending GitHub changes show on the person's row ("Waiting for GitHub access to 2 repos"). They run the next time the owner opens Claude in any linked project, after one line saying what will change, or at once from **Copy prompt**. A member's GitHub username comes from the owner when adding them, or from `gh` on their Mac at `join`.

**The owner's move to one path.** After the upgrade, the first project command on the owner's Mac says "This Mac needs to join your studio once" and Claude runs `join`. Studio commands keep reading the studio folder.

## 4. Risks and edge cases

| Case | What happens |
| --- | --- |
| Someone sends Max a `/connect` link for their own code | The page names the Mac and the code must match what Max's Claude shows. Codes last 10 minutes and are used once. A page reached with no matching `join` running shows "Did you just run join? If not, close this page." |
| A stolen Mac | Its row is removed; the next call is refused. The Keychain entry is useless after that. Local copies stay; the confirmation says so. |
| Max can see a project but not its repo | **Work on this** checks first and stops with "You need access to this project's repo. Miles has been asked." Never a git error. |
| A project saved to This computer, with no repo | **Work on this** is not offered. The owner's Claude offers to create the repo in the studio's home first. |
| Two people edit the same prototype on one day | Claude pulls before work and pushes after each change. A conflict Claude cannot resolve is shown as two choices, never as conflict markers. |
| Two shares at the same moment | The pointer swap refuses the second; nothing of the first is lost. |
| A share from a branch or a worktree | Refused until the work is on main. Claude offers to bring it there. |
| The Mac's Design Hub is older than the site, or newer | M14. |
| Old projects linked with the keys | Keep working only after one `join`. No project falls back to the keys. |
| The free plan's limits | Direct uploads and per-call grant reads cost store and file operations. On Vercel's free plan, Blob allows 2,000 advanced operations a month and every file `put` is one: the sample project is 43 files, so a studio gets about 45 shares a month across all its clients, and past the quota all Blob access stops for 30 days. Direct uploads do not change the count. Slice 1 measures a real share's operations and the grant reads before anything is built on them, and `share` refuses before an upload that would end the quota. |
| A member removed while GitHub changes are pending | Studio access ends at once. The row shows the GitHub changes still to run until the owner's Claude runs them. |
| Max's GitHub username unknown when he is added | Filled at `join` from `gh`. Until then his GitHub access waits, and **Work on this** says so. |

## 5. Contracts (sketch)

```ts
// core/review/model.ts
type Person = { /* as today */ role: 'owner' | 'member' | null; clients: 'all' | null; github: string | null };
// Studio people: clients 'all'. Client people: clients null, client as today. role is null for Client people.
type Device = { id: string; person: string; name: string; createdAt: string; lastUsedAt: string; revokedAt: string | null };

// core/review/policy.ts: inScope reads clients === 'all' where it reads client === null today.

// store: studio:devices, studio:connect:<code> (10 minutes), studio:github (pending changes)
// project record gains: repo { host: 'github', owner, name } | null, shared { by, commit, at } | null

// API ops (studio host, Mac token or session): devices.start, devices.collect, devices.list, devices.revoke,
// builds.start (permits), builds.finish (commit, files, expected), projects.create, github.pending, github.done
// Every call sends the CLI version; every answer sends the site's.
```

## 6. Slices

Each slice leaves `pnpm check`, `pnpm test` and `pnpm quality` green, one commit per package, on main. The release is cut after slice 7.

| # | Delivers | Checks that must pass |
| --- | --- | --- |
| 1 | Learning test, orchestrator alone, kept in `studio-members-findings.md`: (a) Vercel Blob client uploads into the studio's private store, scoped to one path, on the free plan, and their operation count for a real share; (b) a device-code round trip through the studio site's functions; (c) GitHub: reading whether a home is an org and whether members may create repos, team write on org repos, adding and removing a collaborator on a personal repo, accepting an invite from the invitee's `gh`, a collaborator merging a pull request. | Each part records the request, the answer, and whether it worked on free plans. Anything that needs a paid plan stops the plan and goes to Miles. |
| 2 | The model: `role`, `clients: 'all'`, `github`, devices in the store, `inScope` on `clients`, no end date for studio people. | Policy tests: `'all'` passes exactly what today's studio person passes. The `KV` conformance suite on memory, Upstash and Postgres. |
| 3 | `design-hub join`, the connect page, Mac tokens in the Keychain, Macs on the person's row, Remove Mac, refusal on the next call. | Gate and API tests for each row of section 4 about Macs. A code used twice, late, or from another studio is refused. |
| 4 | One path: the HTTP `Review`, every project command moved to it, names on every change, the version check, the owner's one-time `join`. | No project command opens the store or reads the studio folder. Comments and shares record the person. Both version mismatches stop cleanly. |
| 5 | Sharing over the API: permits, `builds.finish` with the swap, the main, pushed and history checks, "Shared by" on the project. | Share tests for each row of M10 and section 4 about shares. |
| 6 | GitHub: repo on the project, home detection, **Work on this** (find, pull or clone, access check, invite accept), **New project** both ways, pending changes and the owner's run, **Remove from studio**. | Tests with a fake GitHub for each home in section 3. The walkthrough with Max on Miles's real studio. |
| 7 | The studio page (Work on this, New project, Shared by, Macs, Remove from studio, GitHub pending), designed with Miles in his own session: the orchestrator stops after slice 6 and starts again when he says the design is on main; the setup app's **Join my studio**; the guide; `miles-design-hub` and `miles-deploy`; the version; `release-check`; publish. | One reviewer on the UI with `emil-ui-review`; the walkthrough in section 1. |

## 7. Answered questions

Miles answered all four after the design session.

1. **Client people.** A member adds and removes client people (Dana at Acme), as any studio person can today. Only the owner adds or removes studio people, since that touches Macs and GitHub.
2. **When GitHub changes run.** At the owner's next Claude session in any linked project, after a one-line notice, or at once from **Copy prompt**. As section 3 says.
3. **A member with no GitHub account.** Parked until after Max has joined. When it comes: question cards for choices, the private secret card for anything secret.
4. **The Suits & Sandals studio's GitHub home.** Miles's personal account for now. It moves to the `suits-sandals-lab` org once he has tested everything end to end. So slice 6 must make a change of home cheap: the home is one value in `studio.json`, new repos go to the new home, existing repos keep working where they are (access is per repo, M5), and moving a repo is never part of changing the home.

## 8. How it is built and working with Miles

One orchestrator (Fable 5.2, medium) runs one slice at a time and writes no product code itself. It starts by pulling main and tells Miles one line at each phase.

0. **Look, size, ask.** Read only, look at every account and repo the slice names. Over 3,000 changed lines, cut the slice into parts that each work end to end and leave the three checks green, and run steps 1 to 4 once per part. Then ask Miles for everything the slice needs from him, in one stop.
1. **Build.** One builder (Opus 5.5, high). Its brief names the slice's row and the sections of this file it needs, never "read everything", and the findings file only by the parts it names. It runs the three checks. Every agent's report is 15 lines at most, with detail in a scratchpad file.
2. **Run and review at once.** The orchestrator runs the slice for real as soon as the checks pass. Meanwhile one reviewer (Fable 5.2, high) reads the diff in fresh context, with this file and not the builder's report. Slices 3 and 4 get two reviewers, each a full read, since they change who can do what. **Findings** are only what a normal person doing normal steps hits (a broken command, the wrong studio, a secret shown, data exposed or deleted) or what lets someone reach a client's work they should not, each with a failing input. Everything else is a **note**, one line each.
3. **Fix, once.** Resume the builder with every finding, every defect the real run showed, and the notes a normal person would meet. Each fix adds a test that failed before it. Other notes go to the backlog as one item.
4. **Prove, then commit.** The three checks, the reviewer's failing inputs again, the real run again for what changed. No second round, except a fix that changed a rule in the gate, the session or the store's scope gets one fresh read of that fix alone.

Simple first: the builder takes the simplest build that is correct and keeps clients apart. A change made only for speed or cost waits for Miles's choice. UI slices name Emil's skills in every brief: `emil-forms-and-inputs` for the connect page and the add-person form, `emil-interaction-details` for the copied prompt and the Allow step, `emil-unslop-writing` for every line Max reads, and the reviewer runs `emil-ui-review`.

**Working with Miles.** Questions go through the question UI, two per stop at most, recommended option first, written for someone who does not read the code. A report to him is three lines: done, safe, what is needed from him. Ask only for money, creating or deleting anything on an account, DNS, publishing, anything a client or Miles sees on screen, and changes made only for speed or cost. A secret or login only he has goes through the secret prompt. A publish needs him at the keyboard. Anything found outside the slice goes to the `Design Hub/Toolkit` board with `roxas-vault`. No dates in anything written.

| Slice | The reviewer hunts for |
| --- | --- |
| 2 | Any check where `'all'` passes something today's studio person does not, or a Client passes anything new |
| 3 | A Mac token that works after removal, on another studio, or for another person; a connect code that works twice or late |
| 4 | A project command that still reads the studio folder or the store; a change recorded without a person |
| 5 | A permit that writes outside its build path; a pointer swapped over newer work without the named yes |
| 6 | A repo created or access given that the owner did not see listed; a git error shown to a member |
