// What a hub's buttons ask Claude to do, and the words each one gives it. The
// hub (shell/ask.ts) and the desktop app (packages/desktop) both write the
// words here. A link into the app carries only which button it was and the
// names it is about, never words, so no web page can put its own in front of
// Claude. No ask holds a secret (M8).
import { hostName, isProjectSlug } from './prototype.ts';
import { INTERNAL_SPACE, isRequestId, isStudioClient } from './review/model.ts';

/** `studio` is the host the button is on: the studio's own, or for `update` one of its clients'. */
export type Ask =
  | { do: 'work'; studio: string; client: string; project: string }
  | { do: 'new-project'; studio: string; client: string }
  | { do: 'create-project'; studio: string; client: string; request: string }
  | { do: 'finish-client'; studio: string; client: string }
  | { do: 'new-client' | 'internal' | 'finish-internal' | 'email' | 'github' | 'brand'; studio: string }
  | { do: 'update'; studio: string; version?: string }
  /** In a project with nothing in it: the one ask that is about no studio, and that no link carries. */
  | { do: 'first'; kind: 'milestone' | 'tool' };
type Of<D extends Ask['do']> = Extract<Ask, { do: D }>;

const RUN = 'npx -y @milesroxas/design-hub@latest';
const SKILL =
  'Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y';

/** The line every ask that runs a command gives for a Mac that has not joined the studio yet. */
const joinFirst = (host: string, command: string) =>
  `If it says this Mac has not joined the studio, run ${RUN} join --studio ${host} and do what it says, then run ${command} again.`;

/** Whom a project is for: a client by its slug, or the studio's own work (internal.md). */
const forWhom = (client: string) =>
  client === INTERNAL_SPACE ? 'the studio’s own internal work' : `the client ${client}`;

/** Internal, set up or finished: the same command either way, run again until the host answers (internal.md). */
const internal = (goal: string, host: string) => [
  goal,
  'Use the miles-deploy skill.',
  `Run: ${RUN} client add internal --studio ${host}`,
  'Then do what its answer says next, and tell me in plain words if a DNS record is mine to add.',
];

