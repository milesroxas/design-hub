// What a studio page asks for that the app does itself, with no Claude: which steps it takes
// (src-tauri/crates/core/src/steps.rs), in what order, and where it ends.

import { askText, isStudioClient, type Request, slugOf } from './contract.ts';

export type Track = 'product' | 'website' | 'brand';
/** What the person says before it starts. `into` is the folder a new project goes in, null for the usual one. */
export type Given = {
  name: string;
  tracks: Track[];
  into: string | null;
  /** For a new client: its name, its first person, and its address when it is not its name. */
  client: string;
  person: string;
  address: string;
};

export type Step =
  | { step: 'work'; client: string; project: string }
  | { step: 'new'; client: string; name: string | null; request: string | null }
  | { step: 'setup'; client: string; project: string; tracks: Track[]; into: string | null }
  | { step: 'access' }
  | { step: 'sign-in'; wait: boolean }
  | { step: 'client'; client: string; name: string; person: string; host: string };
/** The one JSON object a step's command answers. */
export type Answer = Record<string, unknown>;
export type Stopped = { error: string; fix: string | null; records?: string[] };

const DOES = ['work', 'new-project', 'create-project', 'new-client'] as const;
/** An ask the app does itself. Any other goes to Claude. */
export type Doable =
  | Extract<Request, { do: 'work' | 'new-project' | 'create-project' }>
  | { do: 'new-client'; studio: string };
export const doable = (ask: Request): ask is Doable => (DOES as readonly string[]).includes(ask.do);

/** Where it ended: a project to open, or why it stopped, with the project when there is one to open anyway. */
export type End =
  | { end: 'open'; folder: string }
  /** Done, with something to tell first. */
  | { end: 'told'; says: string; folder: string | null }
  /** `records` are DNS records the person adds before another try. */
  | { end: 'stopped'; says: string; fix: string | null; folder: string | null; records: string[] };

type Run = (step: Step) => Promise<Answer>;
type Say = (words: string) => void;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const isStopped = (why: unknown): why is Stopped =>
  typeof why === 'object' && why !== null && typeof (why as Stopped).error === 'string';

function stop(why: unknown, folder: string | null = null): End {
  const {
    error,
    fix,
    records = [],
  } = isStopped(why) ? why : { error: typeof why === 'string' ? why : 'That did not work.', fix: null };
  return { end: 'stopped', says: error, fix, folder, records };
}

async function work(ask: Extract<Doable, { do: 'work' }>, run: Run, say: Say): Promise<End> {
  say(`Getting ${ask.project} from GitHub`);
  const done = await run({ step: 'work', client: ask.client, project: ask.project });
  const folder = text(done.folder);
  if (done.state === 'not_updated')
    return stop(
      { error: `It is on this Mac, but not the latest. ${text(done.why)}`, fix: text(done.next) },
      folder,
    );
  if (done.linked === false)
    return stop(
      { error: 'It is on this Mac, but its folder is not linked to the studio yet.', fix: text(done.next) },
      folder,
    );
  return { end: 'open', folder };
}

/** The access the studio waits for, given. The project is there either way. */
async function access(run: Run, folder: string): Promise<End> {
  try {
    const { failed } = await run({ step: 'access' });
    if (!Array.isArray(failed) || failed.length === 0) return { end: 'open', folder };
    const first = failed[0] as Answer;
    return stop(
      {
        error: `The project is ready, but GitHub refused this: ${text(first.change)}.`,
        fix: text(first.fix),
      },
      folder,
    );
  } catch (why) {
    return stop(why, folder);
  }
}

/** Whom a project is for, and the request it answers when there is one. */
type For = { client: string; request: string | null };

async function create({ client, request }: For, given: Given, run: Run, say: Say): Promise<End> {
  say('Making the project and its repo');
  const made = await run({
    step: 'new',
    client,
    name: request ? null : given.name.trim(),
    request,
  });
  const { slug, name } = (made.project ?? {}) as Answer;
  if (made.state === 'requested')
    return {
      end: 'told',
      folder: null,
      says: `You cannot make projects in this studio, so its owner was asked for ${text(name)}. It is on the studio page, and nothing was made yet.`,
    };
  say('Making its folder on this Mac. This can take a minute');
  const { tracks, into } = given;
  const { folder } = await run({ step: 'setup', client, project: text(slug), tracks, into });
  if (!Array.isArray(made.waiting) || made.waiting.length === 0) return { end: 'open', folder: text(folder) };
  say('Giving the studio’s people access to the repo');
  return access(run, text(folder));
}

