---
name: miles-design-hub
description: "Start a new Design Hub project: ask every question up front, create it with `npm create @milesroxas/design-hub`, run the setup, hand off to the first feature or the Paper or Figma skill. Global install only; never load inside a project. Triggers on: design hub, new design project, new client, add a client and start its project, start a project, new prototype repo, set up prototypes, from the template."
---

# Design Hub

The entry point. The user never starts in a terminal: they ask for a new project, this skill asks every question before it touches disk, then runs two commands and hands off. A question asked up front is one Claude never guesses later.

Someone who does not use Claude Code gets the same result from the setup app: `Design Hub.command` in the Design Hub repo opens a page that asks the name, the place and GitHub, then runs the same two commands. Point a non-technical user there instead of this skill when they ask how to start without Claude.

## 1. Check the machine first

These are read-only, and their answers become the choices in step 2, so run them before asking anything.

```bash
node --version                          # 22.18 or newer; else install the current LTS
pnpm --version                          # else: corepack enable
gh auth status                          # the signed-in account; none means "No GitHub repo" is the only working choice until gh auth login
gh api user/orgs --jq '.[].login'       # the orgs that can own the repo
```

The project uses `impeccable` (`pbakaus/impeccable`) for a design pass when it is there, and works without it. Never install a skill: installing changes the user's machine beyond this project. Check `~/.claude/skills/`, and when it is missing, name it, with where it comes from, in one line after the closing message.

A cloud container (a home such as `/home/user`, a fresh VM per session) loses anything installed under `~` when the session ends. There, default the location to the working directory and skip step 4a: T3 Code runs on the user's own machine.

## 2. Ask before anything is created

Ask with the host's question tool (`AskUserQuestion` in Claude Code), never as a numbered list in chat. Why: each answer is one click, the recommended choice is already marked, and nothing gets skipped in a wall of text. The tool takes at most 4 questions per call and 2 to 4 options per question, and it always adds "Other" for a typed answer. Put the recommended option first with "(Recommended)" at the end of its label. Take every answer the request gives (name, folder, tracks, studio, client, the client's first person) and drop those questions, and a round left with none. A request to set up a new client, such as the prompt the studio hub copies, is the owner's word for `client add`, and makes Share a yes.

**Names first, in the question tool.** Only names have no fixed choices: the project's name and, for a new client, the client's name and its first person (and their company when it is not the client). Ask every one the request lacks in the first question call, before round 1, one question each, so every round after can offer choices made from them. The project's name comes first: "What's the project called? Type it in Other." Why: the starter prompt carries no placeholder to delete and retype, so the user types each name once, into the box the tool gives, then only clicks. Offer each name's likely values as its options: a name the request implies, the working folder's name when it is not the home folder or a dev root, the client's name as its own company. The tool needs two options: with fewer, fill the project's with `prototypes` and `design-hub`, since the user mostly types in "Other". A name with no likely value at all (usually the client's first person) goes in one short chat message after that call. Never ask the project's name in chat when the tool is there, and when a later answer has a likely value (a slug made from a name), offer it as the recommended option so "Other" is only for a different one.

**Round 1: the project.**

| Header | Question | Options |
|---|---|---|
| Location | Where should `<name>` live? Its folder name becomes the repo name. | `~/Developer/<name>` (Recommended) · `~/Design/<name>`; in a cloud container, `<working dir>/<name>` (Recommended). "Other" takes any absolute path. |
| GitHub | Who owns the repo, and who can see it? | `<gh login>`, private (Recommended) · `<gh login>`, public · `<org>`, private for the first org from step 1 · No GitHub repo. "Other" takes another owner. |
| Tracks | What is this engagement? Pick every one that applies. (`multiSelect: true`) | Product: app screens, handed to the client's engineers as a spec · Website: pages on a CMS · Brand collateral: social posts, slides, print. A full-service project picks all three. |
| Start | How should the project start? | Blank: an empty hub, ready for the first feature (Recommended) · From a Paper or Figma comp · The samples: a finished example of each track to look at first |

