// What a person changed by hand and has not kept yet: what each change shows on the page, and
// how it lands in source when it is kept. The app writes a change itself when one exact place
// in the project's files holds it; Claude gets every other as an instruction.

import type { Edit, Picked, Place, Preview, Row, Token } from '../contract.ts';
import { CONCEPTS_DIR } from '../contract.ts';

type Change =
  | { kind: 'style'; row: Row; home: Place | null; to: string }
  | { kind: 'token'; token: Token; to: string }
  | { kind: 'words'; from: string; to: string; fixture: NonNullable<Picked['text']>['fixture'] };

export type Draft = {
  /** The place it changes: a second change there takes the place of the first. */
  key: string;
  /** The artboard it was made on, and its element there. */
  board: string;
  ref: number;
  /** What finds the element again after its page reloads. */
  find: { selector: string; src?: string };
  /** The element, as the person reads it, and where the project wrote it. */
  label: string;
  src: string | null;
  /** The concept it was made in: it changes nothing outside it. */
  concept?: string;
  change: Change;
};

type At = { board: string; concept?: string; picked: Picked };

const at = ({ file, line }: Pick<Place, 'file' | 'line'>) => `${file}:${line}`;
const inConcepts = (file: string) => file.startsWith(`${CONCEPTS_DIR}/`);
/** A file a concept shares with the project is another place for each concept. */
const placeKey = (p: Place, concept?: string) =>
  `${concept && !inConcepts(p.file) ? `${concept}>` : ''}${p.file}:${p.line}:${p.column}`;
const whose = ({ board, concept, picked }: At) => ({
  board,
  ...(concept ? { concept } : {}),
  ref: picked.ref,
  find: { selector: picked.selector, ...(picked.src ? { src: picked.src } : {}) },
  label: picked.label,
  // An element the kit or a library drew has no line of its own: the nearest one around it does.
  src: picked.src ?? picked.chain[0] ?? null,
});

/** Where a style is written: the rule that sets it, or for one no rule sets, the element's own. */
function styleHome(row: Row, home: Place | null): Place | null {
  if (row.from === 'own') return row.rule;
  return row.from === 'none' ? home : null;
}

export function styleDraft(on: At, row: Row, to: string): Draft {
  const place = styleHome(row, on.picked.home);
  const key = place ? placeKey(place, on.concept) : `${on.board}:${on.picked.ref}`;
  return {
    ...whose(on),
    key: `${key}|${row.prop}`,
    change: { kind: 'style', row, home: on.picked.home, to },
  };
}

export const tokenDraft = (on: At, token: Token, to: string): Draft => ({
  ...whose(on),
  key: `${placeKey(token, on.concept)}|${token.name}`,
  change: { kind: 'token', token, to },
});

export function wordsDraft(on: At, from: string, to: string): Draft {
  const fixture = on.picked.text?.fixture ?? null;
  const key = fixture ? `${fixture.file}#${fixture.path.join('/')}` : `${on.board}:${on.picked.ref}|words`;
  return { ...whose(on), key, change: { kind: 'words', from, to, fixture } };
}

const was = ({ change }: Draft) => {
  if (change.kind === 'words') return change.from;
  return change.kind === 'token' ? change.token.value : change.row.value;
};

/** The drafts with one more. One that says what the source says is no change. */
export function withDraft(drafts: readonly Draft[], draft: Draft): Draft[] {
  const at = drafts.findIndex((d) => d.key === draft.key);
  if (draft.change.to === was(draft)) return drafts.filter((_, n) => n !== at);
  return at < 0 ? [...drafts, draft] : drafts.with(at, draft);
}

// --- What the page shows ---

function previewOf({ ref, change }: Draft): Preview {
  if (change.kind === 'words') return { kind: 'words', ref, value: change.to };
  if (change.kind === 'token') {
    const { selector, name } = change.token;
    return { kind: 'rule', match: selector, conditions: [], prop: name, value: change.to, important: false };
  }
  const { rule, prop, from, important } = change.row;
  // A new declaration shows on everything its rule styles, as it will once it is kept.
  if (from === 'none' && change.home)
    return {
      kind: 'rule',
      match: change.home.selector,
      conditions: [],
      prop,
      value: change.to,
      important: false,
    };
  if (from === 'own' && rule)
    return {
      kind: 'rule',
      match: rule.match,
      conditions: rule.conditions,
      prop,
      value: change.to,
      important,
    };
  return { kind: 'element', ref, prop, value: change.to };
}

/** The project's file a change is written in, or null when it is the element's own. */
const fileOf = ({ change }: Draft): string | null => {
  if (change.kind === 'words') return null;
  return change.kind === 'token' ? change.token.file : (styleHome(change.row, change.home)?.file ?? null);
};

