// By hand, until `client add`, `project link` and `share` exist: sets up the clients in
// seed.json and prints each one's host and first sign-in links. Reads .env and studio.json.
import { readFileSync } from 'node:fs';
import { seedFolder } from '@milesroxas/design-hub/studio';

const plan = JSON.parse(readFileSync(new URL('seed.json', import.meta.url), 'utf8'));
console.log(JSON.stringify(await seedFolder(import.meta.dirname, plan), null, 2));
