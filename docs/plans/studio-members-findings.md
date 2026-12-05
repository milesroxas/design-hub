# Studio members: slice 1 findings

Four learning tests on real accounts, run for `studio-members.md` slice 1. Slices 2 to 4 build on section 5, "What the build uses". Scratch code lives outside this repo, in the sandbox project `dh-test-studio-members`; the lines that decide a result are inline here. Tokens, secrets and account ids are left out.

"Free" below is a Vercel Hobby team and a free GitHub org; "Pro" is a paid Vercel team. Nothing needed a paid plan.

| Part | Check | Result |
| --- | --- | --- |
| (a) Upload permits into a private store | one permit writes one path, never over a file, never reads or deletes; the cost of a real share | **Pass on free and on Pro.** A permit is made on the site with no network call and costs nothing. A share of N files costs N + 1 Advanced Operations. |
| (b) Mac approval round trip | `/api/mac` passes the gate with no session; started by `npx` from an empty folder | **Pass on free and on Pro.** Code shown 3 s after `npx` starts; token in the Keychain 3 s after **Allow**. |
| (c) GitHub | home type, who may create repos, team write, collaborator add and remove, invite accepted by the invitee's `gh` scopes, a collaborator merging a pull request | **Pass on a free org and a personal account.** Two things the plan did not expect: an org's base permission, and the scope that removes someone from an org (section 3). |
| (d) Keychain | write and read a token with no secret in any command's arguments, no prompt on a read | **Pass.** Write 26 ms, read 11 to 14 ms, five reads with no prompt. |

## 1. Part (a): upload permits

SDK `@vercel/blob` 2.9.0, the version the package already uses. One private store per account, made with `vercel blob create-store <name> --access private --yes` from the linked project folder, which gives the site `BLOB_READ_WRITE_TOKEN`.

### Two kinds of permit, both tried

**Client token** (`generateClientTokenFromReadWriteToken`, from `@vercel/blob/client`). The site signs it with the store's read-write token; the SDK's code makes no request (`signPayload` over the options, then base64), and 200 of them moved no counter. The Mac uploads with `put(pathname, body, { access: 'private', token })` from the same module, straight to the store.

```ts
const token = await generateClientTokenFromReadWriteToken({
  pathname,                      // the one path this permit writes
  allowOverwrite: false,
  addRandomSuffix: false,
  maximumSizeInBytes: file.size,
  allowedContentTypes: [file.type],
  validUntil: Date.now() + 10 * 60_000,
});
```

| Tried with one client token | Answer |
| --- | --- |
| `put` to its own path | 200 |
| `put` to another file in the same build, or another client's folder | refused, `BlobPathnameMismatchError` |
| `put` to its own path a second time | refused, "This blob already exists" |
| `pathname` set to `<build>/*` or `<build>/`, then a file under it | refused: a token names one path, there is no prefix form |
| `access: 'public'` | refused, "Cannot use public access on a private store" |
| past `validUntil` | refused, `BlobClientTokenExpiredError` |
| body over `maximumSizeInBytes` | refused, `BlobFileTooLargeError` |
| payload edited to name another path | refused, `BlobAccessError` |
| `list`, `del` | refused, "Operation not allowed with client token" |
| `get` of the file it wrote | 403 |

**Presigned URL** (`issueSignedToken`, then `presignUrl`). One request to Vercel returns signing material for the whole store (`pathname: '*'`; a glob such as `<build>/*` is refused); the site then signs one `PUT` URL per file with no further request. Same guarantees: the URL moved to another path, or with its overwrite flag flipped, is "invalid presigned signature"; used as `DELETE` or `GET` it is refused; a second `PUT` is "already exists". It works with the site's own credentials.

It failed a real share. The URL's content-type check compares against a normalised type, so 21 `.js` files allowed as `text/javascript` were refused: `"contentType" application/javascript is not allowed`. The client token took the same 44 files with the same types.

**The type on a client token is matched as an exact string.** The share above used bare types (`text/javascript`). The package's own (`typeOf` in `core/files.ts`) carry `; charset=utf-8` on text files, so those were run separately on the Pro store:

