// The editor of a rich text field: words look as they will read, and nobody
// types Markdown. It works as Surface's note editor does, on the same library.
import { Code } from '@tiptap/extension-code';
import { Link } from '@tiptap/extension-link';
import { ListItem } from '@tiptap/extension-list';
import { Placeholder, Selection } from '@tiptap/extensions';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef, useState } from 'react';
import { type DocNode, fromDoc, toDoc } from '../../core/composer/doc.ts';
import { newId } from '../../core/composer/paths.ts';
import type { Lex } from '../../core/composer/rich.ts';
import { InsertMenu, ShapeBar } from './RichTools';

// What core/composer/doc.ts turns into the CMS's rich text, and nothing else.
const EXTENSIONS = [
  StarterKit.configure({
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    listItem: false,
    strike: false,
    trailingNode: false,
    underline: false,
  }),
  // Code can be bold or a link too, as the CMS has it.
  Code.extend({ excludes: '' }),
  // No list inside a list: the composer does not write one. So Tab leaves the field, as it does any other.
  ListItem.extend({
    content: 'paragraph+',
    addKeyboardShortcuts() {
      return { Enter: () => this.editor.commands.splitListItem(this.name) };
    },
  }),
  Link.extend({
    addAttributes() {
      // Left out of the page, so a copied link gets an id of its own.
      return { ...this.parent?.(), id: { default: null, rendered: false } };
    },
  }).configure({ openOnClick: false, autolink: false, HTMLAttributes: { target: null, rel: null } }),
  Placeholder.configure({ placeholder: 'Type / for a heading or a list' }),
  // Keeps the words marked while their link is typed.
  Selection,
];

type Props = {
  labelId: string;
  /** The field's path: a click on the page's words finds the editor by it. */
  path: string;
  value: Lex | null;
  onChange: (value: Lex | null) => void;
};
export function RichEditor({ labelId, path, value, onChange }: Props) {
  // What the editor last sent or was given: setting it again would move the caret.
  const last = useRef(value);
  const [content] = useState(() => toDoc(value));
  const editor = useEditor({
    extensions: EXTENSIONS,
    content,
    editorProps: {
      attributes: {
        class: 'words',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelId,
        'data-path': path,
      },
    },
    onUpdate: ({ editor }) => {
      last.current = fromDoc(editor.getJSON() as DocNode, newId);
      onChange(last.current);
    },
  });
  // Copy from outside: an undo, or another take. Only what differs is put in, so the caret stays with its words.
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    const { doc, schema, tr } = editor.state;
    const next = schema.nodeFromJSON(toDoc(value));
    const start = doc.content.findDiffStart(next.content);
    const ends = doc.content.findDiffEnd(next.content);
    if (start === null || !ends) return;
    const over = Math.max(0, start - Math.min(ends.a, ends.b));
    tr.replace(start, ends.a + over, next.slice(start, ends.b + over));
    editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true));
  }, [editor, value]);
  return (
    <>
      <EditorContent editor={editor} />
      <InsertMenu editor={editor} />
      <ShapeBar editor={editor} />
    </>
  );
}
