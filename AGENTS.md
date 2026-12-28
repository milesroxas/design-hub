# Design Hub: contributor guide

This repo is the product. A project that uses it is a different thing: the thin folder `packages/create-design-hub/template/` scaffolds, which installs `@milesroxas/design-hub` and keeps only prototypes, kit materials and docs. Work here changes what every project gets on its next version bump.

| Path | What it is |
| --- | --- |
| `packages/design-hub/` | The npm package: the hub (`shell/`), the kit (`kit/`), the pure kernel (`core/`), the Node side (`server/`), the Vite plugin (`vite/`), the Vercel entries (`vercel/`), the `design-hub` CLI (`scripts/`), the `miles-*` skills (`skills/`), the scaffolds `design-hub new` copies (`templates/`). `AGENTS.md` there holds its layers and rules. |
| `packages/create-design-hub/` | `npm create @milesroxas/design-hub`: the scaffolder (`index.mjs`), the thin project it copies (`template/`), and the setup app for people without a terminal (`setup/`). |
| `packages/create-design-hub/template/` | Also the sample project: a workspace member on `@milesroxas/design-hub: workspace:*`, so `pnpm dev` at the root runs the hub on it. |
| `packages/desktop/` | The Mac app (Tauri): a project's hub and a chat with the person's own Claude Code in one window. Not on npm; it ships as a DMG. `AGENTS.md` there holds its layers and rules. |
| `Design Hub.command` | Double-click: the setup app, linking this checkout's package into the project it makes. |

## Commands

From the root:

```bash
pnpm install        # builds packages/design-hub/dist on the way (prepare)
pnpm dev            # the hub on the sample project
pnpm check          # tsc and Biome over every package, and cargo fmt and clippy over the app
pnpm test           # node:test suites of the packages, and cargo test for the app
pnpm desktop        # the Mac app, in dev
pnpm quality        # fallow over real test coverage, zero findings
pnpm build          # packages/design-hub/dist from the TypeScript sources
pnpm template --path /abs/new-project --visibility none --link "$PWD/packages/design-hub"   # a project on this checkout
pnpm skill:link     # the global miles-design-hub skill becomes a link to this checkout's copy
```

`pnpm check`, `pnpm test` and `pnpm quality` pass before a change is done. Scope each commit to one package.

## Rules that cross the packages

- A project never edits the package and never reads it to do prototype work. Anything an agent in a project needs is in the project's `AGENTS.md` and skills; if a rule is missing there, add it there, not in prose a project cannot see.
- `@kit/<name>` resolves to the project's `kit/<name>` first and the package's `kit/<name>` second (`vite/kit.ts`). A file added to the package's kit is public API: a project may shadow it. Never rename one without a version note.
- Commands keep the contract in `scripts/lib/cli.ts`: flags only, no prompts, one JSON object on stdout, `--help` for the schema.
- The skills ship in the package and are copied into projects by `design-hub skills`. Edit them here only. A script a skill calls (`pnpm share`) goes in both the template's `package.json` and `SCRIPTS` in `scripts/skills.ts`, which adds it to older projects on upgrade; a test holds the two equal. Never name a script after a pnpm built-in (`deploy`, `login`, `publish`): pnpm runs its own command instead.
- Every release reaches every npm-installed project on its next Claude session (`design-hub hook update`, `scripts/upgrade.ts`). A broken release spreads the same way, so `pnpm check`, `pnpm test`, `pnpm quality` and `release-check` are not optional, and the fix for a bad release is a newer one. A hook a project needs goes in the template's `.claude/settings.json` and in `scripts/lib/update.ts` (`SESSION_HOOK`), which `skills` adds to older projects; a test holds the two equal.
- `@milesroxas/design-hub` and `@milesroxas/create-design-hub` publish in lockstep at the same version: the scaffolder pins the hub to its own version.
- Before publishing a copy of this repo, `pnpm release-check --term <client name>` must be clean.

## Releasing to npm

A release is a `v<version>` tag. `.github/workflows/publish.yml` checks, tests and packs both packages, then publishes them at that version. There is no npm token: each package names that file as its trusted publisher on npmjs.com. The Mac app has its own tag, in `packages/desktop/AGENTS.md`.

1. Set the version in both `package.json` files, on a release branch that has everything on main. Run `pnpm release-check --term <client name>`: the workflow cannot, because the names stay out of this public repo. Run `pnpm surface-check --surface <folder>` too, on an up-to-date checkout of `milesroxas/surface`: it lists every colour, size, corner and motion value the hub's copy no longer shares with Surface. The workflow cannot, because that repo is private.
2. With Miles's yes, tag the branch's last commit: `git tag v<version> && git push origin v<version>`.
3. When both versions install from npm, merge the branch with a merge commit. Merging first would point the public template at a version npm does not have yet.

If a run fails between the two packages, run its failed jobs again: a version npm already has is skipped. A manual run of the workflow is a rehearsal and publishes nothing.

## Board

Work on this repo is tracked in Surface, on the board `Roxas/Products/Design Hub/Toolkit` (since 2026-12-14; the Obsidian vault board is read-only history). The session hook names it; `surface where` gives it too. Before moving an item, read the board's rules, the `Toolkit board rules` item: `surface show "Design Hub/Toolkit" "Toolkit board rules"`. It says what each status means here, when a change reaches `in-qa` or `released`, the priorities and the areas.
