# The redesigned window of the desktop app

A clickable prototype of the direction that was picked, called Combined. Nothing in `src/` imports it, and it goes when the window is built in `src/`.

## Run it

Build the toolkit once with `pnpm build` at the root of the repo. Then, in `packages/desktop`:

    node proto/dev.mjs

Open `http://localhost:3197/proto/agent-first/`. The window is on port 3197 and the example's hub on 3198. Two other ports can follow the command, and it prints the address to open.

The example is four invented clients with ten projects between them, in `../example`: Ottersea Lido (a swimming pool), Halden Freight, Fig & Fen (vegetable boxes and suppers) and Long Wave (a radio museum). Each looks different from the others and from Design Hub on purpose, so the app's own window and the work inside it are never confused.

Claude is simulated: the chats, runs and approvals are made up. One hub serves all ten projects, so the wait while a project starts is made up too. The pages, the canvas and the properties are real.

The pictures of prototypes are `faces/<slug>.jpg`, each page at 1280 by 800. After a change to a page, take its picture again with `design-hub screenshot <slug>`, with `DESIGN_HUB_ROOT` set to `../example` and `DESIGN_HUB_PORT` to the hub's port.

## The decision

Combined takes the list from Threads (chats lead), the field from Command (the work has the window, one field does the rest) and the pictures from Desk (prototypes lead, found by picture). Those three are dropped: they were drawn for one client, and a real list holds many clients with several projects each. They are in git history, in the commit that first added Combined.

- It opens on the last chat, with its prototype beside it and the cursor in the message box.
- The list holds the recent chats of every client, "Needs you" first. Each row names its client and project.
- New chat and Search are Surface's own icons, in Surface's order, on the line of the Mac's window buttons, which sits level with the page's bar. The app sets the place of those buttons with `traffic_light_position(16, 37)`, which puts their middle at 35px, the middle of the bar.
- The client is a select menu at the top of the list, never a step. Each client in the menu shows a picture of its latest work. Picking one goes to its last chat. Opening a chat of another client, or moving a new chat to one, sets the filter back to all clients.
- With a client picked, its projects stand above the chats. More than two can be folded away, and stay folded from client to client.
- A client or a project opens as pictures of its prototypes.
- A new chat starts in the current project. The message box changes it, with projects grouped by client.
- The list and the chat are dragged by their edge and fold to a strip, as Surface's panels do: the same limits, throw, double-click, keys and remembered widths. The part is the app's own (`src/panels.tsx`, `src/fold.ts`), because Surface's package is private and cannot be installed here.
- ⌘K finds clients, projects, prototypes and chats.
- A project that is not running yet shows the prototype's last picture, and its chat takes a message at once.

## Surface

`window.css` is the only stylesheet of its own. It takes every color, size, corner and type style from `src/tokens.css`, which points at Design Hub's copy of Surface in `src/surface.css`.

Surface has no part for these, so the prototype draws them from Surface's values:

- A picture at the start of a row in the list.
- A card with a picture of a prototype.
- A bar title with a second line, for the client and project under the chat's name.
- A chat that finished and was not read yet. It uses Surface's green "Done" status.

## Next

The app's core keeps several projects open and lists every project's chats (`chats_everywhere`). What is left is to build the window in `src/` and delete `proto/`.
