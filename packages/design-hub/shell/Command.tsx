// The command menu: one box that finds any milestone, prototype, tool or
// action. Opened many times a day, so it opens and closes with no motion.
// Enter opens a prototype and shows a milestone's home.
import { Icon, type IconName } from '@kit/Icon';
import { Button } from '@kit/ui';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { usePhone, useVisibleArea } from './viewport';

export type CommandItem = {
  id: string;
  group: 'Recent' | 'Milestones' | 'Prototypes' | 'Tools' | 'Actions';
  label: string;
  /** Read by the search beside the label, never shown. */
  text?: string;
  hint?: string;
  icon: IconName;
  run: () => void;
};

const LIMIT = 8;
const GROUPS: CommandItem['group'][] = ['Milestones', 'Prototypes', 'Tools', 'Actions'];

/** What a query leaves: every group's matches, at most eight of each. With no query, what was opened last and the actions. */
function resultsOf(items: CommandItem[], q: string): CommandItem[] {
  if (!q) return items.filter((i) => i.group === 'Recent' || i.group === 'Actions');
  const hit = (i: CommandItem) => `${i.label} ${i.text ?? ''} ${i.hint ?? ''}`.toLowerCase().includes(q);
  return GROUPS.flatMap((g) => items.filter((i) => i.group === g && hit(i)).slice(0, LIMIT));
}

/** Which way a key moves the active option: the arrows, or Control with N and P. */
const moveOf = (e: KeyboardEvent) => {
  if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) return 1;
  if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) return -1;
  return 0;
};
const closes = (e: KeyboardEvent) =>
  e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k');

export function CommandMenu({ items, onClose }: { items: CommandItem[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const back = useRef<Element | null>(document.activeElement);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  // On a phone the menu takes the screen, as tall as what the keyboard leaves.
  const overlay = useRef<HTMLDivElement>(null);
  useVisibleArea(overlay, true);
  const phone = usePhone();
  const shown = resultsOf(items, query.trim().toLowerCase());
  const at = Math.min(active, Math.max(0, shown.length - 1));

  // Focus goes back to where it was once the page behind is no longer inert.
  const close = () => {
    const el = back.current as HTMLElement | null;
    onClose();
    requestAnimationFrame(() => el?.focus?.());
  };
  const run = (item?: CommandItem) => {
    if (!item) return;
    close();
    item.run();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll the active option into view when it changes
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = moveOf(e);
    if (!move && e.key !== 'Enter' && e.key !== 'Tab' && !closes(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (move) setActive((at + move + shown.length) % Math.max(1, shown.length));
    else if (e.key === 'Enter') run(shown[at]);
    else if (closes(e)) close();
  };

  return (
    <div
      ref={overlay}
      className="ix-cmd-overlay sys"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="ix-cmd" role="dialog" aria-modal="true" aria-label="Command menu" onKeyDown={onKeyDown}>
        <div className="ix-cmd-field">
          <Icon name="search-md" size={16} />
          <input
            ref={field}
            role="combobox"
            aria-expanded="true"
            aria-controls="ix-cmd-list"
            aria-activedescendant={shown[at] ? `ix-cmd-${shown[at].id}` : undefined}
            aria-label="Search milestones, prototypes and actions"
            placeholder={phone ? 'Search' : 'Search milestones, prototypes and actions'}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          <span className="ix-kbd" aria-hidden="true">
            esc
          </span>
          {/* On a phone the menu covers the page, so its way out is a word where the esc key's hint was. */}
          <Button kind="tertiary" size={null} label="Cancel" className="ix-cmd-cancel" onClick={close} />
        </div>
        <div ref={list} id="ix-cmd-list" className="ix-cmd-list" role="listbox" aria-label="Results">
          {shown.length === 0 ? <p className="ix-cmd-none">Nothing matches “{query}”.</p> : null}
          {shown.map((item, i) => (
            <div key={item.id} role="presentation">
              {item.group !== shown[i - 1]?.group ? (
                <div className="ix-cmd-group" role="presentation">
                  {item.group}
                </div>
              ) : null}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: the input owns the keys; options take the pointer */}
              <div
                id={`ix-cmd-${item.id}`}
                role="option"
                aria-selected={i === at}
                tabIndex={-1}
                className="ix-cmd-item"
                onPointerMove={() => i !== at && setActive(i)}
                onClick={() => run(item)}
              >
                <Icon name={item.icon} size={16} />
                <span className="ix-cmd-label">{item.label}</span>
                {item.hint ? <span className="ix-cmd-hint">{item.hint}</span> : null}
              </div>
            </div>
          ))}
        </div>
        <div className="ix-cmd-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> Move
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
        </div>
      </div>
    </div>
  );
}
