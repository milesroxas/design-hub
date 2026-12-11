---
name: miles-worktrees
description: "Run this project in more than one checkout at once: T3 Code and Claude Code worktrees, plain git worktrees, or any harness that gives each agent its own folder. The T3 Code project scripts, .worktreeinclude, a port per folder, the machine port registry, and what checkouts never share. Load when the user mentions worktrees, parallel agents, T3 Code, setting a project up for development, or a dev server that answers with the wrong project. Triggers on: worktree, worktrees, workspace, parallel agents, T3 Code, setup worktree, .worktreeinclude, DESIGN_HUB_PORT, port taken, port collision, wrong site, ports.json, port registry."
---

# Worktrees and parallel agents

Every checkout of this project is its own folder with its own dev server and its own port: the main clone, each `git worktree`, each harness workspace. Two folders on one port is the failure everything here prevents. The second server refuses to start, or the browser shows the other folder's prototypes with no error.

## Start a new checkout

```bash
pnpm install --frozen-lockfile && pnpm bootstrap --no-install
pnpm dev
```

In a linked worktree, `pnpm bootstrap` first copies what `.worktreeinclude` names from the main checkout: `.env` (the TypeSafe key, the CMS tokens) and a local Impeccable config. A file already in the worktree is kept. The copied `.env` loses its `PORT`, because that is the main checkout's claim; bootstrap then claims a free port for this folder and writes it to `.env` and `.claude/launch.json`. Both are gitignored because they belong to the folder, so worktrees never conflict on them. The JSON's `worktree` names the main checkout and the files copied.

`pnpm dev` alone also claims a port on its first start, but without bootstrap a worktree has no `.env` keys: TypeSafe stays off and `fixtures-pull` has no token.

A project made before `.worktreeinclude` shipped has none: bootstrap still copies `.env`. Add the file from the template (`.env` and `.impeccable/config.local.json`, one path a line) so Claude Code copies it too.

## Ports

```
Which port does the dev server use?
├── $DESIGN_HUB_PORT set → that port. Any harness or script that hands out ports sets this.
├── $CONDUCTOR_PORT set  → that port. Conductor sets it per workspace.
└── neither              → this folder's PORT in .env, claimed in the machine registry
                           (~/.config/design-hub/ports.json; $DESIGN_HUB_PORTS moves it).
                           A port another folder claims is skipped, running or not.
```

A harness port never enters `.env` or the registry: the harness owns that range. A bare `$PORT` is ignored on purpose. Why: shells and other tools export it for their own servers, and the hub would start on it.

A claim lasts as long as its folder. A deleted worktree's claim is dropped the next time any folder claims a port.

On a taken port, `pnpm dev` refuses to start (`strictPort`) and `pnpm bootstrap` names the process and its folder. Then:

1. Never pass another port. Why: the harness's Open button, `.env` and `.claude/launch.json` keep pointing at the configured one, so a second port is a server nobody opens.
2. Find the holder: `lsof -nP -iTCP:<port> -sTCP:LISTEN`, then `lsof -a -p <pid> -d cwd` for its folder.
3. An orphaned server of this folder: stop it. A server of another folder or project: ask the user before stopping it.

## Set up T3 Code and Claude Code

Set up once per project, when it is created (`miles-design-hub` does it) or the first time the user works on it in worktrees.

- **T3 Code.** T3 Code runs a project's saved scripts; they live in T3 Code, not in the repo. With the T3 Code tools available, add the project (`t3_project_create` with `workspaceRoot` and `title`; `t3_project_update` when `t3_project_list` already has it) with these scripts:

  | id | name | command | icon | Flags |
  | --- | --- | --- | --- | --- |
  | `setup-worktree` | Setup worktree | `pnpm install --frozen-lockfile && pnpm bootstrap --no-install` | `configure` | `runOnWorktreeCreate: true` |
  | `dev` | Dev | `pnpm dev` | `play` | `async: true` |

  `t3_project_update` replaces the whole script list: read the project first and keep any script the user added. Without the T3 Code tools, give the user the two commands to save under the project's settings in T3 Code.
- **Claude Code** (`claude --worktree`, the desktop app's worktrees). It copies what `.worktreeinclude` names on its own and runs no setup, so the first session in a new worktree runs the setup line above before `pnpm dev`. Its worktrees go in `.claude/worktrees/`, which is gitignored.
- **Plain `git worktree add`, Cursor, any other tool.** Run the setup line above in the new folder. A tool that starts the server itself and picks ports sets `DESIGN_HUB_PORT`.

## Nothing shared

Checkouts share no database and no container. The dev review store is a file in each checkout's `.design-hub/`, and a studio's store is remote, so two checkouts never see each other's local comments.

When the user keeps their own record of which project owns which port, add this folder's port to it too.
