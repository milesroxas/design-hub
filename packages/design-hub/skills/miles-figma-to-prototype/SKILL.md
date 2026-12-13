---
name: miles-figma-to-prototype
description: "Turn a Figma comp into prototype conventions: variables into kit/tokens.css, the shell into kit/shell.ts, components onto @kit/ui, content into fixtures. Load on every Figma MCP read, not only the first. Triggers on: Figma, figma.com link, Figma file, Figma frame, Dev Mode, get_design_context, get_variable_defs, from the design, match the comp."
---

# Figma to prototype

Figma is the source of the design; the prototype is built from its values, never from its code. The hard rules and the token map are the ones in `miles-paper-to-prototype`: read its "Hard rules" and "Token map" once per session and apply them here. Only the tools differ.

## Tools

The Figma MCP server must be connected. Without it, say so and ask the user to connect it, or to send a Paper link instead. Follow the server's own instructions, such as opening a session for the file before the first read.

| Need | Figma MCP tool | Never |
| --- | --- | --- |
| File key and node id | From the link: `figma.com/design/<fileKey>/<name>?node-id=<a-b>` is node `a:b` | Guess a node |
| Structure | `get_metadata` for the frame's layers | Read structure off a screenshot |
| Values for a node | `get_design_context`: sizes, spacing, colours, type, as reference code | Paste its code into the prototype |
| Variables | `get_variable_defs` for colours, spacing, radii and type the file defines | Hard-code a value the file names |
| The whole, to compare | `get_screenshot` | Measure from it |

`get_design_context` answers in React and Tailwind by default. That is a reference, like Paper's JSX: the prototype is written in `@kit/ui` and the feature's CSS on `kit/tokens.css` variables. Why: pasted code carries raw values and utility classes, which is a second design system beside the kit's.

## Procedure

1. **Read the link.** Take the file key and node id from the Figma link. A link without `node-id` points at a page: ask which frame.
2. **Variables first.** `get_variable_defs` on the frame. Map each variable onto the kit's names (the token map in `miles-paper-to-prototype`). Write `tokens.css` light and dark, and `DESIGN.md` frontmatter, in one change. The font family goes to `--font`, once per project.
3. **The shell.** Read `DESIGN.md`, Shell. If it names Figma frames, `get_design_context` on each and fill `kit/shell.ts` and the shell CSS in `kit/`. If it is empty, prototypes stand in the Space.
4. **The feature frame.** `get_metadata` for the layers, `get_design_context` on each component node for its values. Build top down in `@kit/ui` and the feature's CSS. Content on the frame goes to `fixtures.json` `real`, word for word (`miles-get-hostile`).
5. **Compare.** `get_screenshot` of the frame beside the prototype at the same width. Fix what differs by reading the node again, never by eye.
6. **Visual match, only with TypeSafe on.** As in `miles-paper-to-prototype`, step 7, with the frame's screenshot as the comp.

## Done

The feature's values are in `tokens.css` and `DESIGN.md` and nowhere else; the shell, when there is one, is in `kit/shell.ts`; the prototype's CSS uses only `var(--…)` and the raw values its README names; `pnpm check` passes.
