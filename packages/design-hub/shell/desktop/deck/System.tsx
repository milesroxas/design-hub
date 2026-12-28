// The design system as this deck uses it: its text styles, margins and grid,
// which can be changed for the whole deck, and the project's colors and fonts, which are
// every prototype's and are changed with Claude.
import { Button } from '@kit/ui';
import { useState } from 'react';
import { type Layout, layoutOf, stylesOf, type TextStyle } from '../../../core/deck';
import { patchLayout, patchStyle } from '../../../core/deck-edit';
import { askApp } from './app';
import { Choice, ColorField, Group, NumberField, styleLabel } from './Fields';
import type { Tokens } from './tokens';
import type { Editor } from './useEditor';

/** What Claude is asked, to take the deck's rules or design system somewhere else. */
const ASKS = [
  {
    label: 'Change it with Claude',
    text: 'Change this presentation’s design system with me (miles-deck): ask what I want to change or which design system to bring in, and tell me what else in the project it would change.',
  },
  {
    label: 'Set its rules with Claude',
    text: 'Go over this presentation’s rules and guidelines with me (miles-deck), and keep them under Rules in its README.',
  },
];

function StyleFields({
  name,
  style,
  editor,
  tokens,
}: {
  name: string;
  style: TextStyle;
  editor: Editor;
  tokens: Tokens;
}) {
  const set = (patch: Partial<TextStyle>, key?: string) =>
    editor.change((doc) => patchStyle(doc, name, patch), key && `${key} ${name}`);
  return (
    <>
      <div className="ed-pairs">
        <NumberField label="Size" value={style.size} min={1} onChange={(size) => set({ size }, 'size')} />
        <NumberField
          label="Line height"
          value={style.line}
          min={1}
          onChange={(line) => set({ line }, 'line')}
        />
        <NumberField
          label="Weight"
          value={style.weight}
          min={100}
          step={100}
          onChange={(weight) => set({ weight }, 'weight')}
        />
        <NumberField
          label="Letter spacing"
          value={style.tracking ?? 0}
          min={-1}
          step={0.01}
          onChange={(tracking) => set({ tracking }, 'tracking')}
        />
      </div>
      <ColorField
        label="Color"
        value={style.color}
        none="The page’s own"
        tokens={tokens.colors}
        onChange={(color) => set({ color })}
      />
      <Choice
        label="Font"
        value={style.font ?? ''}
        options={[
          { value: '', label: 'The page’s own' },
          ...tokens.fonts.map((t) => ({ value: t.name, label: t.name.replace(/^--/, '') })),
        ]}
        onChange={(font) => set({ font: font || undefined })}
      />
    </>
  );
}

const LAYOUT: { field: keyof Layout; label: string; min: number }[] = [
  { field: 'margin', label: 'Margin', min: 0 },
  { field: 'gutter', label: 'Gutter', min: 0 },
  { field: 'columns', label: 'Columns', min: 1 },
  { field: 'rows', label: 'Rows', min: 1 },
];

/** The margins and grid. While one of them has the focus, the slide shows them (editor.css). */
function LayoutFields({ editor }: { editor: Editor }) {
  const layout = layoutOf(editor.deck);
  return (
    <div className="ed-layout">
      <Group title="Margins and grid">
        <div className="ed-pairs">
          {LAYOUT.map(({ field, label, min }) => (
            <NumberField
              key={field}
              label={label}
              value={layout[field]}
              min={min}
              onChange={(value) =>
                Number.isInteger(value) && editor.change((doc) => patchLayout(doc, { [field]: value }), field)
              }
            />
          ))}
        </div>
        <p className="ed-none">What you move or size snaps to these. Hold Option to place it freely.</p>
      </Group>
    </div>
  );
}

export function System({ editor, tokens }: { editor: Editor; tokens: Tokens }) {
  const styles = stylesOf(editor.deck);
  const [name, setName] = useState(Object.keys(styles)[0]);
  const style = styles[name] ?? Object.values(styles)[0];
  return (
    <>
      <Group title="Text styles">
        <Choice
          label="Style"
          value={name}
          options={Object.keys(styles).map((one) => ({ value: one, label: styleLabel(one) }))}
          onChange={setName}
        />
        <StyleFields key={name} name={name} style={style} editor={editor} tokens={tokens} />
      </Group>
      <LayoutFields editor={editor} />
      <Group title="Colors">
        <ul className="ed-colors">
          {tokens.colors.map((t) => (
            <li key={t.name}>
              <span className="ed-swatch" style={{ background: t.resolved }} />
              {t.name.replace(/^--/, '')}
            </li>
          ))}
        </ul>
      </Group>
      <Group title="The project’s design system">
        <p className="ed-none">Colors and fonts belong to every prototype in this project.</p>
        {ASKS.map(({ label, text }) => (
          <Button key={label} size="sm" label={label} onClick={() => void askApp({ do: 'say', text })} />
        ))}
      </Group>
    </>
  );
}
