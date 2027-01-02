// What opens by the words of a rich text field: the menu "/" opens, and the bar over highlighted words.
import { type Editor, useEditorState } from '@tiptap/react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../Icon';
import { Button } from '../ui/Button';

type Chain = ReturnType<Editor['chain']>;
type LineKind = {
  label: string;
  /** What to type to get the same without the menu. */
  hint: string;
  mark: ReactNode;
  is: [string, { level: number }?];
  run: (chain: Chain) => Chain;
};

const heading = (level: 1 | 2 | 3): LineKind => ({
  label: `Heading ${level}`,
  hint: '#'.repeat(level),
  mark: `H${level}`,
  is: ['heading', { level }],
  run: (c) => c.setNode('heading', { level }),
});
const LINES: LineKind[] = [
  heading(1),
  heading(2),
  heading(3),
  {
    label: 'Bulleted list',
    hint: '-',
    mark: <Icon name="list" size={16} />,
    is: ['bulletList'],
    run: (c) => c.toggleBulletList(),
  },
  {
    label: 'Numbered list',
    hint: '1.',
    mark: <Icon name="list-numbered" size={16} />,
    is: ['orderedList'],
    run: (c) => c.toggleOrderedList(),
  },
];
const MARKS: { label: string; mark: string; icon: IconName }[] = [
  { label: 'Bold', mark: 'bold', icon: 'bold' },
  { label: 'Italic', mark: 'italic', icon: 'italic' },
  { label: 'Code', mark: 'code', icon: 'code' },
];

/** Between what opens and the words it is about, and between it and the window's edge. */
const GAP = 6;
const EDGE = 8;
type Words = { from: number; to: number };

/** Keeps what opens by these words, over or under them, on the other side when it has no room there. */
function useByWords(editor: Editor, { from, to }: Words, side: 'over' | 'under') {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.showPopover(), []);
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current;
      if (!el) return;
      const first = editor.view.coordsAtPos(from, 1);
      const end = editor.view.coordsAtPos(to, -1).bottom;
      const over = first.top - GAP - el.offsetHeight;
      const under = end + GAP;
      const fits = side === 'over' ? over >= EDGE : under + el.offsetHeight > innerHeight - EDGE;
      el.style.top = `${Math.max(EDGE, fits ? over : under)}px`;
      el.style.left = `${Math.max(EDGE, Math.min(first.left - GAP, innerWidth - EDGE - el.offsetWidth))}px`;
    };
    place();
    document.addEventListener('scroll', place, true);
    return () => document.removeEventListener('scroll', place, true);
  });
  return box;
}