| `allowedContentTypes` | `contentType` sent | Answer |
| --- | --- | --- |
| `text/javascript; charset=utf-8` | the same string | stored as `text/javascript; charset=utf-8` |
| `text/javascript; charset=utf-8` | `text/javascript` | refused, "Content type mismatch" |
| `text/javascript` | `text/javascript; charset=utf-8` | refused |
| `text/javascript; charset=utf-8` | none: the SDK guesses from the name | refused, it guessed `application/javascript` |
| `text/html; charset=utf-8`, `text/css; charset=utf-8`, `font/woff2` | the same string | stored as sent |

So the site puts `typeOf(path)` in the permit and the Mac sends that same string as `contentType`, taken from the permit, never worked out again on the Mac.

### A real share, through the deployed scratch site

The sample project built with `buildHub` is 44 files, 1,171,107 bytes, the largest 540,178. `builds.start` on the site makes 44 client tokens; the Mac uploads 8 at a time; `builds.finish` lists the build's prefix and compares paths and sizes.

| | Free | Pro |
| --- | --- | --- |
| Making 44 permits on the site | 9 ms | 13 ms |
| `builds.start` round trip, seen from the Mac | 195 ms | 185 ms |
| The 44 permits as JSON | 28 KB | 28 KB |
| Uploading 44 files | 918 ms | 922 ms |
| `builds.finish` list, one page | 79 ms | 75 ms |

A 5 MB body posted to `/api/mac` is answered 413 by Vercel before the function runs, so files cannot go through the site: direct upload is required, as the plan says.

### What each call costs, counted on the free team

The free team's counters are exact (`GET /v2/usage?type=storage_blob`) and settle about 90 seconds after a call. One step at a time, on a store nothing else used:

| Step | Advanced | Simple |
| --- | --- | --- |
| One share: 44 uploads by client token, 1 list | +45 | +45 |
| 200 client tokens made, none used | 0 | 0 |
| 10 uploads | +10 | +11 |
| 1 upload, then 10 more to the same path, all refused "already exists" | +11 | +11 |
| 10 uploads refused for the wrong path | 0 | 0 |
| 5 `issueSignedToken` | 0 | 0 |
| 5 `list` | +5 | +5 |
| 10 `head` (and 1 list) | +1 | +22 |
| 20 `get` of one file (and 1 list) | +1 | +2 |
| 44 `get` of 44 files (and 1 list) | +1 | +44 |
| `del` of 44 files in one call (and 1 list) | +1 | +45 |

So: a permit is free; an upload is one Advanced Operation, and so is an upload refused because the file exists; a list is one; a delete is no Advanced Operation and one Simple per file; a first read of a file is one Simple and repeats inside the store's cache are free. Pro was not counted per call: its usage comes in dollars for the whole team, and a real studio shares that team.

The free quota is 2,000 Advanced and 10,000 Simple a month, and past either all Blob access stops for 30 days (`studios-findings.md`, section 4). A share of N files with its check and its prune is N + 2 Advanced and about 3N Simple (upload, later delete, first reads), so Advanced runs out first: about 43 shares of the sample project.

## 2. Part (b): approving a Mac

The scratch site is laid out like a studio site: `proxy.ts` named in `vercel.json` as `proxy.entrypoint`, matching every path, with functions under `api/`.

```ts
// proxy.ts: nothing passes without the session cookie, except the Mac door
if (url.pathname === '/api/mac') return next({ headers });   // no cookie read
if (!session || cookie !== session) return new Response('Sign in first.', { status: 401 });
return next();
```

| Request | Answer |
| --- | --- |
| `GET /` with no cookie | 401 from the proxy |
| `GET /connect?code=…` with no cookie | 401 from the proxy |
| `POST /api/mac` `{ op: 'echo' }` with no cookie | 200: the function ran |
| `POST /api/mac` `whoami` with no token | 401 from the function |
| `POST /api/mac` `devices.approve` with a valid session cookie | refused: the Mac door has no approve |
| `POST /api/review` `devices.approve`, no cookie | 401 |
| the same with the cookie and `Origin` of another site | 403 |
| the same with the cookie and same origin | 200, once; a second time 409 |
| `POST /api/review` with a Mac token and no cookie | 401 |
| `POST /api/review` with a Mac token and the cookie | 403, by the function's own rule |
| `devices.collect` after the token was collected | 404 |
| `/connect` response headers | `X-Frame-Options: DENY` from `vercel.json` |

What the proxy can and cannot do to the request a function receives, each form deployed and called with forged headers:

