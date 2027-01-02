/// <reference types="node" />
// The Vite side of the hub. `design-hub dev` and `design-hub build` run Vite
// on this config: the hub's own index.html as the root, the project's
// prototypes reached through the registry module, the project's kit/ in
// front of the package's, the review API in dev, and the gate's font emitted
// where the gate serves it. A project keeps no vite.config.ts; one that wants
// its own can import `designHub` from '@milesroxas/design-hub/vite'.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig, type Plugin, type PluginOption, searchForWorkspaceRoot } from 'vite';
import { isProjectSlug, STUDIO_DIR, STUDIO_PAGE } from '../core/prototype.ts';
import { devReview } from '../server/dev.ts';
import { devBase, devStudio } from '../server/dev-studio.ts';
import { devPort, readEnv } from '../server/env.ts';
import { GATE_FONT, gatePreview } from '../server/gate.ts';
import { PACKAGE, PACKAGE_KIT, SHELL } from '../server/paths.ts';
import { buildInfo } from './build-info.ts';
import { composer } from './composer.ts';
import { desktop } from './desktop.ts';
import { kitResolver } from './kit.ts';
import { lapse } from './lapse.ts';
import { markdownDocs } from './markdown.ts';
import { registry } from './registry.ts';

const require = createRequire(import.meta.url);

// The gate pages load before sign-in, so they cannot reach the hashed
// bundle. Their font goes out at the one fixed path the gate lets through.
// `design-hub dev` has no gate, so there /_gate/ previews the sign-in page,
// ?page=link a link's page and ?page=used a used or expired link's; email
// sign-in's pages too: ?page=email, code, code-wrong, code-expired,
// code-tries, code-long and slow (gatePreview in server/gate.ts).
const gateFontFile = () =>
  join(dirname(require.resolve('@fontsource-variable/geist')), 'files', 'geist-latin-wght-normal.woff2');

function gateFont(): Plugin {
  return {
    name: 'design-hub-gate-font',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: GATE_FONT.slice(1), source: readFileSync(gateFontFile()) });
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, nextMiddleware) => {
        const url = new URL(req.url ?? '/', 'http://dev');
        if (url.pathname === GATE_FONT) {
          res.setHeader('content-type', 'font/woff2');
          res.end(readFileSync(gateFontFile()));
          return;
        }
        if (url.pathname !== '/_gate/') return nextMiddleware();
        const page = await gatePreview(url.searchParams.get('page'));
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('content-security-policy', page.csp);
        res.end(page.html);
      });
    },
  };
}

export type HubOptions = {
  /** The project: the folder with prototypes/, kit/ and docs/. */
  root: string;
  /**
   * The path the hub is served under: `/` (the default), or `/<project>/`
   * when a studio serves the build below a client's host. Every path the hub
   * asks for or links to starts with it.
   */
  base?: string;
};

/** The base itself, or an error: `/`, or one project slug between slashes, nothing that leaves the host. */
function baseOf(base = '/'): string {
  if (base === '/' || isProjectSlug(base.match(/^\/(.*)\/$/)?.[1])) return base;
  throw new Error(`base must be / or /<project>/ with a project slug, not ${JSON.stringify(base)}.`);
}

/** Every plugin the hub needs, for a project that writes its own vite.config.ts. */
export function designHub({ root }: HubOptions): PluginOption[] {
  return [
    // First: a path below a project's dev base reaches every other plugin as the project's own.
    devBase(root),
    react(),
    // The boundary resolves first, so it sees every import, `@kit/*` included.
    registry(root),
    kitResolver(join(root, 'kit'), PACKAGE_KIT),
    lapse(root),
    markdownDocs(),
    buildInfo(),
    desktop(root),
    composer(root),
    // Before devReview: a request from a studio page is the dev studio's, every other the project's.
    devStudio(),
    devReview(),
    gateFont(),
  ];
}

/**
 * The whole config `design-hub dev` and `design-hub build` run on. One port per
 * folder: the harness's ($DESIGN_HUB_PORT, $CONDUCTOR_PORT) when one runs us,
 * else the PORT `design-hub dev` or `bootstrap` claimed in .env. strictPort refuses a taken port rather
 * than drifting to the next one, because a fallback silently serves the wrong
 * project. A build needs no port, so Vercel builds without a .env.
 */
export function hubConfig({ root, base }: HubOptions, command: 'serve' | 'build'): InlineConfig {
  const port = devPort(readEnv(root));
  if (command === 'serve' && port === undefined)
    throw new Error(
      'PORT is not set. `design-hub dev` claims one; a config of your own runs `design-hub bootstrap` first.',
    );
  return {
    configFile: false,
    base: baseOf(base),
    root: SHELL,
    publicDir: join(SHELL, 'public'),
    envDir: root,
    cacheDir: join(root, 'node_modules', '.vite'),
    plugins: designHub({ root }),
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: {
      entries: [join(SHELL, 'index.html'), join(root, '{prototypes,concepts}', '*', 'index.tsx')],
    },
    // A linked package (a checkout of this repo) keeps its dependencies in
    // the checkout's node_modules, outside both; its workspace root covers them.
    server: { port, strictPort: true, fs: { allow: [root, PACKAGE, searchForWorkspaceRoot(PACKAGE)] } },
    preview: port === undefined ? undefined : { port, strictPort: true },
    build: { outDir: join(root, 'dist'), emptyOutDir: true },
  };
}

/**
 * A project's build below a base, as a studio serves it: what `design-hub
 * share` uploads. `outDir` defaults to the project's `dist/`. Vite logs only
 * warnings and errors, both to stderr, so a command's stdout stays its one
 * JSON object.
 */
export async function buildHub(options: HubOptions & { outDir?: string }): Promise<void> {
  const config = hubConfig(options, 'build');
  await build({
    ...config,
    logLevel: 'warn',
    build: { ...config.build, outDir: options.outDir ?? config.build?.outDir },
  });
}

/**
 * A studio site's build (its `build.mjs`): the client hub from
 * `shell/studio/`, the gate's font at the host root where the gate pages ask
 * for it, and the favicon; then, beside them, the studio hub
 * (`shell/studio/studio.html`), its page at STUDIO_PAGE and its bundle
 * below STUDIO_DIR, which only the studio's own host serves. `root` is the
 * studio folder; it keeps no kit, so `@kit/*` is the package's.
 */
export function studioConfig(root: string): InlineConfig {
  return {
    configFile: false,
    base: '/',
    root: join(SHELL, 'studio'),
    publicDir: join(SHELL, 'public'),
    envDir: root,
    cacheDir: join(root, 'node_modules', '.vite'),
    plugins: [react(), kitResolver(join(root, 'kit'), PACKAGE_KIT), buildInfo(), gateFont()],
    resolve: { dedupe: ['react', 'react-dom'] },
    build: { outDir: join(root, 'dist'), emptyOutDir: true },
  };
}

/** The studio hub's build, after studioConfig's into the same `dist/`: its own page and bundle, nothing shared with the client hub's. */
export function studioHubConfig(root: string): InlineConfig {
  const config = studioConfig(root);
  return {
    ...config,
    publicDir: false,
    plugins: [react(), kitResolver(join(root, 'kit'), PACKAGE_KIT), buildInfo()],
    build: {
      outDir: join(root, 'dist'),
      emptyOutDir: false,
      assetsDir: STUDIO_DIR,
      rollupOptions: { input: join(SHELL, 'studio', STUDIO_PAGE.slice(1)) },
    },
  };
}

export const buildStudio = async (root: string): Promise<void> => {
  await build(studioConfig(root));
  await build(studioHubConfig(root));
};
