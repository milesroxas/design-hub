---
name: Project name
description: The product design system this project builds on, recorded from the design (Paper) and, where one exists, the live product
colors:
  brand: "#2b57cc"
  brand-hover: "#2246a6"
  ink: "#101828"
  ink-secondary: "#344054"
  ink-tertiary: "#475467"
  ink-quaternary: "#667085"
  surface: "#ffffff"
  surface-secondary: "#f9fafb"
  surface-tertiary: "#f2f4f7"
  line: "#d0d5dd"
  line-secondary: "#eaecf0"
  error: "#d92d20"
  warning: "#dc6803"
  success: "#079455"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: "32px"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "28px"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
  caption:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "18px"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  full: "9999px"
spacing:
  2xs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "20px"
  xl: "24px"
  2xl: "32px"
---

# Design System: Project name

This file is the template's. Replace every value and every sentence below with the project's own the first time `miles-paper-to-prototype` reads the design, and keep it current after: `kit/tokens.css` holds the same values as CSS variables, and the two must agree. The frontmatter is what Impeccable reads (`/impeccable doctor` checks it); the prose is what a person or an agent reads before touching the product.

## Overview

One paragraph on what the product is for and how the interface serves that. Name the creative north star in a phrase, then the two or three characteristics that follow from it (one typeface and why; where saturated colour is allowed; how edges are drawn). Say whether light and dark are equal citizens.

## Shell

The shell follows the tracks in `.design-hub/project.json`: a product draws `AppShell` (sidebar, top bar, content), a website draws `SiteShell` (header and footer, with a pre-footer when the design treats one as a global), and brand collateral has no shell. Record, per track the project has, what `miles-design-hub` collected so it is built once and never asked again:

- **Product:** the link to each Paper frame that holds the sidebar and top bar, or "from the sample".
- **Website:** the link to each Paper frame that holds the header, footer and pre-footer, or "from the sample".
- **Where it is built:** `kit/shell.ts` (brand, navigation, people) and `AppShell.tsx` or `SiteShell.tsx`. A prototype never rebuilds the shell inside its own folder.

## Brand

For a project with the brand track. Collateral is drawn from the same tokens as everything else; this section holds what tokens cannot say. `miles-brand` reads it before any artboard. Leave it out when the project has no brand track.

- **Logo:** each lockup, its file in `kit/icons.ts` or `public/`, its clear space (in units of the mark's height) and its minimum size in pixels. When it goes on the brand colour and when on the page colour.
- **Imagery:** the photo or illustration style in two sentences, the crops each format uses, and what never appears.
- **Collateral type:** the headline, subhead and body sizes at 1080 wide, and the shortest headline that still reads at feed size.
- **Formats:** the formats the brand runs (`post-square`, `post-portrait`, `story`, `link-preview`, `banner`, `slide`, `a4`, `letter`) and where each goes. A story keeps type and the logo out of its top and bottom 250px.
- **Voice:** the rule for headlines and calls to action, with one right and one wrong example.

## Colors

Group by role: primary, neutral, status, any utility family. For each colour, its name, hex, token, what it is for and its dark value. Then the named rules, each a bold name and a paragraph that says the rule and why it holds.

### Named Rules

**The Labelled Hue Rule.** Colour never carries meaning alone. A status gets a dot or a word, a chart series a legend entry, a tier its name. Why: a reviewer in grayscale, a printout and a screen reader all lose the hue.

**The Hover Rule.** A hovered row or menu item lifts on `--bg-primary_hover`, never on a brand tint. Why: a brand tint on hover reads as selection, and the two states must stay distinct.

## Typography

The faces, the weights, and the hierarchy as a ladder: display, headline, title, body, label, caption, each with size, line height, weight and where it appears. Then the named rules.

### Named Rules

**The Weight Ladder Rule.** Hierarchy climbs 400 to 500 to 600 before it climbs in size. Two sizes apart with the same weight is a mistake. Why: weight separates levels at the same measure; size alone makes every level a new line length.

## Layout

The shell's dimensions, the content measure, the breakpoints, the spacing steps observed and which to prefer.

## Elevation & Depth

How edges are drawn (hairline first, shadow second), the shadow vocabulary by name, and what dark mode does instead.

### Named Rules

**The Hairline First Rule.** An edge is a 1px border in `--border-primary` or `--border-secondary`; a shadow may reinforce it but never replaces it. Why: dark mode draws no shadows, and the border has to be enough on its own.

**The Row Height Rule.** Controls sit on a 32/40 scale (`--control-md`, `--control-sm`), and controls sharing a row share one height. 40px (Button `size="md"`, the default) for page header actions, forms and inputs, toolbars, floating bars and dialog feet; 32px (`size="sm"`) for controls inside a row, a card or a pill. The border sits inside the height. Why: one height per row keeps a row's edges in line, and two steps are enough for a dense app.

**The Hit Area Rule.** A hit area is at least 32px a side with a mouse (`--hit-min`) and 44px under a finger (`--hit-touch`), and never under 24px. Hit area and visual size are separate: a small glyph or a compact control keeps its size and grows its hit area with a `::before`, and hit areas never overlap. Kit buttons grow to 44px under `pointer: coarse` on their own. Why: a target that is hard to hit is a defect the reviewer blames on the design, and 40px everywhere costs a table or a card its density without buying accuracy with a mouse.

## Shapes

Radii by element, border placement, icon size and set.

## Components

Buttons, badges, cards, inputs, navigation, tables: the shape, the states, the motion, in that order. Rules decided in a prototype land here as named rules the day they are decided, with the date and the prototype that decided them.

## Do's and Don'ts

### Do:
- **Do** take every value from `kit/tokens.css` and keep this file in step with it.
- **Do** design every screen in light and dark and preview both before calling it done.

### Don't:
- **Don't** use raw hex in a prototype. A raw value is a decision: name it in the README or add a token and note it here.
- **Don't** restyle the shell inside a prototype. Change `kit/shell.ts` and say so here.
