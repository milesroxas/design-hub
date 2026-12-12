// What the studio page hands a person to paste to Claude. Each names the
// studio by its address and holds no secret (M8).
import { INTERNAL_SPACE } from '../../core/review/model.ts';

const SKILL =
  'Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y';

/** What the owner pastes to Claude to make every waiting GitHub change at once (M6, M19), with their own gh sign-in. */
export const githubPrompt = (host: string) =>
  [
    `Make the GitHub access changes my Design Hub studio at ${host} is waiting for.`,
    `Run: npx -y @milesroxas/design-hub@latest github run --studio ${host}`,
    'Tell me in one line what changed, naming each username. If it stops, tell me what it says to fix.',
    SKILL,
  ].join('\n\n');

/** The line every prompt that runs a command gives for a Mac that has not joined the studio yet. */
const joinFirst = (host: string, command: string) =>
  `If it says this Mac has not joined the studio, run npx -y @milesroxas/design-hub@latest join --studio ${host} and do what it says, then run ${command} again.`;

/** Whom a project is for, in a prompt's words: a client by its slug, or the studio's own work (internal.md). */
const forWhom = (client: string) =>
  client === INTERNAL_SPACE ? 'the studio’s own internal work' : `the client ${client}`;

/** Where a person without Claude Code gets it: the studio page says it is needed (M8). */
export const CLAUDE_CODE = 'https://claude.com/claude-code';

/**
 * What a studio person pastes to Claude to work on a project (M8, M9): the
 * work command with the studio, the client and the project, after join when
 * this Mac has not joined. It holds no secret.
 */
export const workPrompt = (host: string, client: string, project: string) =>
  [
    `Get me working on the project ${project} for ${forWhom(client)} in the Design Hub studio at ${host}.`,
    `Run: npx -y @milesroxas/design-hub@latest work --studio ${host} --client ${client} --project ${project}`,
    joinFirst(host, 'work'),
    'Then do what its answer says next: it carries on in a new session in the project’s folder, which installs the project, starts it and opens its Prototypes page. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ].join('\n\n');

/**
 * What a studio person pastes to Claude to start a project for a client the
 * studio already has (M1, M5): project new with the name they give. The
 * studio decides whether it is made at once or asked of the owner.
 */
export const newProjectPrompt = (host: string, client: string) =>
  [
    `Start a new project for ${forWhom(client)} in the Design Hub studio at ${host}.`,
    'Ask me its name with the question tool before you create anything.',
    `Run: npx -y @milesroxas/design-hub@latest project new --studio ${host} --client ${client} --name "<its name>"`,
    joinFirst(host, 'project new'),
    'Then do what its answer says next. If it asked the studio’s owner for the project, tell me so. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ].join('\n\n');

/**
 * What the owner pastes to Claude to make a project someone asked for (M5):
 * project new with the request's id. The name comes from the studio, so
 * nothing the asker typed is in the prompt.
 */
export const createProjectPrompt = (host: string, client: string, request: string) =>
  [
    `Create the project that was asked for, for ${forWhom(client)} in my Design Hub studio at ${host}, and give the studio’s people access to its repo.`,
    `Run: npx -y @milesroxas/design-hub@latest project new --studio ${host} --client ${client} --request ${request}`,
    joinFirst(host, 'project new'),
    'Then do what its answer says next, and tell me in one line what was created and who has access. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ].join('\n\n');

/**
 * What the owner pastes to Claude to give the studio its internal space
 * (internal.md), or to finish one whose address is not proven yet: the same
 * command either way, run again until the host answers.
 */
export const internalPrompt = (host: string, finishing: boolean) =>
  [
    finishing
      ? `Finish setting up Internal in my Design Hub studio at ${host}: its address is not proven yet.`
      : `Set up Internal in my Design Hub studio at ${host}: the studio’s own space for projects that are for no client, which only the studio’s people can open.`,
    'Use the miles-deploy skill.',
    `Run: npx -y @milesroxas/design-hub@latest client add internal --studio ${host}`,
    'Then do what its answer says next, and tell me in plain words if a DNS record is mine to add.',
  ].join('\n\n');
