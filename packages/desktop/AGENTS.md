# Design Hub desktop: contributor guide

The Mac app: a project's hub and a chat with the person's own Claude Code in one window. It is not published to npm; it ships as a signed DMG that updates itself. The plan and its decisions (D1 to D14) are the board item `Desktop app plan`.

| Path                     | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/`                   | The app's own window: React and plain CSS. `api.ts` names every command and event; `mock.ts` answers them in a browser, in dev only.                                                                                                                                                                                                                                                                                                                                           |
| `src-tauri/src/`         | The window layer: Tauri commands, events, the open projects. `frame.js` runs in the hub's frame. It decides nothing.                                                                                                                                                                                                                                                                                                                                                           |
| `src-tauri/crates/core/` | Everything that decides something, with no Tauri in it: `agent/` (the Claude Code runner, copied from Surface's `crates/cli/src/connect/` and adapted; the two may drift), `chat.rs` (a room and its file), `chats.rs` (a project's chats: its tabs and its history), `checkpoint.rs` (git refs and revert), `mcp.rs` (the `design-hub` MCP server), `project.rs` (install, port, `design-hub dev`, the desktop API number), `keychain.rs`, `env.rs` (the login shell's PATH). |
| `scripts/release.sh`     | The release build: universal app, DMG, update archive, `latest.json`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scripts/version.mjs`    | The version, which four files carry: prints it, sets it, or prints its `CHANGELOG.md` entry.                                                                                                                                                                                                                                                                                                                                                                                   |
| `CHANGELOG.md`           | One entry per version, in plain words for the people who use the app: the app shows it under "What's new", and the GitHub release says it.                                                                                                                                                                                                                                                                                                                                     |

## Commands

From `packages/desktop`:

```bash
pnpm app            # the app, on the window's dev server (port 3099)
pnpm app -- -- /abs/project   # the same, opening that project at once
pnpm dev            # the window alone in a browser, on mock.ts (?state=gate|missing|empty|old|fresh|stopped, ?hub=<port>)
pnpm check          # tsc, Biome, cargo fmt, clippy
pnpm test           # node:test for src/, cargo test for the crates
scripts/release.sh  # the release build; it uploads nothing
node scripts/version.mjs 0.2.0   # set the version in every file that carries it
```

`cargo test -- --ignored` in `src-tauri` runs the tests that start the real `claude`: they need Claude Code signed in, and they spend tokens. One starts a real project's dev server instead: name a throwaway project in `DESIGN_HUB_PROJECT`.

## Releasing

A release is a `desktop-v<version>` tag on main. `.github/workflows/desktop.yml` checks and tests the app on a Mac runner, runs `scripts/release.sh` there (signed, notarized), and publishes one GitHub release: the DMG, the update archive and `latest.json`. Installed apps read `latest.json` when they start, every four hours after, and when their window comes back to the front; they install the update and show a notice with the changelog entry.

1. `node scripts/version.mjs <version>`, and write the version's entry in `CHANGELOG.md`. The build refuses a version without one.
2. Commit, push to main, then `git tag desktop-v<version> && git push origin desktop-v<version>`.
3. Watch the `desktop` run. A manual run of the workflow on main is a rehearsal: same build, files kept as artifacts, nothing published.

The signing secrets live in the repo's `release` environment, limited to `main` and `desktop-v*` tags; the workflow's header names each. The updater's private key is also at `~/.tauri/design-hub-desktop.key` on Miles's Mac: an app installs only updates that key signed, so losing both copies ends updates for every installed app. Desktop releases are the only GitHub releases this repo makes, because the app reads `releases/latest`.

## Rules

