# Design Hub

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.18-brightgreen.svg)](packages/design-hub/package.json)

Prototype every state of a product, website or brand piece in code, share it on a private link, and port it from the same list of states. A project is a thin folder of prototypes, materials and docs; everything else installs as `@milesroxas/design-hub`.

Not a developer? Start with the [guide](docs/guide/README.md).

## Start a project

**With Claude Code** (paste this, the same every time):

```text
Install or update the Design Hub skill globally:

npx skills add milesroxas/design-hub --skill miles-design-hub -g -y

Then use the miles-design-hub skill to start a new Design Hub project.
```

Nothing to fill in. The skill asks the project's name first, then every setup question as choices to click, before it creates anything. Pasting it again for the next project is safe: the install line updates the global skill to the latest, which it never does on its own.

Working on Design Hub itself? Run `pnpm skill:link` once in your clone instead. It replaces the global copy with a link to `packages/design-hub/skills/miles-design-hub`, so every edit and every `git pull` reaches Claude with no reinstall. Do not run `npx skills add` or `npx skills update` for this skill afterwards: either one replaces the link with a fixed copy. So paste only the prompt's last line.

**A new studio.** You set one up once, before your first client. Open Claude Code in any Design Hub project, since the skill that sets it up ships in every project. Claude makes the studio's own folder outside the project, since it holds the studio's secrets. Paste this, with your domain:

```text
Set up my Design Hub studio at studio.<apex>, on my Vercel account.

Use the miles-deploy skill.

Ask me every question with the question tool, with choices wherever there are any, before you create anything.
```

Claude asks for the studio's name, the Vercel team and who serves the domain's DNS, then makes the studio's site and gives you your own sign-in link for `studio.<apex>`. See [Share a link](docs/guide/sharing.md) for what it needs from you.

**A new client, with a studio you already have.** On `studio.<apex>`, press **New client** at the top of the Clients page. On a Mac the Design Hub app can do it all: name the client, their first person and the project, and it asks before it makes anything. Without the app it copies a prompt: start Claude Code anywhere, in no folder, and paste it. The prompt is this, with your studio's address:

```text
Set up a new client in my Design Hub studio at studio.<apex>: a new project for them, the client added to the studio, the project linked to the client and shared.

Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y

Ask me every question with the question tool, with choices wherever there are any, before you create anything.
```