The tracks decide everything a shell question used to: product draws `AppShell`, website draws `SiteShell`, brand draws fixed-size artboards with no shell. Never ask about a shell separately.

**Round 2: the setup.** Ask Platform only with the website track.

| Header | Question | Options |
|---|---|---|
| Platform | Where is the website built? | Webflow · Payload · WordPress · EmDash: Astro, deployed on Cloudflare. "Other": not decided yet, which leaves the platform unset until the port asks. |
| TypeSafe | Turn on TypeSafe checks? They catch a prototype drifting from its brief, a state missing from its README and a private contact before you share, and you can turn them on later by asking Claude to turn on TypeSafe. | Off (Recommended) · On: I have an API key. Ask it in exactly these words: one sentence says what it gives and how to turn it on later, so Off is never a door closed. Why opt-in: a template anyone can use cannot require a paid account. |

**Round 3: the share link, and the front end.** Ask Front end only for Payload or WordPress: Webflow renders its own pages and EmDash is always Astro.

| Header | Question | Options |
|---|---|---|
| Share | Share the prototypes through a studio now? Each person signs in with their own link on their client's address. | Yes (Recommended) · Later. Why now: everything it needs is answered in one sitting, and the first link proves the share works before there is client work on it. Ask it only when this Mac joined a studio or holds a studio's folder. No command lists them: read `~/.design-hub/studios.json`, which holds no secret: `joined` has each studio this Mac joined, with its `address`, and `studios` each studio folder on this machine, by slug. With neither, ask the user for the studio's address (from their invite) and `miles-deploy` joins it; with no studio at all, it is Later, and `miles-deploy` sets one up with its owner. |
| Studio | Which studio shares this project? | One option per studio there: a joined studio's `address`, or a folder's slug. Asked only with Share a yes and more than one studio; with one, it is that one. A request that names `studio.<apex>`, as the studio hub's prompt does, picks the studio joined at that address, or the folder whose `studio.json` has that `apex`, unasked. None matches: this Mac has not joined it, and `miles-deploy` runs `join` for it before step 4b. Every command below names it with `--studio`. `project link`, `share` and `people` need only a Mac that joined; steps 1 and 4 need the studio's folder, the owner's. |
| Client | Which client is this project for? | A client the studio has (its slug, typed) · A new client. Asked only with Share a yes, and not when the request says it is a new client. A new client needs the studio owner's word, since it adds an address and a DNS record: ask for it in the same round. |
| Front end | Which front end will the site use? | Astro (Recommended) · Next.js |

**Round 3b: a new client.** Only for a new client, with its name from the first message.

| Header | Question | Options |
|---|---|---|
| Slug | The client's slug, used in its address? | `<kebab-case of its name>` (Recommended) · a shorter form of it, when there is one. Never studio, www, api, mail or site. |
| Address | Serve it at `<slug>.<apex>`, or a codename? | `<slug>.<apex>` (Recommended) · A codename (typed in "Other"). Asked only when the studio's `studio.json` has `dns.mode` `per-host` or `manual`: then the address is public in certificate logs, and a codename keeps the client's name out of them. |
| Access | How long do the client's people keep access? | 3 months (Recommended) · 6 months · Open-ended |
| Path | The project's path on the client's address? | `/<kebab-case of the project name>/` (Recommended) · a shorter form. The client reads it, so nothing internal. |

**Round 4: typed answers, one short chat message each, only for what was chosen.**

- Paper or Figma comp: the link to the frame or page, in Paper or Figma, and which frames hold the shell of each track: the sidebar and top bar for product, the header, footer and any pre-footer for website. A `figma.com` link is Figma; anything else is Paper.
- TypeSafe on: the API key, pasted into a field, never into chat. Use the first that works: the host's secret field that saves to a file (`request_secret` with `delivery: "file"` in T3 Code), passed to bootstrap as `--typesafe-key-file`; else, on a Mac, `--typesafe-key-dialog` in step 4, which opens a password box for the user to paste into (tell them it is coming); else ask the user to save the key in a plain text file and send its path. Why: a key typed in chat, or written into a command, stays in the transcript.
- Always, last: "Anything about the product for `PRODUCT.md`? Reply 'skip' to leave it empty."

