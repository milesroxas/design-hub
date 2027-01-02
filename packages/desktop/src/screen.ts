// What the app tells Claude of the stage: the artboards as the `canvas` tool answers them,
// what is selected as the turn's note names it, and the dials worth keeping.

import type { Board } from './canvas/layout.ts';
import type { Moved, PageState, Picked } from './contract.ts';
import { CONCEPTS_DIR, conceptFolder, conceptIn } from './contract.ts';

export type Selected = { board: string; concept?: string; picked: Picked };

/** A value as Claude reads it: short, and never a whole object. */
const inWords = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

const movedBy = (moved: readonly Moved[]) => {
  const panels: Record<string, Record<string, unknown>> = {};
  for (const { panel, name, value } of moved) panels[panel] = { ...panels[panel], [name]: value };
  return panels;
};

const pageOf = (state: PageState | undefined) => ({
  variant: state && state.variants.length > 0 ? state.variant : null,
  variants: state?.variants ?? [],
  title: state?.title ?? null,
  dials: state?.dials ?? null,
  moved: movedBy(state?.moved ?? []),
});

/** What a path on the project's hub leads to: a prototype, a milestone's guide, or neither, which is the project. */
export function leadsTo(path: string) {
  const to = new URL(path, 'http://hub');
  const [first = '', second = ''] = to.pathname.split('/').slice(1);
  return {
    slug: first === 'guide' ? null : first || null,
    guide: first === 'guide' && second ? second : null,
    variant: Number(to.searchParams.get('v')) || null,
    concept: conceptIn(to.search),
    at: to.hash,
  };
}

/** A milestone's guide, as the one artboard. */
export const guideBoard = (feature: string, size: { width: number; height: number }) => ({
  prototype: null,
  address: `/guide/${feature}/`,
  viewport: { width: size.width || null, height: size.height || null },
  active: true,
});

/** A prototype's own page beside the chat, as the one artboard. */
export const pageBoard = (
  slug: string,
  variant: number,
  size: { width: number; height: number },
  state: PageState | undefined,
) => ({
  prototype: slug,
  address: state?.url ?? `/${slug}/?v=${variant}`,
  viewport: { width: size.width || null, height: size.height || null },
  active: true,
  ...pageOf(state),
});

/** A presentation in its editor, as the one artboard: its address without what opens the editor. */
export function deckBoard(slug: string, state: PageState | undefined) {
  const url = new URL(state?.url ?? `/${slug}/`, 'http://hub');
  return {
    prototype: slug,
    address: url.pathname + url.hash,
    viewport: { width: 1600, height: 900 },
    active: true,
    ...pageOf(state),
  };
}

/** A concept as the agent reads it: where its files are, so a change goes there and not in the prototype. */
export const conceptSaid = (slug: string, concept: string | undefined) =>
  concept ? { concept, folder: `${CONCEPTS_DIR}/${conceptFolder(slug, concept)}/` } : {};

export const canvasBoard = (slug: string, board: Board, state: PageState | undefined, active: boolean) => ({
  prototype: slug,
  address: state?.url ?? `/${slug}/?v=${board.variant}${board.concept ? `&concept=${board.concept}` : ''}`,
  ...conceptSaid(slug, board.concept),
  viewport: { width: board.width, height: board.window ?? board.height },
  active,
  ...pageOf(state),
});

/** `prototypes/a/index.tsx:42:7` without the column, which no one reads. */
export const lineOf = (src: string) => src.split(':').slice(0, 2).join(':');
/** A path's file and line alone: `index.tsx:42`. */
export const shortLine = (src: string) => lineOf(src).split('/').at(-1) ?? src;

function noteOf(picked: Picked, where: string): string {
  const { src, chain, label, words, rules } = picked;
  const drew = src
    ? `at ${lineOf(src)}`
    : chain[0]
      ? `drawn by a component the project does not own, inside ${lineOf(chain[0])}`
      : 'with no line of the project around it';
  // The strongest rules are last, and they are the ones a change goes in.
  const styled = rules
    .slice(-3)
    .reverse()
    .map((r) => `${r.file}:${r.line} \`${r.selector}\``);
  return [
    `- \`${label}\`${words ? ` “${words}”` : ''} ${drew}`,
    ...(styled.length > 0 ? [`styled by ${styled.join(', ')}`] : []),
    `in ${where}`,
  ].join(', ');
}

/** Each thing's name; those that share one get their words too, so a person can tell them apart. */
function labelsOf(selected: readonly Selected[]): string[] {
  const labels = selected.map(({ picked }) => picked.label);
  return selected.map(({ picked: { label, words } }) =>
    words && labels.indexOf(label) !== labels.lastIndexOf(label) ? `${label} “${words}”` : label,
  );
}

/** What the person works on with nothing selected: a concept, so what they ask for is done in it. */
function conceptNote(slug: string, { concept, width }: Board, title: string) {
  const { folder } = conceptSaid(slug, concept);
  return {
    labels: [title],
    note: `On the canvas, at ${width}px: the concept “${title}” of \`${slug}\`. Its files are in \`${folder}\`, and what is asked goes there.`,
  };
}

/** The turn's note for Claude, and each thing's name for the chat. `title` is the active artboard's concept's. */
export function selectionFor(
  slug: string,
  boards: readonly Board[],
  selected: readonly Selected[],
  active?: Board,
  title?: string,
) {
  if (selected.length === 0 && active?.concept && title) return conceptNote(slug, active, title);
  const lines = selected.map(({ board, picked }) => {
    const on = boards.find((b) => b.id === board);
    return noteOf(
      picked,
      `${slug}${on ? `${on.concept ? ` concept ${on.concept} (\`${conceptSaid(slug, on.concept).folder}\`)` : ''} variant ${on.variant} at ${on.width}px` : ''}`,
    );
  });
  if (lines.length === 0) return null;
  return {
    labels: labelsOf(selected),
    note: `Selected on the canvas (the \`selection\` tool has each whole):\n${lines.join('\n')}`,
  };
}

/** What Claude is asked, to make the dials' values on screen what the prototype opens with. */
export function dialsAsk(slug: string, moved: readonly Moved[]): string {
  const lines = moved.map(
    ({ panel, name, value, initial }) =>
      `- ${panel}, ${name}: \`${inWords(value)}\` (now \`${inWords(initial)}\`)`,
  );
  return `In \`prototypes/${slug}\`, make these dial values the defaults, and change nothing else:\n${lines.join('\n')}`;
}