Claude asks the names once in chat, and everything else as choices to click (tracks, folder, GitHub, the client's slug, access length). Then it adds the client's address, creates and links the project, and shares it. It prints one sign-in link, for the client's first person: send it to them and never open it yourself, since whoever opens it first is signed in as them. You open the client from `studio.<apex>`. A slug and a project slug are part of the address, so pick ones the client may read.

**In a terminal:**

```sh
npm create @milesroxas/design-hub@latest -- --path ~/Design/acme-site --track website --platform webflow
cd ~/Design/acme-site && pnpm dev    # the first start claims a free port for this folder
```

**Without a terminal:** download this repo as a ZIP and double-click `Design Hub.command`.

### Tracks

Pick one or more when the project is made; they decide each prototype's shell, the starting samples, and how work is handed off.

| Track | For | Draws in | Hand-off |
| --- | --- | --- | --- |
| `product` | App screens | `AppShell` | A spec for the client's engineers |
| `website` | Pages on Webflow, Payload, WordPress or EmDash (Astro or Next) | `SiteShell` | A build on the site's platform |
| `brand` | Social posts, slides, print | Artboards at real size | PNG and PDF from `design-hub export` |

They live in `.design-hub/project.json`; `design-hub tracks set` changes them.

### Worktrees and harnesses

Each worktree claims its own port. A new one runs `pnpm install --frozen-lockfile && pnpm bootstrap --no-install`, which copies what `.worktreeinclude` names (`.env`, without its port) from the main checkout. Claude Code copies those files itself. In T3 Code, save that line as the project's Setup worktree script, run on worktree create, and `pnpm dev` as its Dev script; the `miles-design-hub` skill saves both when it creates a project. A harness that assigns ports sets `DESIGN_HUB_PORT`.

## What a project holds

```
prototypes/<slug>/        README.md, index.tsx, styles.css, fixtures.json
kit/                      tokens.css, shell.ts, icons.ts, AppShell, SiteShell
docs/sprints/<feature>/   design-doc.md, guide.md, comments.md, port.md
plans/                    animation plans from improve-animations
sketches/paper/           Paper exports a prototype or design doc cites
DESIGN.md  PRODUCT.md  AGENTS.md
.design-hub/              project.json (tracks), checks.json (Jev thresholds), studio.json (where it is shared)
.claude/                  hooks and the miles-* skills, copied from the package
```

`AGENTS.md` is everything an agent reads. The package in `node_modules` is never edited or read for prototype work, so the agent's surface stays small.

## What the package does

- **Hub.** Lists prototypes by milestone, filtered by track and status; serves each at `/<slug>/` and its walkthrough at `/guide/<feature>/`.
- **States on dials.** DialKit through `@kit/dials`; `longest`, `empty`, `max` and `missing` fixture sets from `@kit/fixtures`.
- **Kit.** `@kit/ui`, `@kit/Space`, `@kit/Artboard`, `@kit/Deck` and more. A project's `kit/<name>` overrides the package's.
- **Real content.** `fixtures-pull` reads Webflow, Payload, WordPress, or a JSON file (EmDash, anything else).
- **Brand export.** `export` writes artboards to PNG and PDF through the installed Chrome.
- **Presentations.** `new --deck` makes a 16:9, US Paper or rich deck from `deck.json`: text, pictures, video, shapes, grids and live prototypes, speaker notes that never ship, a link anyone can open with or without a password, and one PDF from `export`. The Mac app edits and presents it.
- **Page composer.** `new --composer` opens a window that composes pages from a Payload website's own blocks, drawn by the website's dev server, and hands them off as a block map and as CMS data. The `miles-compose` skill adds the page it needs to the website.
- **Review.** Named people, each signed in by a one-time link or a code sent by email, comments pinned to the element, the dial state and the state a prototype keeps (`@kit/kept-state`).
- **Guardrails.** The fidelity guard on every write, axe in dev, `check` (TypeScript, Biome), `preflight` before sharing.
- **CLI and skills.** `design-hub <command>`: flags only, one JSON object out, `--help` for the schema. The `miles-*` skills ship with it.

Projects upgrade themselves. Each new Claude Code session in a project checks npm (cached for an hour) and, when a newer version is out, runs `pnpm add @milesroxas/design-hub@latest && pnpm skills` before the session loads, so the skills are current; Claude says so in one line and commits the change with the next commit. The upgrade touches only `package.json`, the lockfile, `.claude/skills/` and `.claude/settings.json` (where `skills` adds any script or hook a newer version needs). Offline or failed, the session starts as it was. `DESIGN_HUB_AUTO_UPDATE=0` in a project's `.env` turns it off; `design-hub upgrade` runs it by hand. A project made before 0.5.0 needs that command once to get the hook.

## Studios and review

A project has no deployment of its own. It is shared through a **studio**: one site, on its owner's hosting account, with one database and one file store, that serves every client of the studio. Each client has its own address (`<client>.<apex>`), and each of its projects sits at `/<project>/` below it. A person signs in once on their client's address and sees every project shared with that client, and nothing of any other.

- `design-hub studio create` makes the studio's folder and its site; `studio deploy` puts a newer package on it; `studio link` lists a studio folder on another machine; `studio email` turns on sign-in by a code sent by email, beside the links; `studio brand` sets the studio's name and logo, which every hub page and sign-in page shows (the owner also sets them on the studio hub's Settings).
- `design-hub client add` gives a client its address and first sign-in links; `client access` sets how long its people keep access; `client archive` removes it and everything of it.
- `design-hub join` connects a Mac to a studio once: it shows a code, and a Studio person signed in on `studio.<apex>` checks it and presses **Allow**. In a linked project, `project link`, `people` and `comments` then act as that person, never with the studio folder's keys, so every change carries their name.
- `pnpm project rename` changes a project's name in the studio and on its client's hub, and so does Rename on its row on the studio page; `pnpm rename <slug> --title` changes a prototype's title. Addresses never change.
- In a project, `pnpm project link` puts it under a client once, `pnpm share` runs the pre-flight, builds it for its path and uploads it into the studio, and `pnpm people add` gives each person a link that signs in one device, then stops working.

Nothing to type: `design-hub signin` turns the Vercel sign-in into a link to click, and the `miles-deploy` skill runs the rest, asking the studio's owner before anything that spends, creates or deletes on the account, or touches DNS. Opening a comment reopens the exact URL, dial values and kept state the reviewer saw. Details: [packages/design-hub/README.md](packages/design-hub/README.md).

## TypeSafe checks (optional)

With a key in the project's `.env` (`pnpm bootstrap --typesafe-key-file <file>`, a file holding the key), Jev answers the judgments that must come out the same every run: the fidelity guard, the pre-flight's state and contact checks, comment triage, the skill hint. Thresholds are in `.design-hub/checks.json`; `pnpm calibrate` tunes them. Without a key, those checks are skipped.

## This repo

| Path | What it is |
| --- | --- |
| `packages/design-hub/` | The npm package |
| `packages/create-design-hub/` | The scaffolder, the template (also this repo's sample project), the setup app |
| `Design Hub.command` | The setup app launcher |

```sh
pnpm install     # builds the package
pnpm dev         # the hub on the sample project
pnpm check && pnpm test && pnpm quality
```

Contributor rules: [AGENTS.md](AGENTS.md) and [packages/design-hub/AGENTS.md](packages/design-hub/AGENTS.md). Pull requests pass all three commands, `quality` with zero findings. Before publishing a copy, `pnpm release-check --term <client name>` must be clean.

## License

[MIT](LICENSE) © Miles Roxas
