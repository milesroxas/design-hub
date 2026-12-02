---
title: {{title}}
summary: One line on what this explores.
context: app
track: {{track}}
status: {{status}}
kind: {{kind}}
feature: {{feature}}
created: {{created}}
---

# {{title}}

## Problem

What is wrong or unknown today, and for whom. Write this before any code.

## Question

The one decision this prototype exists to make.

## Flows

| Flow | Starts from | Edge cases |
| --- | --- | --- |
| | | |

## States

Every state the prototype holds, one row each. The fidelity guard and `miles-port` read this table: a state that is not here does not exist to them.

| State | How to reach it |
| --- | --- |
| | |

## Fixtures

`fixtures.json` holds `real` and `missing`; `@kit/fixtures` derives `longest`, `empty` and `max`. Say where `real` came from (which CMS collection, or the comp) and the design's maximum count. A website's content is the CMS's: name the collection and the fields each section reads, so the port maps them by name.

## Decision

Empty until picked. What was chosen, its values, and what was rejected and why. Then delete the folder.
