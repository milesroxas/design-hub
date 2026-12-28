# Agent-first directions for the desktop app

A throwaway prototype: today's window and four ways it could work, behind one picker. Nothing in `src/` imports it, and it goes when a direction is picked.

The example is four invented clients with ten projects between them, in `../example`: Ottersea Lido (a swimming pool), Halden Freight, Fig & Fen (vegetable boxes and suppers) and Long Wave (a radio museum). Each looks different from the others and from Design Hub on purpose, so the app's own window and the work inside it are never confused.

Run two servers, then open `http://localhost:3099/proto/agent-first/index.html?v=5`:

1. The example's hub, from `packages/create-design-hub/template`, which has the command: `DESIGN_HUB_ROOT="$PWD/../../desktop/proto/example" DESIGN_HUB_PORT=3196 pnpm exec design-hub dev`
2. This package's window, in `packages/desktop`: `pnpm exec vite`. It must hold port 3099, the one address a hub's page answers.

Keys: 1 to 5 pick a direction, the arrows step through them, R starts over. `?hub=` names another port for the example.

Claude is simulated: the chats, runs and approvals are made up. One hub serves all ten projects, so the wait while a project starts in Combined is made up too. The pages, the canvas and the properties are real.

The desk's cards are `faces/<slug>.jpg`, each page at 1280 by 800. After a change to a page, take its picture again with `design-hub screenshot <slug>`, under the same two variables.

## Where this stands

Waiting on a yes or no to Combined. Threads (chats lead), Command (the work has the window, one field does the rest) and Desk (prototypes lead, found by picture) stay in the picker for comparison. They were drawn for one client, and a real list holds many clients with several projects each.

Combined takes the list from Threads, the field from Command and the pictures from Desk:

- It opens on the last chat, with its prototype beside it and the cursor in the message box.
- The list holds the recent chats of every client, "Needs you" first. Each row names its client and project.
- The client is a select menu at the top of the list, never a step. Its picture is the client's latest work. Picking one goes to its last chat. Opening a chat of another client, or moving a new chat to one, sets the filter back to all clients.
- With a client picked, its projects stand above the chats. More than two can be folded away, and stay folded from client to client.
- A client or a project opens as pictures of its prototypes.
- A new chat starts in the current project. The message box changes it, with projects grouped by client.
- ⌘K finds clients, projects, prototypes and chats.
- A project that is not running yet shows the prototype's last picture, and its chat takes a message at once.

All four need several chats per project, which the app does not have yet.

After the pick: write down the decision and what was rejected, build it in `src/`, and delete `proto/` and the `?prototypes=` line in `src/mock.ts`.
