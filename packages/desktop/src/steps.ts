// What a studio page asks for that the app does itself, with no Claude: which steps it takes
// (src-tauri/crates/core/src/steps.rs), in what order, and where it ends.

import { askText, emailOf, isStudioClient, type Request, slugOf } from './contract.ts';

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
  /** For email sign-in: who mail is from, the file that holds the Resend key, and where the test mail goes. */
  sender: string;
  from: string;
  keyFile: string | null;
  test: string;
};

export type Step =
  | { step: 'work'; client: string; project: string }
  | { step: 'new'; client: string; name: string | null; request: string | null }
  | { step: 'setup'; client: string; project: string; tracks: Track[]; into: string | null }
  | { step: 'access' }
  | { step: 'sign-in'; wait: boolean }
  | { step: 'client'; client: string; name: string; person: string; host: string }
  | { step: 'finish'; client: string; person: string }
  | { step: 'internal' | 'update' }
  | { step: 'email'; from: string; test: string; key: string | null };
/** The one JSON object a step's command answers. */
export type Answer = Record<string, unknown>;
export type Stopped = { error: string; fix: string | null; records?: string[] };

/** An ask the app does itself. Any other goes to Claude: design work, and the studio's name and logo, which its Settings has. */
export type Doable =
  | Extract<Request, { client: string } | { do: 'update' }>
  | { do: 'new-client' | 'internal' | 'finish-internal' | 'email' | 'github'; studio: string };
export const doable = (ask: Request): ask is Doable => ask.do !== 'first' && ask.do !== 'brand';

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
      {
        error: `The project is on this Mac, but it couldn’t be updated. ${text(done.why)}`,
        fix: text(done.next),
      },
      folder,
    );
  if (done.linked === false)
    return stop(
      {
        error: 'The project is on this Mac, but it isn’t connected to the studio yet.',
        fix: text(done.next),
      },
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
        error: `The project is ready, but GitHub didn’t allow this change: ${text(first.change)}.`,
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
  say('Creating the project');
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
      says: `You can’t create projects in this studio, so its owner got a request for ${text(name)}. Nothing has been created yet. You can see the request on the studio page.`,
    };
  say('Creating its folder on this Mac. This can take a minute');
  const { tracks, into } = given;
  const { folder } = await run({ step: 'setup', client, project: text(slug), tracks, into });
  if (!Array.isArray(made.waiting) || made.waiting.length === 0) return { end: 'open', folder: text(folder) };
  say('Changing who has access on GitHub');
  return access(run, text(folder));
}

/** The new client's short name and the first part of its address. */
export const clientOf = (given: Given) => {
  const client = slugOf(given.client);
  return { client, host: given.address.trim().toLowerCase() || client };
};

/** What to do with the link a step put on the clipboard, or how to get one when it could not. */
const linkOf = (copied: unknown, person: string) =>
  copied === true
    ? `${person}’s sign-in link is copied. Paste it into a message to them. Don’t open it yourself, because it only works once.`
    : `To get ${person} a sign-in link, open People on the client’s page.`;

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
  say(`Adding ${name} and their web address. This can take a few minutes`);
  const { copied } = await run({ step: 'client', client, name, person, host });
  const added = `${name} is added. ${linkOf(copied, person)}`;
  const end = await attempt(() => create({ client, request: null }, given, run, say));
  if (end.end === 'stopped')
    return { ...end, says: `${added} But their first project couldn’t be finished: ${end.says}` };
  return {
    end: 'told',
    says: `${added} Their page stays empty until you share something.`,
    folder: end.folder,
  };
}

const told = (says: string): End => ({ end: 'told', says, folder: null });

async function finishClient(client: string, given: Given, run: Run, say: Say): Promise<End> {
  const person = given.person.trim();
  await signIn(run, say);
  say('Checking their web address. This can take a few minutes');
  const done = await run({ step: 'finish', client, person });
  const name = text((done.client as Answer | undefined)?.name) || client;
  return told(`${name} is added. ${linkOf(done.copied, person)}`);
}

