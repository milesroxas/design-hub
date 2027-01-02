#!/usr/bin/env node
/// <reference types="node" />
// `design-hub commands`: every command's schema in one JSON list, so an agent
// finds what it can run, and with which flags, without reading any source.
// Each schema is the command's own `spec`, the same one its --help prints.
import * as audience from './audience.ts';
import * as bootstrap from './bootstrap.ts';
import * as calibrate from './calibrate.ts';
import * as check from './check.ts';
import * as client from './client.ts';
import * as comments from './comments.ts';
import * as concept from './concept.ts';
import * as dev from './dev.ts';
import * as elyx from './elyx.ts';
import * as exportCmd from './export.ts';
import * as fixturesPull from './fixtures-pull.ts';
import * as github from './github.ts';
import * as guard from './guard.ts';
import * as join from './join.ts';
import { type CommandSpec, schema } from './lib/cli.ts';
import * as create from './new.ts';
import * as people from './people.ts';
import * as preflight from './preflight.ts';
import * as project from './project.ts';
import * as releaseCheck from './release-check.ts';
import * as rename from './rename.ts';
import * as review from './review.ts';
import * as screenshot from './screenshot.ts';
import * as share from './share.ts';
import * as signin from './signin.ts';
import * as skillHint from './skill-hint.ts';
import * as skills from './skills.ts';
import * as studio from './studio.ts';
import * as tracks from './tracks.ts';
import * as upgrade from './upgrade.ts';
import * as visualMatch from './visual-match.ts';
import * as work from './work.ts';

export const spec = {
  name: 'commands',
  summary: "List every command's schema: its flags, arguments and output.",
  flags: {},
  output: '{ ok, commands: [schema] }',
} as const satisfies CommandSpec;

export const COMMANDS: CommandSpec[] = [
  bootstrap.spec,
  dev.spec,
  dev.buildSpec,
  dev.previewSpec,
  dev.openSpec,
  create.spec,
  concept.spec,
  rename.spec,
  check.spec,
  guard.spec,
  preflight.spec,
  signin.spec,
  join.spec,
  github.spec,
  work.spec,
  share.spec,
  audience.spec,
  people.spec,
  studio.spec,
  client.spec,
  project.spec,
  comments.spec,
  review.spec,
  calibrate.spec,
  fixturesPull.spec,
  visualMatch.spec,
  elyx.spec,
  exportCmd.spec,
  screenshot.spec,
  skills.spec,
  tracks.spec,
  upgrade.spec,
  skillHint.spec,
  releaseCheck.spec,
  spec,
];

export const main = () => ({ commands: COMMANDS.map(schema) });