/** The new client's short name and the first part of its address. */
export const clientOf = (given: Given) => {
  const client = slugOf(given.client);
  return { client, host: given.address.trim().toLowerCase() || client };
};

async function signIn(run: Run, say: Say) {
  say('Checking this Mac’s Vercel sign-in');
  const { signedIn, code } = await run({ step: 'sign-in', wait: false });
  if (signedIn === true) return;
  say(`Approve the Vercel sign-in in your browser${text(code) && `. Its code is ${text(code)}`}`);
  await run({ step: 'sign-in', wait: true });
}

/** The client, its first person's link on the clipboard, then its first project. */
async function newClient(given: Given, run: Run, say: Say): Promise<End> {
  const { client, host } = clientOf(given);
  const [name, person] = [given.client.trim(), given.person.trim()];
  await signIn(run, say);
  say(`Adding ${name} and its address. This can take a few minutes`);
  const { copied } = await run({ step: 'client', client, name, person, host });
  const added =
    copied === true
      ? `${name} is added. ${person}’s sign-in link is on your clipboard: paste it into a message to them, and do not open it. It works once.`
      : `${name} is added. Make ${person} a sign-in link under People on the client’s page.`;
  const end = await attempt(() => create({ client, request: null }, given, run, say));
  if (end.end === 'stopped') return { ...end, says: `${added} Then the project stopped: ${end.says}` };
  return {
    end: 'told',
    says: `${added} Their address is empty until you share something.`,
    folder: end.folder,
  };
}

async function attempt(does: () => Promise<End>): Promise<End> {
  try {
    return await does();
  } catch (why) {
    return stop(why);
  }
}

/** Steps that make something once: another try after a stop does not ask for them again. */
const ONCE: readonly Step['step'][] = ['client', 'new'];

/** `run`, with what a try before it already made remembered. */
export function remembering(run: Run): Run {
  const made = new Map<string, Answer>();
  return async (step) => {
    const key = JSON.stringify(step);
    const answer = made.get(key) ?? (await run(step));
    if (ONCE.includes(step.step)) made.set(key, answer);
    return answer;
  };
}

function start(ask: Doable, given: Given, run: Run, say: Say): Promise<End> {
  switch (ask.do) {
    case 'work':
      return work(ask, run, say);
    case 'new-client':
      return newClient(given, run, say);
    case 'new-project':
      return create({ client: ask.client, request: null }, given, run, say);
    case 'create-project':
      return create(ask, given, run, say);
  }
}

/** Whether the person said all it needs. */
export function ready(ask: Doable, given: Given): boolean {
  if (ask.do === 'work') return true;
  const named = ask.do === 'create-project' || given.name.trim() !== '';
  const client =
    ask.do !== 'new-client' || (given.person.trim() !== '' && isStudioClient(clientOf(given).client));
  return named && client && given.tracks.length > 0;
}

/** Do what was asked, to its end. It never throws. */
export async function doSteps(ask: Doable, given: Given, run: Run, say: Say): Promise<End> {
  return attempt(() => start(ask, given, run, say));
}

/** The same ask in words for Claude: with what the person said already, and where the app stopped. */
export function askWords(ask: Doable, given: Given, end: End | null): string {
  const said = [
    given.client.trim() ? `The client’s name: ${given.client.trim()}` : '',
    given.person.trim() ? `Its first person: ${given.person.trim()}` : '',
    given.address.trim() ? `Its address starts with: ${given.address.trim()}` : '',
    given.name.trim() ? `The project’s name: ${given.name.trim()}` : '',
    given.tracks.length ? `What it is: ${given.tracks.join(', ')}` : '',
    given.into ? `Its folder goes in: ${given.into}` : '',
  ];
  const stood =
    end?.end === 'stopped'
      ? [
          `The Design Hub app started this itself and stopped: ${end.says}`,
          ...end.records.map((r) => `DNS record: ${r}`),
          end.fix ? `What it says to do: ${end.fix}` : '',
          end.folder ? `The project’s folder: ${end.folder}` : '',
        ]
      : [];
  return [askText(ask), said.filter(Boolean).join('\n'), stood.filter(Boolean).join('\n')]
    .filter(Boolean)
    .join('\n\n');
}
