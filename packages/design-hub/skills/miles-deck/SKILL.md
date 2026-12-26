---
name: miles-deck
description: "Presentations: a 16:9 deck as slides of data in deck.json, with text, pictures, video, shapes and grids, speaker notes that never ship, comments on every element, and a PDF from pnpm export. Load when the user wants to make, change, outline, present or export a presentation, or turn a document into slides. Triggers on: presentation, deck, slide deck, slides, pitch, keynote, speaker notes, talk, client presentation, outline to slides, document to deck, video on a slide."
---

# Presentations

A deck is one prototype: `deck.json` holds the slides, `@kit/Deck` draws them. You write the data and never a component per slide. Every slide and element has an id of its own, which a comment stays pinned to after slides move.

One still slide beside social posts, from one template, is collateral instead: `miles-brand`.

## Set it up with the user

Ask in this order, one short question at a time, and skip any the user has already answered. Only the first must be settled before slides exist.

1. **Whose it is, and the format.** This project's client, or internal. The format is 16:9; it is the only one so far, so say so when they ask for paper or a responsive page.
2. **Starting point.** The client presentation template (cover, agenda, context, key number, three points, video, video grid, quote, next steps, close), or blank.
3. **Design system.** The project's own: `kit/tokens.css` and `DESIGN.md`. If they want another, its tokens go into `kit/tokens.css` first, which changes every prototype in the project: say that before doing it.
4. **Rules, or skip.** Tone, words to avoid, how a section opens. If they skip, decide as you go and write each rule under Rules in the deck's README.
5. **Content.** An outline they write, a document they paste for you to turn into a first draft, or a blank deck.

Then scaffold, from the project root:

```bash
pnpm new <slug> --deck client --title "Title"   # or --deck blank; add --track when the project has several, --feature <feature> when it belongs to one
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

A slide is 1920 × 1080, and `x`, `y`, `width` and `height` are its pixels. Keep a margin of 128 at the sides. Later elements draw over earlier ones. A field not listed here is refused, and the page lists every problem in the file.

| `type` | Fields |
| --- | --- |
| `text` | `style`, `text` (a new line starts a line, or an item with `list`); optional `list` (`bullet`, `number`), `align` (`left`, `center`, `right`), `color` |
| `image` | `src`, `alt`; optional `fit` (`cover`, `contain`) |
| `video` | `src`, `title`; optional `poster`, `play` (`inline` in its place, `modal` large over the slide) |
| `shape` | `shape` (`rectangle`, `ellipse`), `fill`; optional `radius` |
| `grid` | `columns`, `gap`, `items` (row by row, any type but `grid`, without a place of their own); optional `ratio` for its pictures and videos, 16:9 when left out (`1.7778`) |

- **Ids** are kebab-case, start with a letter and are used once in the deck. Never change one that exists: comments and links hold it.
- **Text styles:** `title` 128px, `heading` 72, `subheading` 44, `body` 32, `label` 24, `caption` 24, `quote` 64, `number` 160. To change one for the whole deck, or add one, put it in a top-level `styles`: `{ "body": { "size": 36, "line": 52, "weight": 400, "color": "--text-secondary" } }`. Never restyle one element.
- **Colours and fonts** are token names from `kit/tokens.css`, never raw values.
- **Text does not shrink to fit.** Give it the height its lines need; when it runs over, cut words or split the slide.

## Pictures and video

Files go in the deck's `media/` folder, and `src` and `poster` name the file alone (`tour.mp4`). `""` leaves a labelled space to fill. A file is up to 100 MB. Use MP4 with H.264, which every browser plays. Give every video a `poster`: it is what the slide shows before it plays, and what the PDF shows in its place.

## Speaker notes

`notes.json` holds the notes, by slide id. They are for the studio: never import the file and never put its words in `deck.json`, the README or the code. The build refuses the import, because anything a deck imports reaches everyone who opens it.

## Check every slide

```bash
pnpm export <slug> --as png   # exports/<slug>/, one picture per slide
pnpm export <slug>            # exports/<slug>/<slug>.pdf, one page per slide
```

Open every picture and look: text inside its box and clear of its neighbours, nothing past the edge, no empty space left by mistake. Then in the browser: arrow keys, Home and End move through the slides, each video plays, and the console is clean. A slide's address is `/<slug>/#/<slide id>`.

## What to tell the user

- A new deck is Internal until Studio marks it client-facing in the hub. Sharing it (`miles-deploy`) also publishes the rest of the project.
- A video is a still in the PDF. On a shared link, videos do not play on an iPhone yet: tell anyone opening a deck with video to use a computer.
- Which gaps are still to fill: numbers, names, pictures, videos.

Done is the definition in `AGENTS.md`, without its dark theme and reduced motion checks: a deck has one light look and nothing moves but its videos.
