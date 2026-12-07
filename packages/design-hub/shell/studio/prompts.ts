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

/** Where a person without Claude Code gets it: the studio page says it is needed (M8). */
export const CLAUDE_CODE = 'https://claude.com/claude-code';

/**
 * What a studio person pastes to Claude to work on a project (M8, M9): the
 * work command with the studio, the client and the project, after join when
 * this Mac has not joined. It holds no secret.
 */
export const workPrompt = (host: string, client: string, project: string) =>
  [
    `Get me working on the project ${project} for the client ${client} in the Design Hub studio at ${host}.`,
    `Run: npx -y @milesroxas/design-hub@latest work --studio ${host} --client ${client} --project ${project}`,
    `If it says this Mac has not joined the studio, run npx -y @milesroxas/design-hub@latest join --studio ${host} and do what it says, then run work again.`,
    'Then do what its answer says next: install the project, start it and open its Prototypes page. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ].join('\n\n');
