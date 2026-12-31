// What the studio page's Guide says: how Design Hub fits together, a day of
// work, what each kind of person can do, and how updates reach everyone. Kept
// apart from the view (StudioGuide.tsx) so the words are read and tested in
// one place. Every line is true of the shipped product: a rule the code
// changes is changed here too. Short on purpose: a line a member would skim
// past is cut. A prompt's `[...]` is a part the reader fills in.

/** The studio's own host and a client's, as the Guide writes them: from `studio.<apex>`, else an example. */
export function hostsOf(host: string): { studio: string; client: string } {
  const apex = host.startsWith('studio.') ? host.slice('studio.'.length) : 'example.com';
  return { studio: host.startsWith('studio.') ? host : `studio.${apex}`, client: `acme.${apex}` };
}

/** A prompt split into what is copied as written and the `[...]` parts the reader fills in. */
export function slotsOf(prompt: string): { text: string; slot: boolean }[] {
  return prompt
    .split(/(\[[^\]]+\])/)
    .filter(Boolean)
    .map((text) => ({ text, slot: /^\[[^\]]+\]$/.test(text) }));
}

/** The Guide's sections, in reading order: each is a line in On this page and a heading below. */
export const SECTIONS = [
  { id: 'how', title: 'How it fits together' },
  { id: 'day', title: 'A day of work' },
  { id: 'roles', title: 'Who can do what' },
  { id: 'start', title: 'Starting something new' },
  { id: 'share', title: 'Sharing' },
  { id: 'where', title: 'Where things live' },
  { id: 'updates', title: 'Updates' },
  { id: 'say', title: 'What to say to Claude' },
] as const;
export type SectionId = (typeof SECTIONS)[number]['id'];

/** Where a step of the day happens: each is a badge on the step. */
export type Place = 'Studio page' | 'Claude Code' | 'Your browser' | 'Shared site' | 'Client';

export type Step = { place: Place; title: string; body: string; say?: string };

/** A member's day, end to end: from the studio page to the client's comments and back. */
export const DAY: Step[] = [
  {
    place: 'Studio page',
    title: 'Pick the project',
    body: 'Open it under its client and press Work on this.',
  },
  {
    place: 'Claude Code',
    title: 'Send it to Claude',
    body: 'Press Send in the Mac app, or paste the prompt it copied. First time on this Mac? Check the code Claude shows matches the page, then press Allow. Claude gets the latest copy and opens it.',
  },
  {
    place: 'Claude Code',
    title: 'Ask for the work',
    body: 'Name the feature and the question it should answer.',
    say: 'Make a prototype of [the feature]. The question is [what it should answer].',
  },
  {
    place: 'Your browser',
    title: 'Look at it',
    body: 'Controls, the round button at the top, holds every state. Ask for changes in plain words.',
    say: 'Make the empty state friendlier.',
  },
  {
    place: 'Claude Code',
    title: 'Share it',
    body: 'Claude checks the work, pushes it to GitHub and puts it on the client’s address.',
    say: 'Share this with the client.',
  },
  {
    place: 'Shared site',
    title: 'Choose what the client sees',
    body: 'Prototypes start Internal. Turn on a prototype’s switch on the shared site to make it Client-facing.',
  },
  {
    place: 'Client',
    title: 'The client comments',
    body: 'They sign in on their own address and comment on what is client-facing.',
  },
  {
    place: 'Claude Code',
    title: 'Work from the comments',
    body: 'Claude pulls them in, fixes what it can and tells you what needs a decision. Then share again.',
    say: 'What did the client say?',
  },
];

/** A cell of the roles table: yes, no, or a short word that says how. */
export type Can = true | false | string;
export type Ability = { what: string; owner: Can; member: Can; client: Can };

/** What each kind of person can do. The owner is the one studio person who runs the studio. */
export const ROLES: Ability[] = [
  { what: 'Open every client and project', owner: true, member: true, client: 'Their own' },
  { what: 'Comment, reply and resolve', owner: true, member: true, client: true },
  { what: 'See internal comments', owner: true, member: true, client: false },
  { what: 'Build prototypes and share them', owner: true, member: true, client: false },
  { what: 'Choose what a client sees', owner: true, member: true, client: false },
  { what: 'Start a project for a client', owner: true, member: 'Or asks', client: false },
  { what: 'Add and remove a client’s people', owner: true, member: true, client: false },
  { what: 'Add and remove studio people', owner: true, member: false, client: false },
  { what: 'Add a client', owner: true, member: false, client: false },
  { what: 'Run the studio: updates, sign‑in, addresses', owner: true, member: false, client: false },
];

