// What the studio page's Guide says: how Design Hub fits together, a day of
// work, what each kind of person can do, and how updates reach everyone. Kept
// apart from the view (Guide.tsx) so the words are read and tested in one
// place. Every line is true of the shipped product: a rule the code changes
// is changed here too. It holds no secret, only the studio's own address.

/** The studio's own host and a client's, as the Guide writes them: from `studio.<apex>`, else an example. */
export function hostsOf(host: string): { studio: string; client: string } {
  const apex = host.startsWith('studio.') ? host.slice('studio.'.length) : 'example.com';
  return { studio: host.startsWith('studio.') ? host : `studio.${apex}`, client: `acme.${apex}` };
}

/** The Guide's sections, in reading order: each is a jump at the top and a heading below. */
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
    body: 'Open the project under its client and press Work on this. It copies a prompt.',
  },
  {
    place: 'Claude Code',
    title: 'Paste it into Claude',
    body: 'The first time, Claude joins this Mac to the studio: check that the code on the page matches and press Allow. Claude then gets the latest copy, starts it and opens its Prototypes page.',
  },
  {
    place: 'Claude Code',
    title: 'Ask for the work',
    body: 'Name the feature and the question it should answer. Claude builds the prototype and its states.',
    say: 'Make a prototype of the checkout. The question is whether one page or three steps feels faster.',
  },
  {
    place: 'Your browser',
    title: 'Look at it on your Mac',
    body: 'Open it from the Prototypes page. Controls, the round button at the top, holds every state Claude built. Ask for changes in plain words.',
    say: 'Make the empty state friendlier.',
  },
  {
    place: 'Claude Code',
    title: 'Share it',
    body: 'Claude checks the work, saves and pushes it to the project’s repo, and puts it on the client’s address.',
    say: 'Share this with the client.',
  },
  {
    place: 'Shared site',
    title: 'Choose what the client sees',
    body: 'Every prototype starts Internal. On the shared site, open its milestone and turn on its switch to make it Client-facing. The eye beside a dial shares that dial.',
  },
  {
    place: 'Client',
    title: 'The client reviews',
    body: 'They sign in on their own address, open what is client-facing and leave comments on the page.',
  },
  {
    place: 'Claude Code',
    title: 'Work from the comments',
    body: 'Claude pulls the comments into the project, acts on each one, resolves what it handled and lists what needs you. Then share again.',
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
  { what: 'Run the studio: updates, sign\u2011in, addresses', owner: true, member: false, client: false },
];

/** What a member reads under the table, about the one cell that is not yes or no. */
export const ROLES_NOTE =
  'Or asks: when the studio keeps its repos on a personal GitHub account, New project sends the owner a request. The owner presses Start on it, and the project appears for everyone.';

export type Start = { title: string; who: string; steps: string[] };

/** The three things that start from the studio page. */
export const STARTS: Start[] = [
  {
    title: 'A new project',
    who: 'Anyone in the studio',
    steps: [
      'Open the client and press New project. It copies a prompt.',
      'Paste it into Claude and give the project a name.',
      'Claude makes its repo and the project, or asks the owner for it.',
    ],
  },
  {
    title: 'A new client',
    who: 'The owner',
    steps: [
      'Press New client at the top of Clients. It copies a prompt.',
      'Paste it into Claude. Claude asks for the names, then the rest as choices.',
      'Claude adds the client’s address, makes the first project, shares it and gives you one link for the client’s first person.',
    ],
  },
  {
    title: 'A new Mac',
    who: 'Anyone in the studio',
    steps: [
      'It happens on your first Work on this, on that Mac.',
      'Claude shows a code and a page opens. Check the code matches and press Allow.',
      'The Mac is listed on your row in Team. Remove it there if it is lost: nothing else changes.',
    ],
  },
];

/** A share, from the copy on your Mac to the client's address. */
export const SHARE_FLOW = [
  { title: 'Your copy', body: 'Saved and pushed to the project’s main branch. Claude does this.' },
  { title: 'Built on your Mac', body: 'Checked first, then built for the client’s address.' },
  { title: 'Sent to the studio', body: 'Every file goes up. Nothing changes until all of them are there.' },
  { title: 'Live', body: 'The same address shows the new work. Everyone stays signed in.' },
];

/** What to know about a share and what a client gets, one line each. */
export const SHARE_RULES = [
  'If someone shared newer work, your share stops and Claude offers to get it first. Nobody’s work is dropped without a yes that names whose it is.',
  'A dial or a variant stays internal until you share it with its eye. Client view, at the bottom of Controls, shows the page as a client gets it.',
  'Every walkthrough and every feature’s name reaches everyone signed in, clients too. Write nothing internal there.',
  'A comment thread you start is internal unless you pick Client-facing. A thread a client starts is client-facing.',
];

export type Place4 = { title: string; where: string; holds: string; who: string };

/** The four places Design Hub keeps things, and who touches each. */
export const PLACES: Place4[] = [
  {
    title: 'A project',
    where: 'GitHub, one repo each',
    holds: 'Prototypes, kit materials and design notes. Your Mac holds a copy; Claude pulls and pushes it.',
    who: 'Everyone in the studio',
  },
  {
    title: 'The studio site',
    where: 'Vercel',
    holds: 'Every client’s address, its people and comments, and each project’s shared builds.',
    who: 'Everyone, through the browser',
  },
  {
    title: 'The studio folder',
    where: 'The owner’s Mac',
    holds: 'The studio’s keys. It deploys the studio site. Nobody else needs it.',
    who: 'The owner',
  },
  {
    title: 'Design Hub',
    where: 'npm',
    holds:
      'The hub, the kit, the commands and Claude’s skills. Every project and the studio site install it.',
    who: 'Nobody: it updates itself',
  },
];

/** How a new Design Hub release reaches a project, and how it reaches the studio site. */
export const UPDATE_LANES = [
  {
    title: 'A project',
    steps: [
      { title: 'A new release', body: 'Design Hub is published to npm.' },
      { title: 'Next Claude session', body: 'Opening Claude in the project updates it, with its skills.' },
      { title: 'Next share', body: 'The client’s address gets the new hub with that share.' },
    ],
  },
  {
    title: 'The studio site',
    steps: [
      { title: 'A new release', body: 'Design Hub is published to npm.' },
      { title: 'The owner updates the studio', body: 'One prompt to Claude on the owner’s Mac.' },
      { title: 'Everyone at once', body: 'The studio page, sign-in and every client’s hub list.' },
    ],
  },
];

/** What to know about updates, one line each. */
export const UPDATE_RULES = [
  'A project keeps the hub it was shared with until someone shares it again. A client never sees a design change because of a release.',
  'When a release needs a newer studio, Claude on your Mac says the studio needs updating and names the owner. Ask them.',
  'To update the studio, the owner says to Claude: “Move my studio to the newest Design Hub.”',
];

export type Phrase = { group: string; lines: string[] };

/** Things to say to Claude, by what they are for. */
export const PHRASES: Phrase[] = [
  {
    group: 'Build',
    lines: [
      'Make a prototype of the checkout. The question is whether one page or three steps feels faster.',
      'Try a version with the summary on the left.',
      'Write the walkthrough for checkout.',
    ],
  },
  {
    group: 'Share and review',
    lines: ['Share this with the client.', 'What did the client say?'],
  },
  {
    group: 'People',
    lines: ['Add Dana from Acme as a client.', 'A new link for Dana.', 'Revoke Dana’s access.'],
  },
  {
    group: 'Brand collateral',
    lines: ['Make a five-slide deck for the pitch.', 'Export the posts.'],
  },
];