async function internal(run: Run, say: Say): Promise<End> {
  await signIn(run, say);
  say('Setting up the space for internal projects. This can take a few minutes');
  await run({ step: 'internal' });
  return told('The space for internal projects is ready. Open it from the studio page.');
}

/** An invite GitHub sent is not access yet. */
const changed = ({ change, state }: Answer) =>
  state === 'invited' || state === 'open'
    ? `${text(change)}, once they accept GitHub’s invite`
    : text(change);

async function github(run: Run, say: Say): Promise<End> {
  say('Changing who has access on GitHub');
  const { done, failed } = await run({ step: 'access' });
  const [all, refused] = [done, failed].map((list) => (Array.isArray(list) ? (list as Answer[]) : []));
  const made = all.map(changed).join('. ');
  if (refused.length)
    return stop({
      error: `GitHub didn’t allow this change: ${text(refused[0].change)}.${made && ` These changes are done: ${made}.`}`,
      fix: text(refused[0].fix),
    });
  return told(made ? `Done. ${made}.` : 'No GitHub access changes were waiting.');
}

async function update(run: Run, say: Say): Promise<End> {
  await signIn(run, say);
  say('Updating the studio. This can take several minutes');
  const done = await run({ step: 'update' });
  const now = `The studio is on Design Hub ${text(done.package)}.`;
  // The deploy is done whatever these say; each that waits says what on.
  const waits = [done.studioHost, done.owner, done.macDoor].find(
    (part) => (part as Answer | undefined)?.state === 'waiting',
  ) as Answer | undefined;
  if (waits)
    return stop({
      error: `${now} One thing is left: ${text(waits.error)}`,
      fix: text(waits.fix),
      records: waits.record ? [text(waits.record)] : [],
    });
  const link =
    done.copied === true ? ' Your own sign-in link is on your clipboard: open it in your browser.' : '';
  return told(`${now} Reload the studio page to see it.${link}`);
}

/** The address mail is from when none was typed. */
export const senderOf = (studio: string, given: Given) =>
  given.from.trim() || `signin@mail.${studio.replace(/^studio\./, '')}`;

async function email(studio: string, given: Given, run: Run, say: Say): Promise<End> {
  await signIn(run, say);
  say('Turning on email sign-in. This can take several minutes');
  const from = `${given.sender.trim()} <${senderOf(studio, given)}>`;
  await run({ step: 'email', from, test: given.test.trim(), key: given.keyFile });
  return told(
    `Email sign-in is on. A test email went to ${given.test.trim()}.${given.keyFile ? ' You can delete the key file now.' : ''}`,
  );
}

async function attempt(does: () => Promise<End>): Promise<End> {
  try {
    return await does();
  } catch (why) {
    return stop(why);
  }
}

/** Steps that make something once: another try after a stop does not ask for them again. */
const ONCE: readonly Step['step'][] = ['client', 'finish', 'new'];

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
    case 'finish-client':
      return finishClient(ask.client, given, run, say);
    case 'internal':
    case 'finish-internal':
      return internal(run, say);
    case 'github':
      return github(run, say);
    case 'update':
      return update(run, say);
    case 'email':
      return email(ask.studio, given, run, say);
  }
}

/** Whether the person said all it needs. */
export function ready(ask: Doable, given: Given): boolean {
  const [named, person, kind] = [
    given.name.trim() !== '',
    given.person.trim() !== '',
    given.tracks.length > 0,
  ];
  switch (ask.do) {
    case 'new-client':
      return named && person && kind && isStudioClient(clientOf(given).client);
    case 'new-project':
      return named && kind;
    case 'create-project':
      return kind;
    case 'finish-client':
      return person;
    case 'email':
      return (
        given.sender.trim() !== '' &&
        [senderOf(ask.studio, given), given.test].every((a) => emailOf(a) !== null)
      );
    default:
      return true;
  }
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
    given.sender.trim() ? `Mail is from: ${given.sender.trim()} ${given.from.trim()}`.trim() : '',
    given.keyFile ? `The file that holds the Resend key, which you must not read: ${given.keyFile}` : '',
    given.test.trim() ? `The test mail goes to: ${given.test.trim()}` : '',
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