| Form | A header it sets | A header it leaves out | Sent back to the caller |
| --- | --- | --- | --- |
| `next({ headers })`, the form the gate uses today for `set-cookie` | reaches the function and replaces the caller's value | still reaches the function: `cookie` was left out and the function saw it | yes: these are the response's headers |
| `next({ request: { headers } })` | reaches the function and replaces the caller's value | gone: the function saw no `cookie` | no |

- So the gate can take the cookie away from `/api/mac`, but only with the `request` form, which it does not use today. `/api/mac` must not read a cookie in its own code either way.
- Anything passed with the first form goes back to the caller, so nothing private goes in it.
- A forged `x-real-ip: 1.2.3.4` did not reach the function; it saw a value Vercel set. The cap on `devices.start` reads the address in the function with `ipAddress(request)`, never from a header the proxy adds.
- The function checked its own token and the session door checked its own cookie, as `api/files.ts` does today (S5).

The round trip, by `npx` from an empty folder:

```bash
npx -y --package="file:/abs/path/dh-test-join-0.0.0.tgz" dh-test-join join --studio https://<site>
```

`join` calls `devices.start` (no sign-in), prints the code, polls `devices.collect` with its secret every 2 seconds, writes the token to the Keychain, then calls `whoami` with it. Start to code on screen: 3 s. **Allow** to done: 3 s. The folder stayed empty. The signed-in person was a test cookie standing in for a real session; the approve call is the same-origin POST the connect page makes.

- `npx -y /abs/path/pkg.tgz <args>` does not work: npm runs the path as a command (`sh: …tgz: Permission denied`). A tarball needs `--package=file:<abs path>` and the bin's name.
- The real package from a tarball (`pnpm pack`, 633 KB): `npx -y --package=file:<tgz> design-hub --help` answered in 6 s cold and 1 s warm from an empty folder, with this Mac's npm cache holding the dependencies. A Mac that has never installed them was not timed.
- `os.hostname()` gave `Mac` on one run and `<name>.local` on another. The Mac's name in the list should come from `scutil --get ComputerName`.
- The scratch store was Vercel's runtime cache, which was enough to carry a code between two function calls. It proves nothing about the studio's KV.

## 3. Part (c): GitHub

Run with `gh api`, one call at a time. The owner is the studio owner's own sign-in; the invitee is a second account with only the scopes `gh auth login` gives by default: `repo`, `read:org`, `gist`. The answers below were read off the calls as they ran; unlike parts (a), (b) and (d) there is no script or saved log, and the write steps cannot be run again without inviting someone again.

### Reading the home

| Read | Call | Seen |
| --- | --- | --- |
| Org or personal | `GET /users/<home>` → `type` | `Organization` or `User`. One call for both. |
| May members create repos | `GET /orgs/<org>` → `members_can_create_repositories`, `members_can_create_private_repositories` | `true`, `true` for the owner and for a member. For someone outside the org both read `null`. |
| The org's base permission | same call → `default_repository_permission` | `read` for the owner; `null` for a member and for an outsider. Only the owner's Mac can read it. |
| The org's plan | same call → `plan.name` | `free` |

### Personal account

| Step | Call | Answer |
| --- | --- | --- |
| Add | `PUT /repos/<owner>/<repo>/collaborators/<user>` `permission=push` | 201 with an invitation `id`. An unknown username is 404. |
| Pending, owner's view | `GET /repos/<owner>/<repo>/invitations` | the invitee and `write` |
| Pending, invitee's view | `GET /user/repository_invitations` | the same `id` and repo |
| Accept, by the invitee | `PATCH /user/repository_invitations/<id>` | 204 with the default scopes |
| Before accepting | `GET /repos/<owner>/<repo>` as the invitee | 404 |
| After | same | `pull` and `push`, not `admin` |
| Push a branch, open a pull request, merge it, all as the invitee | `git push` over https with the token, `gh pr create`, `gh pr merge --merge` | merged, `mergedBy` the invitee |
| The invitee adds a collaborator, or deletes the repo | | 404, 403 |
| Remove | `DELETE /repos/<owner>/<repo>/collaborators/<user>` | 204; the invitee then gets 404. Removing someone already gone is also 204. |
| Cancel an invite not yet accepted | `DELETE /repos/<owner>/<repo>/invitations/<id>` | 204; it leaves the invitee's list |