Without a question tool (another agent, or a host that lacks one), ask everything in one message with defaults in brackets, and wait for every answer. Nothing in steps 3 to 6 runs until every round is answered.

With Share answered Later, sharing comes later, with `miles-deploy`.

## 3. Create the project

```bash
npm create @milesroxas/design-hub@latest -- --path <path> --visibility private|public|none [--owner <owner>] \
  --track <track> [--track <track> ...] [--platform webflow|payload|wordpress|emdash] [--frontend astro|next] [--blank]
```

For a project `design-hub project new` just made in a studio, with no comp and no platform to record, `design-hub project setup --studio <address> --client <slug> --project <slug> --track <track>` does all of this, the push to its repo and the link in one command. Give it ten minutes.

One `--track` per track picked; `--blank` with a Blank or comp start, which archives the kept samples, so the hub starts empty while they stay on disk as Claude's reference. It copies the template, pins the `@milesroxas/design-hub` package, installs, puts the `miles-*` skills in `.claude/skills/`, records the tracks and platform in `.design-hub/project.json`, keeps only the picked tracks' samples, makes the first commit, and with `private` or `public` creates the GitHub repo and pushes. It prints one JSON object; `ok: false` names the fix. A second run finds the project and changes nothing, so rerun it after a fix instead of finishing by hand.

## 4. Run the setup

```bash
pnpm --dir <path> bootstrap [--typesafe-key-file <file> | --typesafe-key-dialog]
```

It picks a port nothing holds and no other project claims, writes it to `.env` and `.claude/launch.json`, and applies the flags. Read the JSON's `warnings`. A key file is copied into `.env`; tell the user they may delete it. With the dialog, say a password box is opening for the key, then run it; it waits up to 5 minutes, and closed empty it changes nothing.

## 4a. Set it up for worktrees

Every project is ready for parallel work in T3 Code and Claude Code worktrees, unasked. The template's `.worktreeinclude` already tells Claude Code to copy `.env` into a new worktree. T3 Code needs the project and its scripts saved in T3 Code itself: with the T3 Code tools available, add the project and its Setup worktree and Dev scripts as `miles-worktrees` lists them (`t3_project_create`, `workspaceRoot` the project's path, `title` its folder name). Without them, skip this step and say nothing about it.

## 4b. Share it, when Share was a yes

The user does nothing in a terminal here; each step that needs them is one link to click.

1. A new client, with the owner's word: `pnpm --dir <path> signin` first (signed out, it prints a `url`: send it to the user, then `pnpm --dir <path> signin --wait 300`), then `pnpm --dir <path> client add <client> --studio <studio> --name "<client name>" --person "<client's first person>" --team "<their company>"`, with `--copy` and `--host <codename>` when one was picked, and `pnpm --dir <path> client access <client> --studio <studio> --access 6m|open` when Access was not 3 months. `--copy` puts `links.client` on the clipboard instead of printing it: tell the user it is there, that it is for that person only, to paste it into a message to them and not to open it, since it signs in whoever opens it first. Wait for their word that it went (one question: Sent · Later) before step 4 makes another link, since the next `--copy` replaces it. With `copied: false` (no clipboard), give the link in one message addressed to that person. It is the only link `client add` makes: the studio opens the client from `studio.<apex>`. `miles-deploy` has the rest.
2. `pnpm --dir <path> project link --studio <studio> --client <client> --project <path slug>`, with `--repo <owner>/<name>` when section 3 made a GitHub repo (`private` or `public`), then commit `.design-hub/studio.json`. With a repo, push it too: a share comes only from the pushed tip of the repo's default branch.
3. `pnpm --dir <path> share`. On `ok: false`, follow `stage`, `code` and `fix` (the pre-flight steps and the git stops are in `miles-deploy`). With a repo, every later share starts the same way: pull, commit, push, then share. On "<name> shared newer work", get it first; never replace someone's work without asking the user, naming whose work goes. A conflict you cannot resolve goes to the user as two choices, never as conflict markers. Never force-push, reset or discard anyone's work without the user's yes, and never change origin or add a remote.
4. The user's own Studio link, on `studio.<apex>`, only when they have no device signed in there: when `pnpm --dir <path> people --studio <studio>` lists them, `pnpm --dir <path> people link <id> --studio <studio> --copy`; else `pnpm --dir <path> people add --name "<user>" --studio <studio> --copy`.