/** Keys pressed in the words go to `take` first; it answers whether it took one. */
function useKeysFirst(editor: Editor, take: (key: string) => boolean) {
  const now = useRef(take);
  now.current = take;
  useEffect(() => {
    const words = editor.view.dom;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !now.current(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    words.addEventListener('keydown', onKey, true);
    return () => words.removeEventListener('keydown', onKey, true);
  }, [editor]);
}

/** The words after a `/` before the caret, when it starts the line or follows a space, and where it is. */
function slashAt({ state, isFocused }: Editor) {
  const { empty, head, $from } = state.selection;
  if (!empty || !isFocused) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
  const query = /(?:^|\s)\/([\w ]{0,24})$/.exec(before)?.[1];
  return query === undefined ? null : { from: head - query.length - 1, to: head, query };
}
const linesFor = (query: string) => LINES.filter((l) => l.label.toLowerCase().includes(query.toLowerCase()));

export function InsertMenu({ editor }: { editor: Editor }) {
  const at = useEditorState({ editor, selector: ({ editor }) => slashAt(editor) });
  const [shut, setShut] = useState(false);
  const [picked, setPicked] = useState(0);
  const from = at?.from;
  const query = at?.query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another "/" opens it again
  useEffect(() => setShut(false), [from]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words, other rows
  useEffect(() => setPicked(0), [query]);
  const lines = at && !shut ? linesFor(at.query) : [];

  const pick = (line: LineKind | undefined) => {
    if (at && line) line.run(editor.chain().focus().deleteRange(at).clearNodes()).run();
  };
  useKeysFirst(editor, (key) => {
    if (!lines.length) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[key];
    if (step) setPicked((picked + step + lines.length) % lines.length);
    else if (key === 'Enter' || key === 'Tab') pick(lines[picked]);
    else if (key === 'Escape') setShut(true);
    else return false;
    return true;
  });
  return at && lines.length ? (
    <Rows editor={editor} at={at} lines={lines} picked={picked} onPoint={setPicked} onPick={pick} />
  ) : null;
}

type RowsProps = {
  editor: Editor;
  at: Words;
  lines: LineKind[];
  picked: number;
  onPoint: (n: number) => void;
  onPick: (line: LineKind) => void;
};
function Rows({ editor, at, lines, picked, onPoint, onPick }: RowsProps) {
  const id = useId();
  const box = useByWords(editor, at, 'under');
  // The caret stays in the words, which say which row is picked.
  useEffect(() => {
    const words = editor.view.dom;
    words.setAttribute('aria-controls', id);
    words.setAttribute('aria-activedescendant', `${id}-${picked}`);
    return () => {
      words.removeAttribute('aria-controls');
      words.removeAttribute('aria-activedescendant');
    };
  }, [editor, id, picked]);
  return (
    <div
      ref={box}
      id={id}
      className="words-menu"
      popover="manual"
      role="listbox"
      aria-label="Insert"
      onMouseDown={(e) => e.preventDefault()}
    >
      {lines.map((line, n) => (
        <button
          key={line.label}
          type="button"
          role="option"
          id={`${id}-${n}`}
          tabIndex={-1}
          aria-selected={n === picked}
          onPointerMove={() => onPoint(n)}
          onClick={() => onPick(line)}
        >
          <span>{line.label}</span>
          <kbd>{line.hint}</kbd>
        </button>
      ))}
    </div>
  );
}

/** Whether the mouse is still drawing the highlight. */
function useDrawing(editor: Editor) {
  const [drawing, setDrawing] = useState(false);
  useEffect(() => {
    const words = editor.view.dom;
    const down = () => setDrawing(true);
    // The editor reads where the mouse left it first.
    const up = () => requestAnimationFrame(() => setDrawing(false));
    words.addEventListener('pointerdown', down);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    return () => {
      words.removeEventListener('pointerdown', down);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
  }, [editor]);
  return drawing;
}

/** What is highlighted and how it stands now. A caret in a link counts: that is how a link is changed. */
const shapeOf = (editor: Editor) => {
  const { from, to, empty } = editor.state.selection;
  const link: string | null = editor.getAttributes('link').href ?? null;
  return {
    from,
    to,
    link,
    some: !empty || link !== null,
    focused: editor.isFocused,
    on: [
      ...LINES.filter((l) => editor.isActive(...l.is)).map((l) => l.label),
      ...MARKS.filter((m) => editor.isActive(m.mark)).map((m) => m.label),
    ],
  };
};
type Shape = ReturnType<typeof shapeOf>;

export function ShapeBar({ editor }: { editor: Editor }) {
  const shape = useEditorState({ editor, selector: ({ editor }) => shapeOf(editor) });
  const drawing = useDrawing(editor);
  const [linking, setLinking] = useState(false);
  const [shut, setShut] = useState('');
  const words = `${shape.from}-${shape.to}`;
  const open = linking || (shape.some && shape.focused && !drawing && shut !== words);
  useKeysFirst(editor, (key) => {
    if (key !== 'Escape') return false;
    // The editor library would swallow the second Escape, which leaves the field as it leaves any other.
    if (open) setShut(words);
    else editor.commands.blur();
    return true;
  });
  if (!open) return null;
  return <Bar editor={editor} shape={shape} linking={linking} setLinking={setLinking} />;
}

type BarProps = { editor: Editor; shape: Shape; linking: boolean; setLinking: (on: boolean) => void };
function Bar({ editor, shape, linking, setLinking }: BarProps) {
  const box = useByWords(editor, shape, 'over');
  const tool = (label: string, mark: ReactNode, onClick: () => void, pressed = shape.on.includes(label)) => (
    <button
      key={label}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {mark}
    </button>
  );
  const shapeLines = (line: LineKind) => {
    const plain = editor.chain().focus().clearNodes();
    (shape.on.includes(line.label) ? plain : line.run(plain)).run();
  };
  if (linking)
    return (
      <div ref={box} className="words-bar" popover="manual">
        <LinkForm editor={editor} link={shape.link} onDone={() => setLinking(false)} />
      </div>
    );
  return (
    <div
      ref={box}
      className="words-bar"
      popover="manual"
      role="toolbar"
      aria-label="Change the highlighted words"
      onMouseDown={(e) => e.preventDefault()}
    >
      {LINES.map((line) => tool(line.label, line.mark, () => shapeLines(line)))}
      <hr />
      {MARKS.map(({ label, mark, icon }) =>
        tool(label, <Icon name={icon} size={16} />, () => editor.chain().focus().toggleMark(mark).run()),
      )}
      {tool('Link', <Icon name="link" size={16} />, () => setLinking(true), shape.link !== null)}
    </div>
  );
}

/** `example.com` is a website; a path, an anchor and an address with its scheme are themselves. */
const addressOf = (typed: string) =>
  /^(?:[/#?]|[a-z][a-z\d+.-]*:)/i.test(typed) ? typed : `https://${typed}`;

function LinkForm({ editor, link, onDone }: { editor: Editor; link: string | null; onDone: () => void }) {
  const [typed, setTyped] = useState(link ?? '');
  const save = (to: string) => {
    const words = editor.chain().focus().extendMarkRange('link');
    (to ? words.setLink({ href: addressOf(to) }) : words.unsetLink()).run();
    onDone();
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(typed.trim());
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        editor.commands.focus();
        onDone();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onDone();
      }}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: it opens on a press of Link, to be typed in
        autoFocus
        aria-label="Link to"
        placeholder="example.com or /page"
        value={typed}
        onChange={(e) => setTyped(e.currentTarget.value)}
      />
      <Button size="sm" type="submit" label="Save" />
      {link === null ? null : <Button size="sm" kind="tertiary" label="Remove" onClick={() => save('')} />}
    </form>
  );
}
