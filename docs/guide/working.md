# Work with Claude

Open Claude Code in your project folder. Everything below is something you say to Claude.

## Ask for a prototype

Name the feature and the question it should answer.

> Make a prototype of the checkout. The question is whether one page or three steps feels faster.

Claude creates the prototype, writes a short description of its states, builds it, and tells you where to open it.

Prototypes are deliberately plain: real structure and real behaviour, placeholder polish. That keeps them quick to make and keeps reviewers talking about the flow, not the colours. Ask for polish only when the flow is settled.

## Open it

Click **Open Design Hub** on the Design Hub page, or open the address Claude gives you. The **Milestones** page lists each piece of work, a milestone, with quick links under it: its **Main** prototype, its **Guide** and the explorations still in progress. Click a link to open it, or click the milestone to see all of its prototypes. A new prototype appears there on its own; no restart needed.

In a new project with no milestones yet, the page has **Copy a prompt for Claude**: press it and paste the prompt to Claude to start the first one.

On your own computer the sidebar also has **Clients**, with a back arrow. It opens a practice copy of the studio page, filled with made-up clients and people, so you can see how it works. Nothing there is real or shared.

## Controls

At the top of every prototype is a round button, **Controls**. It opens the dials: every state Claude built, such as empty, loading, the longest names, dark mode and slow motion. A reviewer who never opens Controls sees one state. Say so when you share. A client has only the dials you share with them (see [Share a link](sharing.md)).

The **View** group in Controls holds only what applies to the prototype: theme, reduce motion and speed on a product or a website; none on brand collateral, which is a still file with one look. There, **Board** has **Zoom** and **Guides** instead, and the board always shows the light version it exports, whatever theme you use.

## Walkthroughs

A milestone can have a walkthrough: a page that explains the prototype and links straight into its states. It is the milestone's **Guide** link on the Milestones page, and **Open the walkthrough** at the bottom of **Controls**.

> Write the walkthrough for checkout.

## Change things

Say what you want, in plain words.

> Make the empty state friendlier.
> Try a version with the summary on the left.

Claude changes the prototype, adds a state, or makes a second prototype, and tells you which.

## Brand collateral

With the brand track, ask for collateral the same way:

> Make a launch post template for Instagram and LinkedIn: square, portrait and story.

Each piece sits on a board at its real size, with the copy, layout and tone on Controls. When it is right:

> Export the posts.

Claude writes the files into the project's `exports/` folder: PNGs for posts, a PDF for slides and print. Chrome has to be installed on the computer.

## Presentations

Ask for a deck in any project, and paste the outline or document it should come from:

> Make a presentation for the kickoff from this outline.
> Put the walkthrough video on slide six.
> Export the deck as a PDF.

Claude asks who it is for, where to start and what goes in it, then writes the slides. Move through them with the arrow keys. A reviewer can comment on anything on a slide, and videos play in place or open large. A video starts by itself with the sound off and repeats, unless you turn either off. In the PDF each video is a still. Speaker notes stay in the project folder: nobody you share the deck with gets them.

In the Design Hub app for Mac, a presentation opens in an editor. Move and resize things, type over words, drag slides into order, drop in pictures and videos, or keep asking Claude in the chat beside it. Every change saves by itself.

- **Versions** goes back to how the presentation was earlier. Undo returns to now.
- **Present** fills the screen with the slides and keeps your notes in a window only you see. With a second screen, the slides go there. Esc ends it.
- **Share** says who can see it, publishes it and gives you the link, or exports the PDF. [Share a link](sharing.md) says what each choice means.

## Where things live

Everything is in your project folder. Claude keeps it in order; you never need to open these.

| Folder | What is in it |
| --- | --- |
| `prototypes` | One folder per prototype. |
| `docs` | Design notes, walkthroughs and pulled comments, per feature. |
| `DESIGN.md`, `PRODUCT.md` | The recorded design rules, and who the product is for. |
