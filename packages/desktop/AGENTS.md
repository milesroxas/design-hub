# Design Hub desktop: contributor guide

The Mac app: a project's hub and a chat with the person's own Claude Code in one window. It is not published to npm; it ships as a signed DMG that updates itself. The plan and its decisions (D1 to D14) are the board item `Desktop app plan`.

| Path                     | What it is                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`                   | The app's own window: React and plain CSS. `api.ts` names every command and event; `mock.ts` answers them in a browser, in dev only.                                                                                                                                                                                                                                                                                   |
| `src-tauri/src/`         | The window layer: Tauri commands, events, the open project. `frame.js` runs in the hub's frame. It decides nothing.                                                                                                                                                                                                                                                                                                    |
| `src-tauri/crates/core/` | Everything that decides something, with no Tauri in it: `agent/` (the Claude Code runner, copied from Surface's `crates/cli/src/connect/` and adapted; the two may drift), `chat.rs` (the room and its file), `checkpoint.rs` (git refs and revert), `mcp.rs` (the `design-hub` MCP server), `project.rs` (install, port, `design-hub dev`, the desktop API number), `keychain.rs`, `env.rs` (the login shell's PATH). |
| `scripts/release.sh`     | The release build: universal app, DMG, update archive, `latest.json`.                                                                                                                                                                                                                                                                                                                                                  |

## Commands

From `packages/desktop`:

```bash
pnpm app            # the app, on the window's dev server (port 3099)
pnpm app -- -- /abs/project   # the same, opening that project at once
pnpm dev            # the window alone in a browser, on mock.ts (?state=gate|missing|empty|old|fresh)
pnpm check          # tsc, Biome, cargo fmt, clippy
pnpm test           # node:test for src/, cargo test for the crates
scripts/release.sh  # the release build; it uploads nothing
```

`cargo test -- --ignored` in `src-tauri` runs the tests that start the real `claude`: they need Claude Code signed in, and they spend tokens.

## Rules

- The app never rebuilds the hub (D2). It runs the project's own `design-hub dev` and shows it in a frame. A hub feature that is missing in the app is a bug in how the frame is shown, never a reason to draw the feature again here.
- The hub's frame and the plain web windows get no commands: `capabilities/default.json` names the `main` window only. `frame.js` reads a frame's address, size and title, and nothing else of the page.
- The app holds no Claude sign-in (D4). The optional API key lives in the Keychain and goes only to `claude` as `ANTHROPIC_API_KEY`: no command returns it and no tool takes it.
- What a turn may do without asking is `agent/rules.rs` (`ALLOWED`, `ASKED`). A rule that is wrong either way is a line there, with a test.
- A project's Design Hub and the app meet at the desktop API number (D8): `DESKTOP_API` in `packages/design-hub/core/desktop.ts`, and the range the app takes, `DESKTOP_APIS` in `project.rs`. Change the number only when the bridge or an endpoint changes shape.
- Two opens never run at once (`Desk.opening`): each would start a dev server on the same port.
- The MCP server holds only what lives in the window (D5): `canvas` and `focus`. Anything the `design-hub` CLI can do stays in the CLI.
- The window's look is the hub's own unbranded system (`tokens.css`): neutrals, hue only for status. It must never read as the design under review.
- Nothing in the window is the system's default: no native scrollbar, select, tooltip (`title`), disclosure triangle, page menu or title bar. A choice is `Pick.tsx`, a tip is `data-tip`, and the window's buttons sit over the headers (`in-app`). The folder and file choosers are the Mac's own, as in any Mac app.
- The window never goes blank: `Broken.tsx` catches a part that fails to draw.
- WebKit, not Chrome: Tab skips buttons unless the person turned keyboard navigation on, so an action needs a key of its own when the keyboard must reach it (Esc stops a turn).
- Signing identities and the updater's private key are named by the environment (`scripts/release.sh`), never written in the repo.
