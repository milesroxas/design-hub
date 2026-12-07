import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workPrompt } from './prompts.ts';

test('Work on this: the prompt names the work command with the three flags, join first, and holds no secret', () => {
  const prompt = workPrompt('studio.north.test', 'acme', 'rebrand');
  assert.match(
    prompt,
    /npx -y @milesroxas\/design-hub@latest work --studio studio\.north\.test --client acme --project rebrand/,
  );
  assert.match(prompt, /npx -y @milesroxas\/design-hub@latest join --studio studio\.north\.test/);
  assert.match(prompt, /install the project, start it and open its Prototypes page/);
  // No token, secret, code or key: only the address and the two slugs.
  assert.doesNotMatch(prompt, /token|secret|password|key|Bearer|--wait/i);
  assert.doesNotMatch(prompt, /\b[a-f0-9]{32}\b/);
});
