import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deviceLink, keepingGitignore, restoreGitignore, upstashTerms } from './deploy.ts';

test('the device link is read out of the login log', () => {
  const log =
    '> NOTE: telemetry\n  Visit https://vercel.com/oauth/device?user_code=VGNB-WCBB\n\nWaiting for authentication...';
  assert.deepEqual(deviceLink(log), {
    url: 'https://vercel.com/oauth/device?user_code=VGNB-WCBB',
    code: 'VGNB-WCBB',
  });
  assert.equal(deviceLink('Vercel CLI 59.25.2'), null);
});

test('the Upstash terms link is the one the CLI printed, else the team page, and names the product', () => {
  const printed = upstashTerms(
    'Error: accept at https://vercel.com/sas/~/integrations/accept-terms/upstash?source=cli now',
    'x',
  );
  assert.equal(printed.url, 'https://vercel.com/sas/~/integrations/accept-terms/upstash?source=cli');
  assert.equal(
    upstashTerms('', 'roxas').url,
    'https://vercel.com/roxas/~/integrations/accept-terms/upstash?source=cli',
  );
  assert.equal(upstashTerms('', undefined).url, 'https://vercel.com/marketplace/upstash');
  const { say } = upstashTerms('', 'roxas');
  assert.match(say, /Upstash for Redis/);
  assert.match(say, /roxas team/);
  assert.match(say, /create a database/);
});

test('vercel link leaves .gitignore as it was, adding only .vercel/ when missing', () => {
  const ours = 'node_modules/\n.vercel/\n.env\n!.env.example\n';
  assert.equal(restoreGitignore(ours, `${ours}.vercel\n.env*\n`), ours);
  assert.equal(restoreGitignore(ours, ours), null);
  assert.equal(restoreGitignore('dist/', 'dist/\n.vercel\n.env*\n'), 'dist/\n.vercel/\n');
  assert.equal(restoreGitignore('', '.vercel\n'), '.vercel/\n');
});

const TEMPLATE_GITIGNORE = 'node_modules/\n.vercel/\n.env\n!.env.example\n';

test('.gitignore goes back as it was when a step after vercel link throws', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'keep-gitignore-'));
  const file = join(dir, '.gitignore');
  writeFileSync(file, TEMPLATE_GITIGNORE);
  await assert.rejects(
    keepingGitignore(dir, async () => {
      appendFileSync(file, '.vercel\n.env*\n');
      throw new Error('Could not add the Upstash for Redis store');
    }),
    /Upstash/,
  );
  assert.equal(readFileSync(file, 'utf8'), TEMPLATE_GITIGNORE);
  assert.equal(await keepingGitignore(dir, () => 'linked'), 'linked');
});