/** Whether a rule's change reaches the pages of `concept`, or with none the prototype's own. */
const reaches = (draft: Draft, concept: string | undefined) =>
  draft.concept === concept ||
  (!draft.concept && Boolean(fileOf(draft)) && !fileOf(draft)?.startsWith('prototypes/'));

/** What one artboard shows: a rule's change is every artboard's that has the rule, an element's its own. */
export const previewsFor = (board: string, drafts: readonly Draft[], concept?: string): Preview[] =>
  drafts
    .map((draft) => ({ draft, preview: previewOf(draft) }))
    .filter(({ draft, preview }) =>
      preview.kind === 'rule' ? reaches(draft, concept) : draft.board === board,
    )
    .map(({ preview }) => preview);

// --- How it is kept ---

const quoted = (words: string) => `“${words.length > 60 ? `${words.slice(0, 59)}…` : words}”`;

/** What a change is, for the person: what changes, from what to what, and where it is written. */
export type Said = {
  name: string;
  from: string;
  to: string;
  /** The file and line, or null when Claude finds the place. */
  where: string | null;
};

export function saidOf({ change }: Draft): Said {
  if (change.kind === 'words')
    return {
      name: 'Words',
      from: quoted(change.from),
      to: quoted(change.to),
      where: change.fixture && `${change.fixture.file}, ${change.fixture.path.join('.')}`,
    };
  if (change.kind === 'token') {
    const { name, value } = change.token;
    return { name, from: value, to: change.to, where: `${at(change.token)} ${change.token.selector}` };
  }
  const { row } = change;
  const place = styleHome(row, change.home);
  return {
    name: row.prop === row.field.prop ? row.field.label : row.prop,
    from: row.value ?? 'not set',
    to: change.to,
    where: place && `${at(place)} ${place.selector}`,
  };
}

/** The exact write a change is, or null when it has none. */
function editOf(draft: Draft): Edit | null {
  const { change, concept } = draft;
  const at = fileOf(draft);
  // What the concept shares with the project is not its to change: Claude sets it in the concept alone.
  if (concept && at && !inConcepts(at)) return null;
  if (change.kind === 'words')
    return change.fixture && { kind: 'fixture', ...change.fixture, from: change.from, to: change.to };
  const place = change.kind === 'token' ? change.token : styleHome(change.row, change.home);
  if (!place) return null;
  const { file, line, column, selector } = place;
  const [prop, from] =
    change.kind === 'token' ? [change.token.name, change.token.value] : [change.row.prop, change.row.value];
  return { kind: 'css', file, line, column, selector, prop, from, to: change.to };
}

/** A change as one exact instruction for Claude. */
function instruction(draft: Draft): string {
  const { concept } = draft;
  const said = told(draft);
  return concept
    ? `${said} Only in the concept \`${concept}\`: write it in the concept's own folder under \`${CONCEPTS_DIR}/\`, and leave the prototype and \`kit/\` as they are.`
    : said;
}

function told({ label, src, change }: Draft): string {
  const where = src ? `In \`${src}\`, on` : 'On';
  if (change.kind === 'words')
    return `${where} \`${label}\`, change the words “${change.from}” to “${change.to}”.`;
  if (change.kind === 'token') return `Set \`${change.token.name}\` to \`${change.to}\`.`;
  const { row } = change;
  const now = {
    own: '',
    none: ' No rule of the project names this element yet.',
    inline: ` It is set in the element's own \`style\` now, to \`${row.value}\`.`,
    kit: ` \`${row.rule?.selector}\` in \`${row.rule?.file}\` sets it now, to \`${row.value}\`; the project does not own that file, so override it.`,
  }[row.from];
  return `${where} \`${label}\`, set \`${row.prop}\` to \`${change.to}\`.${now}`;
}

/** Keeping the drafts: the edits the app writes, each as a line for the chat, and what Claude is asked. */
export function keepPlan(drafts: readonly Draft[]): { edits: Edit[]; said: string[]; ask: string | null } {
  const plan = drafts.map((draft) => ({ draft, edit: editOf(draft) }));
  const written = plan.flatMap(({ draft, edit }) => (edit ? [{ draft, edit }] : []));
  const asked = plan.filter((p) => !p.edit).map((p) => instruction(p.draft));
  return {
    edits: written.map((w) => w.edit),
    said: written.map(({ draft }) => {
      const { name, from, to, where } = saidOf(draft);
      return `${name} ${from} to ${to} in ${where}`;
    }),
    ask: asked.length > 0 ? asked.join('\n') : null,
  };
}
