// Where the person writes a turn: text, images, the project's skills behind `/`, and the model
// and effort Claude Code offers.

import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Offers, Picture, View } from './api.ts';
import { ArrowUp, Close, Image, Stop } from './icons.tsx';
import { Pick } from './Pick.tsx';

type Props = {
  offers: Offers | null;
  view: View;
  /** Whether its chat is the one that shows. */
  shown: boolean;
  disabled: boolean;
  /** What is selected on the canvas, by name: the message is about these. */
  selected: readonly string[];
  onUnpick: (n: number) => void;
  /** The pointer or the focus is on a chip, or on none. */
  onPoint: (n: number | null) => void;
  onSend: (text: string, images: Picture[], model: string | null, effort: string | null) => Promise<void>;
  onStop: () => void;
  /** The person typed: a notice about the last turn is stale. */
  onEdit: () => void;
};

type Attached = Picture & { id: string; name: string };

// The core's limits (crates/core/src/chat.rs), said before a turn is sent.
const IMAGES_MOST = 8;
const IMAGE_BYTES_MOST = 8 * 1024 * 1024;
const KINDS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export function Composer({
  offers,
  view,
  shown,
  disabled,
  selected,
  onUnpick,
  onPoint,
  onSend,
  onStop,
  onEdit,
}: Props) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<Attached[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(view.model);
  const [effort, setEffort] = useState<string | null>(view.effort);
  const [chosen, setChosen] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const menu = useId();

  const models = offers?.models ?? [];
  const picked = models.find((m) => m.id === model) ?? models.find((m) => m.default) ?? models[0];
  const efforts = picked?.efforts ?? [];

  // A `/` and a word with no space yet: the project's skills and commands that match.
  const typed = /^\/(\S*)$/.exec(text)?.[1];
  const matches = useMemo(() => {
    if (typed === undefined || !offers) return [];
    const want = typed.toLowerCase();
    return offers.commands.filter((c) => c.name.toLowerCase().includes(want)).slice(0, 50);
  }, [typed, offers]);
  const menuOpen = matches.length > 0 && !dismissed;
  const active = Math.min(chosen, matches.length - 1);

  // The chat is where the person works: the cursor is there when a chat shows.
  useEffect(() => {
    if (shown && !disabled) area.current?.focus();
  }, [shown, disabled]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  const attach = async (list: Iterable<File>) => {
    setNote(null);
    const next: Attached[] = [];
    for (const file of list) {
      if (!KINDS.includes(file.type)) {
        setNote('Only PNG, JPEG, GIF and WebP images attach.');
      } else if (file.size > IMAGE_BYTES_MOST) {
        setNote(`${file.name} is over 8 MB.`);
      } else {
        next.push({
          id: crypto.randomUUID(),
          name: file.name,
          media_type: file.type,
          data: await read(file),
        });
      }
    }
    setImages((had) => {
      const all = [...had, ...next];
      if (all.length > IMAGES_MOST) setNote(`A message takes at most ${IMAGES_MOST} images.`);
      return all.slice(0, IMAGES_MOST);
    });
  };

  const take = (name: string) => {
    setText(`/${name} `);
    setChosen(0);
    area.current?.focus();
  };

  const canSend = !disabled && !view.running && (text.trim() !== '' || images.length > 0);

  const send = async () => {
    if (!canSend) return;
    const sent = { text, images };
    setText('');
    setImages([]);
    setNote(null);
    await onSend(
      sent.text,
      sent.images.map(({ media_type, data }) => ({ media_type, data })),
      picked?.id ?? null,
      effort && efforts.includes(effort) ? effort : null,
    );
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Return while a word is being composed (Japanese, Chinese) picks the word.
    if (event.nativeEvent.isComposing) return;
    if (menuOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setChosen((active + step + matches.length) % matches.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        take(matches[active].name);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }
    // Escape stops a running turn, as the Stop button does.
    if (event.key === 'Escape' && view.running) {
      event.preventDefault();
      onStop();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    const pasted = [...event.clipboardData.files];
    if (pasted.length === 0) return;
    event.preventDefault();
    attach(pasted);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    attach([...event.dataTransfer.files]);
  };

  return (
    <form
      className="composer"
      data-dragging={dragging || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {menuOpen && (
        <div className="slash" id={menu} role="listbox" aria-label="Skills and commands">
          {matches.map((command, n) => (
            <button
              key={command.name}
              type="button"
              role="option"
              id={`${menu}-${n}`}
              tabIndex={-1}
              aria-selected={n === active}
              className="slash__item"
              ref={n === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseMove={() => setChosen(n)}
              onClick={() => take(command.name)}
            >
              <span className="slash__name">/{command.name}</span>
              <span className="slash__what">{command.description}</span>
            </button>
          ))}
        </div>
      )}
      <div className="composer__box">
        {selected.length > 0 && (
          <ul className="composer__chips" aria-label="Selected on the canvas">
            {selected.map((label, n) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: two selected elements can have one name
                key={n}
                className="chip"
                onPointerEnter={() => onPoint(n)}
                onPointerLeave={() => onPoint(null)}
                onFocus={() => onPoint(n)}
                onBlur={() => onPoint(null)}
              >
                <span>{label}</span>
                <button
                  type="button"
                  onClick={() => {
                    onPoint(null);
                    onUnpick(n);
                  }}
                  aria-label={`Let go of ${label}`}
                >
                  <Close />
                </button>
              </li>
            ))}
          </ul>
        )}
        {images.length > 0 && (
          <ul className="composer__images">
            {images.map((image) => (
              <li key={image.id}>
                <img
                  src={`data:${image.media_type};base64,${image.data}`}
                  alt={image.name}
                  width={56}
                  height={56}
                />
                <button
                  type="button"
                  className="composer__remove"
                  onClick={() => setImages((had) => had.filter((i) => i.id !== image.id))}
                  aria-label={`Remove ${image.name}`}
                >
                  <Close />
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={area}
          id={shown ? 'ask' : undefined}
          rows={1}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onEdit();
            setDismissed(false);
            setChosen(0);
          }}
          onKeyDown={onKey}
          onPaste={onPaste}
          disabled={disabled}
          aria-label="Message Claude"
          // Text replacement would turn a command's `--` into a dash.
          autoCorrect="off"
          autoCapitalize="sentences"
          placeholder={
            disabled
              ? 'Claude Code is not ready'
              : view.running
                ? 'Claude is working. Esc stops it.'
                : selected.length > 0
                  ? 'What should change here?'
                  : 'Ask for a change, or type / for skills'
          }
          role="combobox"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menu : undefined}
          aria-activedescendant={menuOpen ? `${menu}-${active}` : undefined}
          aria-autocomplete="list"
        />
        <div className="composer__bar">
          <button
            type="button"
            className="icon-button"
            onClick={() => files.current?.click()}
            disabled={disabled}
            aria-label="Attach images"
            data-tip="Attach images"
            data-tip-side="top"
            data-tip-align="start"
          >
            <Image />
          </button>
          <input
            ref={files}
            type="file"
            accept={KINDS.join(',')}
            multiple
            hidden
            onChange={(event) => {
              attach([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
          {models.length > 0 && (
            <Pick
              label="Model"
              value={picked?.id ?? ''}
              options={models.map((m) => ({ value: m.id, label: m.name, note: m.description }))}
              disabled={view.running}
              onPick={setModel}
            />
          )}
          {efforts.length > 0 && (
            <Pick
              label="Effort"
              value={effort && efforts.includes(effort) ? effort : ''}
              options={[
                { value: '', label: 'Default effort' },
                ...efforts.map((e) => ({ value: e, label: `${e[0].toUpperCase()}${e.slice(1)} effort` })),
              ]}
              disabled={view.running}
              onPick={(picked) => setEffort(picked || null)}
            />
          )}
          <span className="composer__space" />
          {view.running ? (
            <button
              key="stop"
              type="button"
              className="send send--stop"
              onClick={onStop}
              aria-label="Stop Claude"
              data-tip="Stop (Esc)"
              data-tip-side="top"
              data-tip-align="end"
            >
              <Stop />
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              className="send"
              disabled={!canSend}
              aria-label="Send message"
              data-tip="Send"
              data-tip-side="top"
              data-tip-align="end"
            >
              <ArrowUp />
            </button>
          )}
        </div>
      </div>
      {note && (
        <p className="composer__note" role="status">
          {note}
        </p>
      )}
    </form>
  );
}
