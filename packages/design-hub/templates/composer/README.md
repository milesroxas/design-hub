---
title: {{title}}
summary: Pages of the website, composed from its own blocks and handed to its CMS.
context: composer
track: {{track}}
status: {{status}}
kind: {{kind}}
feature: {{feature}}
created: {{created}}
---

# {{title}}

A standing tool, listed under **Tools**. It draws nothing itself: the website's dev server draws every page, at the address in `composer.json`. The `miles-compose` skill adds that page to the website and says how the two fit.

## Problem

A page is laid out by editing the live CMS, or by reading a list of blocks that looks the same whether the page works or not.

## Question

Which blocks, in which order and with which copy and pictures, make this page?

## States

| State | How to reach it |
| --- | --- |
| A page of the website | The page menu, top left |
| A blank page | The page menu, **Blank page** |
| No page open | The first time it opens, before one is picked |
| Something selected | Click it on the page or in Layers; **Page** in Layers for the page's own fields |
| Another take | The take menu, **Copy into a new take** |
| Tablet and phone | The width menu, top centre |
| Preview | **Preview**, or P. Escape comes back |
| Hand-off | **Hand off**, top right |
| The website is not running | Stop its dev server and reload |

## Files

`compositions/` holds each page someone composed, every take of it, saved as they work. `files/` holds the pictures and videos they added, until the CMS has them. Both can hold copy nobody has published yet: commit them only to a private repository. Neither is ever part of a build.

## Hand-off

**Hand off** gives the page as a table and as the data the CMS takes. Nothing here writes to the CMS.
