// `virtual:design-hub/build`: which Design Hub a page was built with and
// when, for the foot of the studio's sidebar. A build stamps the moment it
// ran; `design-hub dev` stamps nothing, so the page says it is a dev server.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { PACKAGE } from '../server/paths.ts';

const BUILD_ID = 'virtual:design-hub/build';

/** The module's source: the package's version and, for a build, when it ran (null in dev). */
export const buildSource = (version: string, builtAt: string | null): string =>
  `export const version = ${JSON.stringify(version)};\nexport const builtAt = ${JSON.stringify(builtAt)};\n`;

/** The package's own version, from its package.json. */
export const packageVersion = (dir = PACKAGE): string =>
  (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version;

export function buildInfo(): Plugin {
  let builtAt: string | null = null;
  return {
    name: 'design-hub-build-info',
    configResolved(config) {
      builtAt = config.command === 'build' ? new Date().toISOString() : null;
    },
    resolveId: (id) => (id === BUILD_ID ? `\0${BUILD_ID}` : null),
    load: (id) => (id === `\0${BUILD_ID}` ? buildSource(packageVersion(), builtAt) : null),
  };
}