const WORDS: { [D in Ask['do']]: (ask: Of<D>) => string[] } = {
  // The work command, after join when this Mac has not joined (M8, M9).
  work: ({ studio, client, project }) => [
    `Get me working on the project ${project} for ${forWhom(client)} in the Design Hub studio at ${studio}.`,
    `Run: ${RUN} work --studio ${studio} --client ${client} --project ${project}`,
    joinFirst(studio, 'work'),
    'Then do what its answer says next: it carries on in a new session in the project’s folder, which installs the project, starts it and opens its Prototypes page. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ],
  // The studio decides whether it is made at once or asked of the owner (M1, M5).
  'new-project': ({ studio, client }) => [
    `Start a new project for ${forWhom(client)} in the Design Hub studio at ${studio}.`,
    'Ask me its name with the question tool before you create anything.',
    `Run: ${RUN} project new --studio ${studio} --client ${client} --name "<its name>"`,
    joinFirst(studio, 'project new'),
    'Then do what its answer says next. If it asked the studio’s owner for the project, tell me so. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ],
  // The name comes from the studio, so nothing the asker typed is in the words (M5).
  'create-project': ({ studio, client, request }) => [
    `Create the project that was asked for, for ${forWhom(client)} in my Design Hub studio at ${studio}, and give the studio’s people access to its repo.`,
    `Run: ${RUN} project new --studio ${studio} --client ${client} --request ${request}`,
    joinFirst(studio, 'project new'),
    'Then do what its answer says next, and tell me in one line what was created and who has access. If it stops, tell me in plain words what it says to fix.',
    SKILL,
  ],
  // It names the studio by its host, so Claude finds the studio's folder by its apex.
  'new-client': ({ studio }) => [
    `Set up a new client in my Design Hub studio at ${studio}: a new project for them, the client added to the studio, the project linked to the client and shared.`,
    SKILL,
    'Ask me every question with the question tool, with choices wherever there are any, before you create anything.',
  ],
  'finish-client': ({ studio, client }) => [
    `Finish adding the client ${client} to my Design Hub studio at ${studio}: its address is not proven yet. Use the miles-deploy skill, and tell me if a DNS record is mine to add.`,
  ],
  internal: ({ studio }) =>
    internal(
      `Set up Internal in my Design Hub studio at ${studio}: the studio’s own space for projects that are for no client, which only the studio’s people can open.`,
      studio,
    ),
  'finish-internal': ({ studio }) =>
    internal(
      `Finish setting up Internal in my Design Hub studio at ${studio}: its address is not proven yet.`,
      studio,
    ),
  email: ({ studio }) => [
    `Turn on email sign-in for my Design Hub studio at ${studio}, so people with an email can sign in with a code. Use the miles-deploy skill. Ask me first for the sender’s name and address, a file holding a full-access Resend API key, and an address for the test mail.`,
  ],
  // Every waiting change at once, with the owner's own gh sign-in (M6, M19).
  github: ({ studio }) => [
    `Make the GitHub access changes my Design Hub studio at ${studio} is waiting for.`,
    `Run: ${RUN} github run --studio ${studio}`,
    'Tell me in one line what changed, naming each username. If it stops, tell me what it says to fix.',
    SKILL,
  ],
  // The studio page sets these itself now. Studios on an older Design Hub still have the button.
  brand: ({ studio }) => [
    `Set the name and logo of my Design Hub studio at ${studio}. Use the miles-deploy skill (design-hub studio brand).`,
    'Ask me with the question tool for the name, and for the logo file on this Mac: a PNG, JPEG or SVG. Shrink a PNG over 40 KB before you set it.',
  ],
  update: ({ studio, version }) => [
    `Update the studio behind ${studio} to ${version ? `Design Hub ${version}` : 'the newest Design Hub'}.`,
  ],
  first: ({ kind }) => [
    `Start the first ${kind} in this Design Hub project. Use the miles-new-feature skill. Ask me first for the problem and the one question it answers.`,
  ],
};

/** The words for Claude. */
export const askText = (ask: Ask): string => (WORDS[ask.do] as (ask: Ask) => string[])(ask).join('\n\n');

const isHost = (v: unknown) => typeof v === 'string' && v !== '' && hostName(v) === v;
const isVersion = (v: unknown) =>
  v === undefined || (typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v));

/** Longer than any client or project is named, so a link cannot fill the message with one. */
const NAME_MOST = 100;
const short = (is: (v: unknown) => v is string) => (v: unknown) => is(v) && v.length <= NAME_MOST;

/** What each ask holds, and what each part must be. */
type Checks = Record<string, (v: unknown) => boolean>;
const studio: Checks = { studio: isHost };
const client: Checks = { ...studio, client: short(isStudioClient) };
const PARTS: Record<Ask['do'], Checks> = {
  work: { ...client, project: short(isProjectSlug) },
  'new-project': client,
  'create-project': { ...client, request: isRequestId },
  'finish-client': client,
  'new-client': studio,
  internal: studio,
  'finish-internal': studio,
  email: studio,
  github: studio,
  brand: studio,
  update: { ...studio, version: isVersion },
  first: { kind: (v) => v === 'milestone' || v === 'tool' },
};

/** An ask from outside, or null: every part is checked, and one it does not know refuses the whole. */
export function checkAsk(said: unknown): Ask | null {
  if (typeof said !== 'object' || said === null) return null;
  const { do: what, ...parts } = said as Record<string, unknown>;
  if (typeof what !== 'string' || !Object.hasOwn(PARTS, what)) return null;
  const checks = PARTS[what as Ask['do']];
  const known = Object.keys(parts).every((name) => Object.hasOwn(checks, name));
  return known && Object.entries(checks).every(([name, ok]) => ok(parts[name])) ? (said as Ask) : null;
}

/** What opens the desktop app at an ask. The app registers the scheme (src-tauri/Info.plist). */
const LINK = 'design-hub://ask';

/** The ask as a link into the desktop app, or null for one a link cannot carry. */
export function askLink(ask: Ask): string | null {
  if (ask.do === 'first' || !checkAsk(ask)) return null;
  const parts = Object.entries(ask).filter((part): part is [string, string] => part[1] !== undefined);
  return `${LINK}?${new URLSearchParams(parts)}`;
}

/** The ask a link carries, or null: anything on the Mac, any web page included, can open one. */
export function readAskLink(link: string): Ask | null {
  const [head, query, ...more] = link.split('?');
  if (more.length || query === undefined || head.replace(/\/$/, '') !== LINK) return null;
  const parts = [...new URLSearchParams(query)];
  const said = Object.fromEntries(parts);
  if (parts.length !== Object.keys(said).length || said.do === 'first') return null;
  return checkAsk(said);
}