/** The one cell that is not yes or no, said under the table. */
export const ROLES_NOTE =
  'Or asks: when the studio’s repos live on a personal GitHub account, New project sends the owner a request.';

export type Start = { title: string; who: string; steps: string[] };

/** The three things that start from the studio page. */
export const STARTS: Start[] = [
  {
    title: 'A new project',
    who: 'Anyone in the studio',
    steps: [
      'Open the client and press New project.',
      'Name it in the Mac app, or send the prompt to Claude.',
      'It is made and opens on your Mac, or the owner is asked.',
    ],
  },
  {
    title: 'A new client',
    who: 'The owner',
    steps: [
      'Press New client on Clients.',
      'Name the client, their first person and the project in the Mac app, or send the prompt to Claude.',
      'Send the one link you get to the client’s first person.',
    ],
  },
  {
    title: 'A new Mac',
    who: 'Anyone in the studio',
    steps: [
      'Press Work on this on the new Mac.',
      'Check the code matches and press Allow.',
      'Lost the Mac? Remove it from your row in Team.',
    ],
  },
];

export type FlowStep = { title: string; body?: string };

/** A share, from the copy on your Mac to the client's address. */
export const SHARE_FLOW: FlowStep[] = [
  { title: 'Your copy', body: 'Pushed to main. Claude does this.' },
  { title: 'Built on your Mac', body: 'Checked, then built for the client’s address.' },
  { title: 'Sent to the studio', body: 'Nothing changes until every file is up.' },
  { title: 'Live', body: 'Same address. Nobody is signed out.' },
];

/** What to know about a share and what a client gets, one short line each. */
export const SHARE_RULES = [
  'Someone shared newer work? Your share stops, and Claude offers to get theirs first.',
  'A dial or a variant stays internal until you turn on the eye icon beside it. Client view, at the bottom of Controls, shows what the client gets.',
  'Walkthroughs and feature names reach clients too. Keep internal notes out of them.',
  'A comment you start is internal unless you pick Client-facing.',
];

export type Spot = { title: string; where: string; holds: string };

/** The four places Design Hub keeps things. */
export const PLACES: Spot[] = [
  {
    title: 'A project',
    where: 'GitHub',
    holds: 'One repo per project: prototypes and design notes. Your Mac has a copy.',
  },
  { title: 'The studio site', where: 'Vercel', holds: 'Clients, people, comments and every shared build.' },
  {
    title: 'The studio folder',
    where: 'The owner’s Mac',
    holds: 'The studio’s keys. Only the owner needs it.',
  },
  {
    title: 'Design Hub',
    where: 'npm',
    holds: 'The hub, the kit, the commands and Claude’s skills. It updates itself.',
  },
];

/** How a new Design Hub release reaches a project, and how it reaches the studio site. */
export const UPDATE_LANES: { title: string; steps: FlowStep[] }[] = [
  {
    title: 'A project',
    steps: [
      { title: 'A release on npm' },
      { title: 'Your next Claude session installs it' },
      { title: 'Your next share puts it live' },
    ],
  },
  {
    title: 'The studio site',
    steps: [
      { title: 'A release on npm' },
      { title: 'The owner updates the studio' },
      { title: 'Everyone gets it at once' },
    ],
  },
];

/** What to know about updates, one short line each. */
export const UPDATE_RULES = [
  'A project keeps the hub it was shared with until its next share, so a release never changes what a client sees.',
  'Claude says the studio needs updating? Ask the owner.',
];

/** What the owner says to Claude to move the studio to the newest release (../release.ts, which the sidebar's foot shares). */

export type Phrase = { group: string; lines: string[] };

/** Things to say to Claude, by what they are for. */
export const PHRASES: Phrase[] = [
  {
    group: 'Build',
    lines: [
      'Make a prototype of [the feature]. The question is [what it should answer].',
      'Try a version with [the change].',
      'Write the walkthrough for [the feature].',
    ],
  },
  { group: 'Share and review', lines: ['Share this with the client.', 'What did the client say?'] },
  {
    group: 'People',
    lines: ['Add [name] from [client] as a client.', 'A new link for [name].', 'Revoke access for [name].'],
  },
  { group: 'Brand collateral', lines: ['Make a slide deck for [the pitch].', 'Export the posts.'] },
];
