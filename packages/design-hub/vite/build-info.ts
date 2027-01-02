// `virtual:design-hub/build`: which Design Hub a page was built with and
// when, for the foot of the studio's sidebar. A build stamps the moment it
// ran; `design-hub dev` stamps nothing, so the page shows the version alone,
// and says whether the project is in a studio, whose settings dev's are not.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { PACKAGE, STATE_DIR } from '../server/paths.ts';

const BUILD_ID = 'virtual:design-hub/build';

/** The module's source: the package's version, when a build ran (null in dev), and whether this is dev in a linked project. */
export const buildSource = (version: string, builtAt: string | null, devOfLinked = false): string =>
  `export const version = ${JSON.stringify(version)};\nexport const builtAt = ${JSON.stringify(builtAt)};\nexport const devOfLinked = ${devOfLinked};\n`;

/** The package's own version, from its package.json. */
export const packageVersion = (dir = PACKAGE): string =>
  (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version;

export function buildInfo(): Plugin {
  let builtAt: string | null = null;
  const linked = () => builtAt === null && existsSync(join(STATE_DIR, 'studio.json'));
  return {
    name: 'design-hub-build-info',
    configResolved(config) {
      builtAt = config.command === 'build' ? new Date().toISOString() : null;
    },
    resolveId: (id) => (id === BUILD_ID ? `\0${BUILD_ID}` : null),
    load: (id) => (id === `\0${BUILD_ID}` ? buildSource(packageVersion(), builtAt, linked()) : null),
  };
}
