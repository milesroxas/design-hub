---
title: {{title}}
summary: One line on what this presentation is for.
context: deck
track: {{track}}
status: {{status}}
kind: {{kind}}
feature: {{feature}}
created: {{created}}
---

# {{title}}

## Problem

Who this is presented to, and what they need to decide or understand. Write this before any slide.

## Question

The one thing the room should leave agreeing on.

## Outline

One row per slide: its id in `deck.json`, and the one idea it holds.

| Slide | Idea |
| --- | --- |
| | |

## States

| State | How to reach it |
| --- | --- |
| Any slide | Its address, `/{{slug}}/#/<slide id>`, or the arrow keys |
| A video playing | Its slide, where it starts by itself, or its play button |

## Rules

Patterns this deck holds to, as they are decided: its text styles, its margins, how a section opens.

## Export

`pnpm export {{slug}}` writes `exports/{{slug}}/{{slug}}.pdf`, one page per slide. A video is a still in it.

## Decision

Empty until picked. What was chosen, and what was rejected and why.
