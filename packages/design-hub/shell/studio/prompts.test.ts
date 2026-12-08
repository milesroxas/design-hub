import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectPrompt, newProjectPrompt, workPrompt } from './prompts.ts';

test('Work on this: the prompt names the work command with the three flags, join first, and holds no secret', () => {
  const prompt = workPrompt('studio.north.test', 'acme', 'rebrand');
  assert.match(
    prompt,
    /npx -y @milesroxas\/design-hub@latest work --studio studio\.north\.test --client acme --project rebrand/,
  );
  assert.match(prompt, /npx -y @milesroxas\/design-hub@latest join --studio studio\.north\.test/);
  assert.match(
    prompt,
    /a new session in the project’s folder, which installs the project, starts it and opens its Prototypes page/,
  );
  // No token, secret, code or key: only the address and the two slugs.
  assert.doesNotMatch(prompt, /token|secret|password|key|Bearer|--wait/i);
  assert.doesNotMatch(prompt, /\b[a-f0-9]{32}\b/);
});

/** No token, secret, code or key: only the address, the slugs and a request's id. */
const holdsNoSecret = (prompt: string) => {
  assert.doesNotMatch(prompt, /token|secret|password|key|Bearer|--wait/i);
  assert.doesNotMatch(prompt, /\b[a-f0-9]{32}\b/);
};

test('New project: the prompt has Claude ask the name, then run project new for the client, join first; no secret', () => {
  const prompt = newProjectPrompt('studio.north.test', 'acme');
  assert.match(prompt, /Ask me its name with the question tool/);
  assert.match(
    prompt,
    /npx -y @milesroxas\/design-hub@latest project new --studio studio\.north\.test --client acme --name "<its name>"/,
  );
  assert.match(prompt, /npx -y @milesroxas\/design-hub@latest join --studio studio\.north\.test/);
  holdsNoSecret(prompt);
});

test('Create it: the prompt runs project new with the request’s id, never the name someone typed; no secret', () => {
  const prompt = createProjectPrompt('studio.north.test', 'acme', '00abc12def3456789ab');
  assert.match(
    prompt,
    /npx -y @milesroxas\/design-hub@latest project new --studio studio\.north\.test --client acme --request 00abc12def3456789ab/,
  );
  assert.doesNotMatch(prompt, /--name/);
  holdsNoSecret(prompt);
});