A direct push to the default branch by the invitee was not run.

### Org

| Step | Call | Answer |
| --- | --- | --- |
| Make the team | `POST /orgs/<org>/teams` `privacy=closed` | 201 with `repo` and `read:org`, as an org owner. GitHub's docs ask for `admin:org` here; it was not needed on this org. The build checks the scope before it relies on this and treats a 403 as "add the scope". |
| Team write on a repo | `PUT /orgs/<org>/teams/<team>/repos/<org>/<repo>` `permission=push` | 204 |
| Add to the team | `PUT /orgs/<org>/teams/<team>/memberships/<user>` | `state: pending`: it is an invitation to the org. The repo is 404 for the invitee until accepted. |
| Accept, by the invitee | `PATCH /user/memberships/orgs/<org>` `state=active` | 202 with the default scopes (the docs say 200; the build takes any 2xx) |
| After | `GET` the team's repo as the member | `pull` and `push` |
| The member creates a repo in the org | `POST /orgs/<org>/repos` | 201, and the member is its **admin** |
| The member gives the team write on it | the team call above, as the member | 204 |
| The member adds someone to the team, or deletes the team's repo | | 403, 403 |
| Remove from the team | `DELETE /orgs/<org>/teams/<team>/memberships/<user>` | 204 |
| Remove from the org | `DELETE /orgs/<org>/memberships/<user>` | **403 without `admin:org`**; 204 with it. After it every org repo is 404 for them. |

Three things the plan must take in:

1. **An org's base permission reaches every repo in it.** This org's is `read`, so the member could read a real private repo the team never held, from the moment they accepted. A studio's team does not fence a member in; the org does, and the org may hold other work. The plan's row "Joining the team invites to the org" is true and is wider than it reads.
2. **Removing from the team is not removal.** After it the member kept `pull` on the team's repo (the base permission) and kept `admin` on the repo they had created. Only removal from the org ended both. The repo they made stayed in the org with the owner as admin.
3. **Removing from the org needs `admin:org`,** which `gh auth login` does not give. The owner's Mac needs `gh auth refresh -h github.com -s admin:org` once, a browser step. Making the team and adding to it do not need it.

## 4. Part (d): the Keychain

`/usr/bin/security`, the login keychain, a generic password.

```ts
const security = (args: string[], input?: string) => spawnSync('/usr/bin/security', args, { input, encoding: 'utf8' });
// write: the whole command, secret included, goes over stdin. No shell, so nothing is in any argv.
security(['-i'], `add-generic-password -U -a ${account} -s ${service} -l "${label}" -w ${token}\n`);
// read: the secret comes back on stdout
security(['find-generic-password', '-a', account, '-s', service, '-w']).stdout.trim();
// remove
security(['delete-generic-password', '-a', account, '-s', service]);
```

| Check | Seen |
| --- | --- |
| Write through `security -i` | exit 0, 26 ms |
| Five reads from Node (`spawnSync`) | the same token each time, 11 to 14 ms, no prompt |
| The secret in `ps -axo command` while a write was open | absent |
| A value with a space, both quotes, a backslash and `$`, written quoted | read back the same |
| A missing item | exit 44, "The specified item could not be found in the keychain." |
| Delete, then read | exit 0, then 44 |
| `add-generic-password … -w` last, secret piped twice on stdin | also works; it asks for the value twice, so `-i` is simpler |

`security -i` runs each line it is given as a command. A token with a newline in it ran a second command (tried: it wrote a second item). So every value in the write line is checked first and the write refused otherwise: the token against `^[A-Za-z0-9_-]{20,200}$`, the account against the studio id's own rule, and the label is fixed text, never the studio's name, which the site chooses. The write was run from Node as above; the same line through a shell (`printf … | security -i`) was not run, and from Node it would put the token in `sh`'s arguments.

`-U` replaces an existing item, so a second `join` needs no delete first. No prompt appeared because the item is read by the tool that made it; another program reading it would be asked. A locked keychain, such as over ssh, was not tried.

## 5. What the build uses