- The app never rebuilds the hub (D2). It runs the project's own `design-hub dev` and shows it in a frame. A hub feature that is missing in the app is a bug in how the frame is shown, never a reason to draw the feature again here.
- The hub's frame and the plain web windows get no commands: `capabilities/default.json` names the `main` window only. `frame.js` reads a frame's address, size and title, and nothing else of the page.
- The app holds no Claude sign-in (D4). The optional API key lives in the Keychain and goes only to `claude` as `ANTHROPIC_API_KEY`: no command returns it and no tool takes it.
- What a turn may do without asking is `agent/rules.rs` (`ALLOWED`, `ASKED`). A rule that is wrong either way is a line there, with a test.
- A project's Design Hub and the app meet at the desktop API number (D8): `DESKTOP_API` in `packages/design-hub/core/desktop.ts`, and the range the app takes, `DESKTOP_APIS` in `project.rs`. Change the number only when the bridge or an endpoint changes shape.
- Two opens never run at once (`Desk.opening`): each would start a dev server on the same port.
- The window shows one project (`Desk.front`), and more can be open. One the person leaves while Claude works in it stays open behind the window, with its dev server, until the turn is over; the next open or close ends it. Claude there cannot move the window (`Window::show`). `chats_everywhere` lists the chats of every project, and where each stands.
- The MCP server holds only what lives in the window (D5): `canvas`, `selection`, `screenshot` and `focus`. Anything the `design-hub` CLI can do stays in the CLI.
- The canvas is `src/canvas/` (artboards, never within 80px of each other), the properties are `src/inspect/` (Styles, and Controls: a prototype's own dials, drawn by the app and never shown over the artboard), and `useStage.ts` holds what both and the composer share. The page's side of the bridge is the package's (`packages/design-hub/shell/desktop/`); the messages are `core/desktop.ts`, which the app reads by source (`src/contract.ts`).
- A presentation (`context: deck`) opens in its editor where another prototype opens on its canvas. The editor is the package's own page (`packages/design-hub/shell/desktop/deck/`, at `/<slug>/?edit`), so a change to how a deck is edited is made there. The app does for it what a page cannot (`useDeck.ts`): it passes each ask to the project's dev server with the app's token (`deck_do`), and it alone names files of this Mac, from its own chooser or a drop.
- A project has several chats and one turn at a time over all of them (`Place.busy`), because they change the same files. For the same reason a turn or a kept hand edit in one chat ends the others' checkpoints: a revert there would take this one's work with it. A command that acts on a chat names it.
- A presentation is given in two windows (`present` in `src/lib.rs`): the deck's own page with `?present`, and its notes with `?presenter`. No capability names them, so they get no commands. They follow each other through the project's dev server, and the editor closes them when one says it ended.
- An artboard is its page's window: nothing makes one as tall as its page by itself, because a part sized in `vh` would grow with it. The whole page is a picture (`usePicture.ts`), which the project's `design-hub screenshot --full` takes, at `--scale=2` on a Retina screen (`scale_for`).
- Claude is never given a path to a picture it takes, and the person never needs one: the app keeps the PNG beside the chat (`keep_picture`), the step's row is the card (`Cards.tsx`), and a click opens it by the row's id. The window never names a file for the app to open, except one in the project's `exports/` that the presentation editor just made (`open_export`). A picture the chat no longer shows, after a revert or a new chat, is deleted 30 days after it was made (`sweep`).
- A file a CLI command writes for the person reaches the chat as a card the same way: the command adds a line to the list `DESIGN_HUB_MADE` names (`scripts/lib/made.ts` in the package, `made.rs` here), and the turn's files show together under its last words. The chat never reads a command's output for paths.
- A hand edit shows as a preview and writes only on Keep, through the project's dev server. The app writes it when one exact place holds it (`inspect/drafts.ts`); Claude gets every other as an instruction.
- Properties and canvas tools are at a design app's density: a 240px rail, 24px controls, 11px text (`--control`, `--text-2xs`), two fields to a row. The chat keeps the window's own scale.
- The window wears Surface's design system, as the hub's pages do. `surface.css` holds its values, a copy of `packages/design-hub/shell/surface.css` that a test holds equal; `tokens.css` points the app's own names at them. Yellow is the one next step on screen, or work that runs. A raised panel is Claude waiting on the person. Nothing inverts and nothing has a shadow. The canvas's marks stay blue, so they never read as the design under review.
- Nothing in the window is the system's default: no native scrollbar, select, tooltip (`title`), disclosure triangle, page menu or title bar. A choice is `Pick.tsx`, a tip is `data-tip`, and the window's buttons sit over the headers (`in-app`). The folder and file choosers are the Mac's own, as in any Mac app.
- The window never goes blank: `Broken.tsx` catches a part that fails to draw.
- WebKit, not Chrome: Tab skips buttons unless the person turned keyboard navigation on, so an action needs a key of its own when the keyboard must reach it (Esc stops a turn).
- Signing identities and the updater's private key are named by the environment (`scripts/release.sh`), never written in the repo.
