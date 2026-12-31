// What a studio page asks for that the app does itself, with no Claude: which steps it takes
// (src-tauri/crates/core/src/steps.rs), in what order, and where it ends.

import { askText, type Request } from './contract.ts';

export type Track = 'product' | 'website' | 'brand';
/** What the person says before it starts. `into` is the folder a new project goes in, null for the usual one. */
export type Given = { name: string; tracks: Track[]; into: string | null };

export type Step =
  | { step: 'work'; client: string; project: string }
  | { step: 'new'; client: string; name: string | null; request: string | null }
  | { step: 'setup'; client: string; project: string; tracks: Track[]; into: string | null }
  | { step: 'access' };
/** The one JSON object a step's command answers. */
export type Answer = Record<string, unknown>;
export type Stopped = { error: string; fix: string | null };

const DOES = ['work', 'new-project', 'create-project'] as const;
/** An ask the app does itself. Any other goes to Claude. */
export type Doable = Extract<Request, { do: (typeof DOES)[number] }>;
export const doable = (ask: Request): ask is Doable => (DOES as readonly string[]).includes(ask.do);

/** Where it ended: a project to open, or why it stopped, with the project when there is one to open anyway. */
export type End =
  | { end: 'open'; folder: string }
  | { end: 'asked'; says: string }
  | { end: 'stopped'; says: string; fix: string | null; folder: string | null };

type Run = (step: Step) => Promise<Answer>;
type Say = (words: string) => void;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const isStopped = (why: unknown): why is Stopped =>
  typeof why === 'object' && why !== null && typeof (why as Stopped).error === 'string';

function stop(why: unknown, folder: string | null = null): End {
  if (isStopped(why)) return { end: 'stopped', says: why.error, fix: why.fix, folder };
  return { end: 'stopped', says: typeof why === 'string' ? why : 'That did not work.', fix: null, folder };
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

async function create(ask: Exclude<Doable, { do: 'work' }>, given: Given, run: Run, say: Say): Promise<End> {
  const { client } = ask;
  say('Making the project and its repo');
  const made = await run({
    step: 'new',
    client,
    name: ask.do === 'new-project' ? given.name.trim() : null,
    request: ask.do === 'create-project' ? ask.request : null,
  });
  const { slug, name } = (made.project ?? {}) as Answer;
  if (made.state === 'requested')
    return {
      end: 'asked',
      says: `You cannot make projects in this studio, so its owner was asked for ${text(name)}. It is on the studio page, and nothing was made yet.`,
    };
  say('Making its folder on this Mac. This can take a minute');
  const { tracks, into } = given;
  const { folder } = await run({ step: 'setup', client, project: text(slug), tracks, into });
  if (!Array.isArray(made.waiting) || made.waiting.length === 0) return { end: 'open', folder: text(folder) };
  say('Giving the studio’s people access to the repo');
  return access(run, text(folder));
}

/** Do what was asked, to its end. It never throws. */
export async function doSteps(ask: Doable, given: Given, run: Run, say: Say): Promise<End> {
  try {
    return await (ask.do === 'work' ? work(ask, run, say) : create(ask, given, run, say));
  } catch (why) {
    return stop(why);
  }
}

/** The same ask in words for Claude: with what the person said already, and where the app stopped. */
export function askWords(ask: Doable, given: Given, end: End | null): string {
  const said = [
    ask.do === 'new-project' && given.name.trim() ? `Its name: ${given.name.trim()}` : '',
    given.tracks.length ? `What it is: ${given.tracks.join(', ')}` : '',
    given.into ? `Its folder goes in: ${given.into}` : '',
  ];
  const stood =
    end?.end === 'stopped'
      ? [
          `The Design Hub app started this itself and stopped: ${end.says}`,
          end.fix ? `What it says to do: ${end.fix}` : '',
          end.folder ? `The project’s folder: ${end.folder}` : '',
        ]
      : [];
  return [askText(ask), said.filter(Boolean).join('\n'), stood.filter(Boolean).join('\n')]
    .filter(Boolean)
    .join('\n\n');
}
