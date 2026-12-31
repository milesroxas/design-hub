---
name: miles-deck
description: "Presentations: a 16:9, US Paper or rich deck as slides of data in deck.json, with text, pictures, video, shapes, grids and live prototypes, speaker notes that never ship, comments on every element, a link anyone can open, with or without a password, and a PDF from pnpm export. Load when the user wants to make, change, outline, present or export a presentation, or turn a document into slides. Triggers on: presentation, deck, slide deck, slides, pitch, keynote, speaker notes, talk, client presentation, outline to slides, document to deck, video on a slide, prototype in a presentation, public link, link with a password."
---

# Presentations

A deck is one prototype: `deck.json` holds the slides, `@kit/Deck` draws them. You write the data and never a component per slide. Every slide and element has an id of its own, which a comment stays pinned to after slides move.

One still slide beside social posts, from one template, is collateral instead: `miles-brand`.

## Set it up with the user

Ask in this order, one short question at a time, and skip any the user has already answered. Only the first must be settled before slides exist.

1. **Whose it is, and the format.** This project's client, or internal. The format is hard to change once slides exist: 16:9 slides, US Paper pages, or rich, one page of sections that scrolls and stacks on a phone.
2. **Starting point.** The client presentation template (cover, agenda, context, key number, three points, video, video grid, quote, next steps, close), or blank.
3. **Design system.** The project's own: `kit/tokens.css` and `DESIGN.md`. If they want another, its tokens go into `kit/tokens.css` first, which changes every prototype in the project: say that before doing it.
4. **Rules, or skip.** Tone, words to avoid, how a section opens. If they skip, decide as you go and write each rule under Rules in the deck's README.
5. **Content.** An outline they write, a document they paste for you to turn into a first draft, or a blank deck.

Then scaffold, from the project root:

```bash
pnpm new <slug> --deck client --title "Title"   # or --deck blank; --format letter (blank only) or rich; add --track when the project has several, --feature <feature> when it belongs to one
```

## From words to slides

1. Fill the README's Problem, Question and Outline first: one row per slide, one idea each. For a pasted document, show the user the outline before you write the slides.
2. Write each slide so its heading says the point in one sentence. Two or three short lines back it up; the rest is for the speaker and goes in the notes.
3. Use only facts the user gave you. A number, quote or name you do not have stays a visible gap to fill ("00%"), listed for the user, never an invented one.
4. Delete the template's slides the story does not need, and their keys in `notes.json`.

## deck.json

```json
{
  "format": "slide",
  "slides": [
    {
      "id": "cover",
      "name": "Cover",
      "background": "--bg-secondary",
      "elements": [
        { "id": "cover-title", "type": "text", "style": "title", "text": "Line one\nLine two", "x": 128, "y": 560, "width": 1408, "height": 264 }
      ]
    }
  ]
}
```

`format` is `slide` (1920 × 1080), `letter` (US Paper, 816 × 1056) or `rich` (sections 1920 wide, each as tall as its own `height`, 1080 when left out). `x`, `y`, `width` and `height` are a slide's own pixels. Line elements up with the margins and grid. Later elements draw over earlier ones. A field not listed here is refused, and the page lists every problem in the file.

