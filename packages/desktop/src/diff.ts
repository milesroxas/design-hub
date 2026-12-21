// A file change as lines to show: what a tool's input says it took out and put in. The agent's
// own input is the diff, so nothing is read from disk.

export type Line = { sign: '+' | '-' | ' '; text: string };
export type FileDiff = { file: string; lines: Line[]; cut: boolean };

/** The most lines one diff shows. */
export const LINES_MOST = 400;

/** The lines two texts share, in order: the longest common run of lines. */
export function lineDiff(before: string, after: string): Line[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  // Past this, a table of every pair is too much work for a row in a chat: show it whole.
  if (a.length * b.length > 250_000) {
    return [
      ...a.map((text) => ({ sign: '-' as const, text })),
      ...b.map((text) => ({ sign: '+' as const, text })),
    ];
  }
  const width = b.length + 1;
  const run = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      run[i * width + j] =
        a[i] === b[j]
          ? run[(i + 1) * width + j + 1] + 1
          : Math.max(run[(i + 1) * width + j], run[i * width + j + 1]);
    }
  }
  const lines: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ sign: ' ', text: a[i] });
      i++;
      j++;
    } else if (run[(i + 1) * width + j] >= run[i * width + j + 1]) {
      lines.push({ sign: '-', text: a[i++] });
    } else {
      lines.push({ sign: '+', text: b[j++] });
    }
  }
  while (i < a.length) lines.push({ sign: '-', text: a[i++] });
  while (j < b.length) lines.push({ sign: '+', text: b[j++] });
  return lines;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The diff a file-changing tool's input holds, or null for any other tool. */
export function diffOf(name: string, input: unknown): FileDiff | null {
  if (typeof input !== 'object' || input === null) return null;
  const given = input as Record<string, unknown>;
  const file = text(given.file_path);
  let lines: Line[];
  if (name === 'Edit') {
    lines = lineDiff(text(given.old_string), text(given.new_string));
  } else if (name === 'MultiEdit' && Array.isArray(given.edits)) {
    lines = given.edits.flatMap((edit, n) => {
      const one = (edit ?? {}) as Record<string, unknown>;
      const part = lineDiff(text(one.old_string), text(one.new_string));
      return n === 0 ? part : [{ sign: ' ' as const, text: '⋯' }, ...part];
    });
  } else if (name === 'Write') {
    lines = lineDiff('', text(given.content));
  } else {
    return null;
  }
  if (!file || lines.length === 0) return null;
  return { file, lines: lines.slice(0, LINES_MOST), cut: lines.length > LINES_MOST };
}

/** How many lines a diff adds and takes out. */
export function tally(lines: Line[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.sign === '+') added++;
    else if (line.sign === '-') removed++;
  }
  return { added, removed };
}
