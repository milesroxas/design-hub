// What the studio page shows before slice 4 of docs/plans/studio-members.md
// builds the work behind it: Work on this, New project, a project someone
// asked for, and what a person waits for on GitHub. `SOON` is true in
// `design-hub dev` only, where Vite sets DEV; a built studio drops every
// branch behind it, so none of this reaches a deployed studio. Slice 4
// replaces each sample here with the studio's own answer and deletes the file.
import type { Role } from '../../core/review/model';

export const SOON: boolean = import.meta.env.DEV;

const asked = (name: string) => (SOON ? new URLSearchParams(location.search).get(name) : null);

/** `?as=member` in dev shows the page as a member on their first visit sees it: no owner controls, no Mac yet. */
export const previewRole = (role: Role | null): Role | null => (asked('as') === 'member' ? 'member' : role);
export const firstVisit = (): boolean => asked('as') === 'member';

export const CLAUDE_CODE = 'https://claude.com/claude-code';

const SKILL =
  'Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y';

/** What a person pastes to Claude to work on a project: it names the studio and the project, and holds no secret (M8). */
export const workPrompt = (host: string, client: string, project: string) =>
  [
    `Get me working on the project ${project} for the client ${client} in the Design Hub studio at ${host}.`,
    `If this Mac has not joined the studio, run: npx -y @milesroxas/design-hub@latest join --studio ${host}`,
    'If the project is already on this Mac, find it, get the latest and open it. If not, get it into my Developer folder. Then start it and open its Prototypes page.',
    SKILL,
  ].join('\n\n');

/** What a person pastes to Claude to start a project for a client the studio already has (M1, M5). */
export const newProjectPrompt = (host: string, client: string) =>
  [
    `Start a new project for the client ${client} in the Design Hub studio at ${host}.`,
    'Ask me its name with the question tool before you create anything.',
    SKILL,
  ].join('\n\n');

/** What the owner pastes to Claude to make a project a member asked for (M5, a personal GitHub home). */
export const createProjectPrompt = (host: string, client: string, name: string) =>
  [
    `Create the project “${name}” that was asked for, for the client ${client} in my Design Hub studio at ${host}, and give every studio member access to its repo.`,
    SKILL,
  ].join('\n\n');

/** A project a member asked for, which the owner has not made yet: the sample is one, on the first client with projects. */
export type Request = { name: string; by: string };
export const requestsOf = (client: { slug: string }, first: string | undefined): Request[] =>
  SOON && client.slug === first ? [{ name: 'Rebrand', by: 'Dana Lee' }] : [];

/** How many repos a person waits for GitHub access to: the sample is 2, for whoever is not you. */
export const waitingOf = (person: { id: string }, me: { id: string } | null): number =>
  SOON && person.id !== me?.id ? 2 : 0;