| `type` | Fields |
| --- | --- |
| `text` | `style`, `text` (a new line starts a line, or an item with `list`); optional `list` (`bullet`, `number`), `align` (`left`, `center`, `right`), `color`, `fixed` (the editor sets it when the person drags the text's width: keep it, never add it) |
| `image` | `src`, `alt`; optional `fit` (`cover`, `contain`) |
| `video` | `src`, `title`; optional `poster`, `play` (`inline` in its place, `modal` large over the slide), `autoplay` and `loop` (both on when left out; `false` turns one off) |
| `prototype` | `prototype` (its folder in this project), `title`; optional `path`, what it opens at: `?v=2`, `#/items/42` |
| `shape` | `shape` (`rectangle`, `ellipse`), `fill`; optional `radius` |
| `grid` | `columns`, `gap`, `items` (row by row, any type but `grid`, without a place of their own); optional `ratio` for its pictures and videos, 16:9 when left out (`1.7778`) |

- **Ids** are kebab-case, start with a letter and are used once in the deck. Never change one that exists: comments and links hold it.
- **Text styles:** `title` 128px, `heading` 72, `subheading` 44, `body` 32, `label` 24, `caption` 24, `quote` 64, `number` 160. On paper each is half that. To change one for the whole deck, or add one, put it in a top-level `styles`: `{ "body": { "size": 36, "line": 52, "weight": 400, "color": "--text-secondary" } }`. Never restyle one element.
- **Margins and grid:** a margin of 128 on every side, then 12 columns and 6 rows with a gutter of 32 between them; on paper 72, 6, 6 and 16. To change one for the whole deck, put it in a top-level `layout`: `{ "margin": 96, "columns": 12, "rows": 6, "gutter": 24 }`. The editor snaps what the person moves or sizes to them, and they set them under **File**, **Presentation settings**.
- **Colors and fonts** are token names from `kit/tokens.css`, never raw values.
- **Text does not shrink to fit.** Give it the height its lines need; when it runs over, cut words or split the slide.

## Rich decks

A section is laid out like a slide and scales with the window. Under 900px wide its elements stack in reading order, side by side columns one after the other, text gets smaller and shapes drop out, so never let a shape carry meaning. Give each section only the height it needs. A rich deck has no PDF: share it.

A `prototype` element is live and people can use it. A client can open only what is client-facing, so mark a prototype the deck shows client-facing too.

## Pictures and video

Files go in the deck's `media/` folder, and `src` and `poster` name the file alone (`tour.mp4`). `""` leaves a labelled space to fill. A file is up to 100 MB. Use MP4 with H.264, which every browser plays. Give every video a `poster`: it is what the slide shows before it plays, and what the PDF shows in its place.

A video starts by itself when its slide is on screen and plays again at its end. It starts with the sound off, because browsers refuse anything else, and its controls turn the sound on. A `modal` one plays silently on the slide and opens large with its sound. Someone who asks their device for less motion presses play instead. For a video that is there to be heard, set `"autoplay": false`, and usually `"loop": false`.

## Speaker notes

`notes.json` holds the notes, by slide id. They are for the studio: never import the file and never put its words in `deck.json`, the README or the code. The build refuses the import, because anything a deck imports reaches everyone who opens it.

## Check every slide

```bash
pnpm export <slug> --as png   # exports/<slug>/, one picture per slide
pnpm export <slug>            # exports/<slug>/<slug>.pdf, one page per slide
```

Open every picture and look: text inside its box and clear of its neighbours, nothing past the edge, no empty space left by mistake. For a rich deck, `pnpm screenshot <slug> --full` at `--width=1440` and `--width=390` instead. Then in the browser: arrow keys, Home and End move through the slides, each video plays, and the console is clean. A slide's address is `/<slug>/#/<slide id>`.

## The person edits it too

In the Design Hub app a presentation opens in its editor, which writes the same `deck.json` and `notes.json`. Read both again before every change, change only what was asked, and keep every id: the person may have moved things since you last looked. The app keeps earlier versions, under **File**, **Versions**, and gives the presentation with **Present**, the play button: full screen, with the notes in a window only the presenter sees.

## Who can see it

```bash
pnpm audience <slug>                  # who sees it now, and its link
pnpm audience <slug> --for client     # internal, client, public or password
pnpm share                            # puts it on the studio's site (miles-deploy)
```

- **Internal** and **client** are the switch in the hub: people signed in to the studio, or to the client's address too.
- **Public** is a link of its own that anyone can open, with no sign-in. It holds this presentation and the prototypes on its slides, and nothing else of the project. **Password** is the same link behind a password, which the command reads from `DESIGN_HUB_PASSWORD`, never from a flag. Better still, have the user set it under **Share** in the app, so it never passes through the chat.
- A new link opens nothing until the next `pnpm share`.
- Going back to internal or client ends the link for good. A later one has a new address.
- Set public or password only when the user asked for exactly that: name what the link shows, the prototypes in `shows` included, and wait for their yes.
- `studio_outdated` means the studio's site is older than presentation links. Its owner updates it (`miles-deploy`).

## What to tell the user

- A new deck is Internal until someone in the studio changes who sees it: **Share** in the app, `pnpm audience`, or the switch in the hub. Sharing it (`miles-deploy`) also publishes the rest of the project.
- A video is a still in the PDF.
- Which gaps are still to fill: numbers, names, pictures, videos.

Done is the definition in `AGENTS.md`, without its dark theme and reduced motion checks: a deck has one light look and nothing moves but its videos.