**The month's file budget.** On a free studio the site refuses a share when the files it has permitted in that stretch, plus this share's files, pass **1,800**. Counted by day in UTC (`usage`, `'<yyyy-mm-dd>'` → files, HINCRBY at `builds.start`) and summed over today and the 31 days before it, 32 day counts: Vercel's wall lifts "after 30 days", which is not a calendar month, and a count per calendar month could permit 3,600 inside one 30-day stretch. Thirty day counts are not enough either: files late on one day and early on the day 30 later are under 30 days apart and fall in different sums. 1,800 leaves 200 Advanced Operations for what the count does not see: the two lists each share makes (about 80 at 40 shares), an upload sent again after it landed (refused as "already exists", and counted by Vercel), and whatever the owner's `studio` commands and the dashboard list. It is a guard against an ordinary month, not a proof: a share sent with the keys by an older version is not counted, and Simple Operations (10,000) have no guard because Advanced run out first. The message gives the count and the day the oldest counted day drops out. A paid studio has no budget. How the site knows free from paid was not tested: it is a value the owner's `studio` commands record, not something the site reads from Vercel.

**The permit call.** `generateClientTokenFromReadWriteToken` from `@vercel/blob/client`, one per file, with the options in section 1: the build's exact path, `allowOverwrite: false`, `addRandomSuffix: false`, the file's size as `maximumSizeInBytes`, `typeOf(path)` as the one `allowedContentTypes`, ten minutes. The permit carries the path, the token and that type; the Mac uploads with `put` from the same module, `access: 'private'`, `contentType` the permit's type to the letter (section 1). Not the presigned URL: it refused `text/javascript`. The call needs `BLOB_READ_WRITE_TOKEN` in the site's environment, which a store made by the CLI has; `builds.start` should answer plainly when it is missing. `builds.finish` checks with one `list` of the build's prefix, comparing path and size. A permit that was never used cannot be taken back; it ends by its ten minutes, and a file uploaded after a lost claim is removed by the next prune.

**The gate route for `/api/mac`.** A new kind in `studioRouteOf` (`core/prototype.ts`), `/api/mac` → `mac`, answered in `studioHost` (`server/gate.ts`) before `session(…)` is read: `{ pass: 'next' }` with no session headers, POST only. Client hosts go through `routeOf`, which has no such path: a Mac calling one gets the sign-in answer (401), since the gate reads the session before the route, and a signed-in browser gets 404. Neither reaches a function. `/connect` is a signed-in page of the studio host, beside `/`. The site gets `api/mac.ts` and its `functions` entry in `vercel.json`. `templates/studio/` reaches only a new studio folder (`scaffold` in `scripts/studio.ts` keeps a folder that exists, and `deploy` never copies the template), so `studio deploy` must write `api/mac.ts` and the `vercel.json` entry into a folder made by an older version, or `join` gets a 404 on every studio that exists today. The function checks the Mac token itself, never reads `cookie`, and reads the caller's address with `ipAddress(request)` (section 2).

**The Keychain commands.** The three in section 4, run with `spawnSync` and no shell. Service `design-hub`, account the studio's id, label the fixed text "Design Hub". Write with `security -i` over stdin, `-U`, after the checks in section 4 on the token and the id. Exit 44 on a read means "This Mac has not joined that studio."

Also for the build:

- `npx` from a tarball is `npx -y --package=file:<abs path> design-hub join …` (slice 4's walkthrough before the publish).
- The Mac's name is `scutil --get ComputerName`.
- `studio.json` already holds `owner`, a person's id, set by `studio create --owner`. Slice 2's one-time step can read it before it looks for "the one studio person".
- The owner's Mac needs `admin:org` only on an org home and only to remove someone from the org.

## 6. Not run

- A share's cost counted per call on Pro (the free team's counts stand in).
- `issueSignedToken` with OIDC alone, on a site with no read-write token. The scratch site had both.
- A direct push to the default branch by a collaborator; branch protection of any kind.
- An org that forbids members creating repos; an org with base permission `none`.
- A locked keychain; a read by a program other than `security`.
- `npx` on a Mac with an empty npm cache; a Mac without Node.
- The studio's KV under the approval records. Slice 2's conformance suite covers it.
- Whether Vercel's free quota is counted over a calendar month or a rolling 30 days. The budget above assumes the stricter reading.
- The store reads each Mac call makes (the grant and the person), which the plan's section 4 asked this slice to measure. They are KV reads, not Blob operations, and the scratch site had no KV. Slice 2 counts them in its real run.
- The SDK's own retries on an upload.
