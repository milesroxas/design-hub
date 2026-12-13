---
name: miles-writing-check
description: "The writing check for every Markdown file in a Design Hub project: prototype READMEs, walkthroughs, design docs, DESIGN.md, PRODUCT.md, AGENTS.md, plans and research notes. Plain, scannable, standard technical writing a person reads once. Load after changing any .md file, and when the Markdown hook asks for it. Triggers on: README, guide, walkthrough, design doc, docs, Markdown, writing pass, rewrite, too long, hard to read."
---

# Writing check

Run this on every Markdown file you change, before you say the work is done. A reader should get the point from one quick read. Most readers skim: they read the headings, the first sentence under each, and the tables.

## Steps

1. **Find the kind.** Match the file to a row in [Kinds](#kinds). Its rules come first, because tools and other skills read some of these files.
2. **Name the reader.** Write down who opens this file and what they do next. A client reviewer, a teammate and an agent need different words.
3. **Run the checks** in [Every file](#every-file) on the parts you changed, and on any part they made wrong.
4. **Check the facts.** Every path, command, script, slug and state the file names must exist now. Look each one up: `package.json` for scripts, the disk for paths, the prototype for states.
5. **Fix, then say so.** Fix what fails. Say in one line of your reply that the check ran and what it changed.

## Kinds

| File | Reader | Rules for this kind |
| --- | --- | --- |
| `prototypes/<slug>/README.md` | Studio people and agents | Keep the frontmatter keys: the index reads them. Keep the headings `Problem`, `Question`, `Flows` or `Directions`, `States`, `Fixtures` and `Decision`, in that order: the guard, the index and `miles-port` parse them. Problem: two sentences. Question: one sentence that ends in a question mark. States: one row per state, and "How to reach it" is the exact click path (`Controls → Review → Fixtures → **empty**`). |
| `docs/sprints/<feature>/guide.md` | A client reviewer with a sign-in link, no repo, no code | Keep the order `miles-new-feature` sets: one section per workflow, every state and how to reach it, what the prototype does not do, what the review must settle. Numbered steps in the imperative: "Open", "Click", "Switch to". Bold the control's name exactly as it appears on screen. No file paths, commands, component names or internal terms. It goes to clients, so it never names internal work. |
| `docs/sprints/<feature>/design-doc.md` | The studio, deciding | Lead with the decision it needs. Then context, the proposal, and the open decisions, each open decision as a question. |
| `docs/sprints/<feature>/comments.md`, `port.md` | Written by tools | `pnpm comments pull` and `miles-port` write these. Never rewrite them by hand; fix the source instead. |
| `DESIGN.md`, `PRODUCT.md` | Agents and the studio | Keep the frontmatter tokens exact. Prose states facts about the design or the product, not plans. |
| `AGENTS.md`, `CLAUDE.md` | Agents | One rule per bullet, imperative, with its reason in the same bullet. A rule without a reason gets applied wrong at the edges. |
| `README.md` at the root, `docs/`, `plans/`, `sketches/` | Whoever opens the folder | The first sentence says what the folder or file is for. |

## Every file

**Structure**

- Start with the point. The first sentence says what this is and what the reader gets from it. No "This document describes".
- One H1. Headings in sentence case, no skipped levels, each one specific enough to scan ("Share a prototype", not "Sharing").
- Numbered lists for steps in order. Bullets for items in any order. A table when three or more items share the same two or more attributes.
- One level of nesting at most. A deeper list is a sign the section needs its own heading.
- Short sections. A paragraph is three sentences or fewer.

**Sentences**

- One idea per sentence, 25 words at most. A long sentence buries its verb.
- Active voice and present tense: "The index reads the frontmatter", not "The frontmatter is read".
- Second person and the imperative for instructions: "Run `pnpm share`", not "The user should run".
- Plain words: "use", not "utilize"; "start", not "initiate"; "about", not "with regard to".
- Spell out a term the first time it appears. After that, use the same word every time. Two names for one thing read as two things.

**Cut**

- Hedges: "basically", "simply", "just", "really", "it should be noted that".
- Filler openings and closings: "In this section", "As mentioned above", "In summary".
- A sentence that repeats its heading or the sentence before it.
- Anything no longer true. Stale text costs more than missing text, because the reader trusts it.

**Formatting**

- Code, commands, paths, flags and file names go in backticks, copied exactly.
- Standard Markdown links with relative paths: `[text](path.md)`, never wikilinks. Link text names the target, never "here".
- Emphasis only for the one thing a reader must not miss. Bold everywhere is bold nowhere.
- Callouts use the GitHub syntax (`> [!NOTE]`, `> [!WARNING]`). Keep them rare.
- Every image has alt text that says what it shows.

## Done when

- A reader who stops after the first sentence of each section still knows what to do.
- Every fact is checked against the project as it is now.
- The kind's rules hold, and nothing a tool parses was renamed or reordered.