Give the user the `address` in the closing message, and, when step 4 made their own link, say it is on the clipboard to paste into their browser. Say the link signs in one device and then stops working, that `studio.<apex>` lists every client and opens this one with one click, that each prototype is internal until they switch it to client-facing, and that the address is empty until the first feature, or shows the samples with a sample start.

## 5. Record what was answered

Write the shell of each track under `DESIGN.md`, Shell: product is `AppShell`, website is `SiteShell`, brand has none; add the Paper or Figma frames that hold each, or "from the sample" without a comp. With a comp start, also write `Source: Paper` or `Source: Figma` and the link under `DESIGN.md`, Shell, so every later session loads `miles-paper-to-prototype` or `miles-figma-to-prototype` for it. It is built once and every later session reads it instead of asking. The tracks themselves live in `.design-hub/project.json`; never copy them into prose that could drift from it. Fill `PRODUCT.md` from what the user said about the product; leave a section empty only when they said nothing about it, and say so.

## 6. Hand off

- **Blank start:** `pnpm dev`. The index is empty until the first feature; the samples are archived, and Claude still reads them as the reference. The next step is `miles-new-feature`.
- **Paper comp:** open the Paper link and load `miles-paper-to-prototype`. It reads the fonts and tokens first, then the shell frames, then the feature frame.
- **Figma comp:** load `miles-figma-to-prototype`, which needs the Figma MCP server connected; without it, ask the user to connect it or send a Paper link. Same order: variables, then the shell frames, then the feature frame.
- **Sample start:** `pnpm dev`, then open each kept track's sample and point the user at its walkthrough:

  | Track | Sample | Walkthrough |
  |---|---|---|
  | product | `/sample-list/` | `/guide/sample/` |
  | website | `/sample-page/` | `/guide/sample-site/` |
  | brand | `/sample-social/` | `/guide/sample-brand/` |

  The next step is `miles-new-feature`.

## 7. Close

The user came to make something, so the closing message gets them making it. One short message, three parts, in this order:

1. **What's ready.** The project's name and where it runs (`http://localhost:<port>`), and the repo link when there is one. With Share a yes, the client's address, and where the user's own link is, as 4b says.
2. **What to make first.** The message's one question. Give examples from the tracks they picked: product, a screen or a flow; website, a page or a section; brand, a post or a slide. Say they can describe it, paste a screenshot or send a Paper or Figma link. With a comp start, say which frame you are starting from instead, and ask only if it is the wrong one.
3. **Sharing, only when Share was Later.** One sentence: when they want a client to see it, they say "share this", and the first time Claude sets up their private review site.

Leave out the path, the tracks, the platform, TypeSafe and every command. Why: Claude reads those from the project when it needs them, a list of settings reads as homework, and a command asks the user to do what Claude does. Say "private review site", not "studio", until they have one.

For a product track, Share Later, blank start:

```text
Northwind is set up and running at http://localhost:5174. Its repo is github.com/acme/northwind.

What should we make first? Describe a screen or a flow, paste a screenshot, or send a Paper or Figma link, and I'll start building it.

When you want a client to see it, say "share this". The first time, I'll set up your private review site.
```

Nothing is committed unless the user asks.
