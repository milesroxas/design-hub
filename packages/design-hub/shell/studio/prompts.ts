// What the studio page hands a person to paste to Claude. Each names the
// studio by its address and holds no secret (M8).

export const SKILL =
  'Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y';

/** What the owner pastes to Claude to make every waiting GitHub change at once (M6, M19), with their own gh sign-in. */
export const githubPrompt = (host: string) =>
  [
    `Give the people of my Design Hub studio at ${host} the GitHub access they are waiting for.`,
    `Run: npx -y @milesroxas/design-hub@latest github run --studio ${host}`,
    'Tell me in one line what changed, naming each username. If it stops, tell me what it says to fix.',
    SKILL,
  ].join('\n\n');
