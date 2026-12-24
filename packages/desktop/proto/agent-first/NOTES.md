# Agent-first directions for the desktop app

A throwaway prototype: four ways the window could work, behind one picker. Nothing in `src/` imports it, and it goes when a direction is picked.

Run three servers, then open `http://localhost:3099/proto/agent-first/index.html?v=2`:

1. The sample hub, in `packages/create-design-hub/template`: `DESIGN_HUB_PORT=3197 pnpm exec design-hub dev`
2. A second project's hub on port 3196, here a copy of the Surface design project
3. This package's window, in `packages/desktop`: `pnpm exec vite`. It must hold port 3099, the one address a hub's page answers.

Keys: 1 to 4 pick a direction, the arrows step through them, R starts over. `?hub=` and `?surface=` name other ports.

Claude is simulated: the chats, runs and approvals are made up. The pages, the canvas and the properties are real.

Pictures of the second project's pages are not in git, as this repo is public. Without them a card on the desk shows words. To make them again, save each page at 1280 by 800 as `faces/<slug>.jpg`.

## Where this stands

Waiting on a pick: Threads (chats lead), Command (the work has the window, one field does the rest), Desk (prototypes lead, found by picture), or a mix. The review's findings are fixed. All three need several chats per project, which the app does not have yet.

After the pick: write down the decision and what was rejected, build it in `src/`, and delete `proto/`.
