/// <reference types="node" />
// The desktop app's question to `design-hub dev`: which desktop API this
// project serves (core/desktop.ts). Dev only: a build has no such path.
import type { Plugin } from 'vite';
import { DESKTOP_PATH, desktopAnswer } from '../core/desktop.ts';
import { packageVersion } from './build-info.ts';

export function desktop(root: string): Plugin {
  return {
    name: 'design-hub-desktop',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(DESKTOP_PATH, (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        res.end(JSON.stringify(desktopAnswer(packageVersion(), root)));
      });
    },
  };
}
