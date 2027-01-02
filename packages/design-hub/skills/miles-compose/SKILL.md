---
name: miles-compose
description: "Set up and work with the page composer: a window that composes pages of a website from the website's own blocks and hands them to its CMS. Covers adding the composer to this project, adding its compose page to a Next.js and Payload website, checking that every block is found, and building a handed-off page. Triggers on: page composer, compose a page, composer, lay out a page from blocks, block map, compose page, canvas page, set up the composer, hand off a page to Payload."
---

# Compose

The composer is a prototype that stands on its own (`context: composer`), listed under **Tools**. It draws nothing itself. The website's dev server draws every page with the website's own components, in a page that exists only in development, and the composer shows that page in a frame and sends it the blocks as someone arranges them.

| Part | Where | Who edits it |
| --- | --- | --- |
| The window | `prototypes/<slug>/`, three short files | nobody |
| The pages people composed | `prototypes/<slug>/compositions/` and `files/` | the composer, as they work |
| The compose page | the website's repository, `compose/` beside its routes | `site.tsx` and `marks.ts` only |

It works with a Next.js App Router website that runs Payload 3 in the same app. For another CMS or framework, say that it is not supported yet and stop: do not write a second compose page by hand.

## Set it up

1. **The window.** `pnpm new page-composer --composer --title "Page composer"`. Add `--canvas http://localhost:<port>/compose` when the website's dev server is not on port 3000.
2. **The compose page.** Copy the folder `payload-next/compose/` beside this file into the website, next to the route that draws its pages, so it gets the same layout, fonts and styles: usually `src/app/(frontend)/compose/`. Work in the website's repository under its own rules, and format the copies with its formatter.
3. **Development only.** The page is `page.dev.tsx`, a file name Next.js ignores until the config asks for it. In the website's `next.config`:

   ```ts
   pageExtensions:
     process.env.NODE_ENV === 'development'
       ? ['dev.tsx', 'dev.ts', 'tsx', 'ts', 'jsx', 'js']
       : ['tsx', 'ts', 'jsx', 'js'],
   ```

   Keep extensions the config already lists, such as `mdx`. Why: the page reads drafts past the CMS's access rules, so it must not exist in a production build. It also refuses to answer outside `next dev`; keep both.
4. **`site.tsx`.** The one file that knows the website. Open the route that draws a page and repeat it in `renderPage`: the same components, in the same order, in the same wrappers, without the data reading. Put `data-compose-layout` on the element whose direct children are the blocks; add a plain `<div data-compose-layout>` when there is none. Set `COLLECTIONS`, `MEDIA` and `CHROME`, and make `mediaItem` return the address the website shows its pictures at.
5. **Framing.** If the website sends `X-Frame-Options` or a `frame-ancestors` policy, allow `http://localhost:*` in development only.
6. Start the website's dev server, then `pnpm dev` here, and open `/page-composer/`. The first page takes as long as the website takes to compile it.

## Check it before you hand it over

- Open several pages of each collection, the longest among them. Layers lists every block, and picking a row outlines the right element on the page. When the composer says the page drew another number of elements than it has blocks, a block draws more than one element, or none: teach `marks.ts` where that website's blocks are.
- Compare one page in **Preview** with its real address, at desktop and phone width.
- On a blank page, add one of each block. A component that throws without its required fields stops the drawing, and the composer shows the error; undo or fill the field to go on. Tell the user which blocks do this. Do not change the website's components for it unless they ask.
- Add a picture and see it on the page. A new file gets an address like any other upload's, and the compose page hands it to the `img` or `video` that asks. A picture set as a CSS background or drawn in a canvas stays empty until it is uploaded.
- Run the website's production build and confirm `/compose` is not in its list of routes.

## Work with it

- Each page is saved in this project as it changes: reload loses nothing. Takes are whole arrangements of one page, kept side by side. Nothing is written to the CMS.
- Rich text is edited as it reads: `/` adds a heading or a list, and highlighted words get a bar for bold, italic, code and links. Rich text with more in it (alignment, an embedded block, an underline, a list inside a list) is kept as it is, not edited.
- `compositions/` and `files/` can hold copy and pictures nobody has published, drafts of the CMS among them. Commit them only to a private repository.
- After the website's blocks change, reload the composer: the block list is read from the Payload config every time.

## Hand off

**Hand off** gives two texts, and the user chooses which to paste to you:

- **Block map**: the page as a table, with what to upload first and what is still missing. Use it to talk about the page or to build it by hand.
- **CMS data**: what Payload's create or update takes. For a page the CMS has, it holds only the top-level fields that changed, with every block's id kept.

To build it, upload each file in `files/` the page names and replace every `"UPLOAD: <name>"` with the id the CMS gave it. Then write the page as a draft, in the way the website's repository already writes content (its MCP server, a script, the admin). Before an update, read the page again: if someone changed the same field since the composer read it, show the user both and ask. Publish only when they say so.

## The files on both sides

`types.ts` in the compose page and the composer describe the same messages. Change only `site.tsx` and `marks.ts`. After an upgrade of Design Hub, when the composer and the page no longer understand each other, copy the other files again from beside this skill and keep those two.
