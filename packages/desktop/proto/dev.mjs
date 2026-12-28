#!/usr/bin/env node
// PROTOTYPE. Runs the window and the example's hub, on any two free ports:
//   node proto/dev.mjs [window port, 3197] [hub port, 3198]
// A project's page answers only the app's own window (`APP_ORIGINS`), which is port 3099 in dev. Here it is
// told this window's port instead, in what this one server sends and nowhere else.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const [app = '3197', hub = '3198'] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, 'example');
process.env.DESIGN_HUB_ROOT = example;
process.env.DESIGN_HUB_PORT = hub;
const { hubConfig } = await import('../../design-hub/dist/vite/plugin.js');

const config = hubConfig({ root: example }, 'serve');
const answers = {
  name: 'answers-this-window',
  enforce: 'pre',
  transform: (code, id) =>
    /\/core\/desktop\.(ts|js)$/.test(id.split('?')[0])
      ? code.replace('http://localhost:3099', `http://localhost:${app}`)
      : undefined,
};
const servers = [
  await createServer({ ...config, plugins: [answers, config.plugins] }),
  await createServer({ root: join(here, '..'), server: { port: Number(app), strictPort: true } }),
];
for (const server of servers) await server.listen();
console.log(`http://localhost:${app}/proto/agent-first/${hub === '3198' ? '' : `?hub=${hub}`}`);
