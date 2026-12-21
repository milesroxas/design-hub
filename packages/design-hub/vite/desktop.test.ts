/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DESKTOP_API, DESKTOP_PATH, desktopAnswer } from '../core/desktop.ts';
import { isProjectSlug } from '../core/prototype.ts';
import { desktop } from './desktop.ts';

test('the desktop answer names the API number, the version and the folder', () => {
  assert.deepEqual(desktopAnswer('1.2.3', '/work/app'), {
    api: DESKTOP_API,
    version: '1.2.3',
    root: '/work/app',
  });
});

test('the desktop path can never be a prototype, and a build never serves it', () => {
  assert.equal(isProjectSlug(DESKTOP_PATH.split('/')[1]), false);
  assert.equal(desktop('/work/app').apply, 'serve');
});
