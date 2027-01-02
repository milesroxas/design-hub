// Where the person writes a turn: text, images, PDFs and the project's skills behind the plus, and the
// model and effort Claude Code offers behind their names.

import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  droppedFile,
  type Offers,
  onDropped,
  type Selection,
  type SlashCommand,
  type View,
  words,
} from './api.ts';
import { refocus } from './focus.ts';
import { ArrowUp, Close, Plus, Stop } from './icons.tsx';
import { modelName } from './library.ts';
import { type Group, Menu } from './Menu.tsx';
import type { Attached, Draft } from './useDrafts.ts';

type Props = {
  /** The chat it writes to: another one takes the cursor. */
  id: string;
  offers: Offers | null;
  view: View;
  /** Claude waits for the person: words sent now are the answer. */
  asked: boolean;
  disabled: boolean;
  /** Claude works in another chat of the project, which takes one turn at a time. */
  elsewhere: boolean;
  draft: Draft;
  onDraft: (to: (had: Draft) => Partial<Draft>) => void;
  /** What is selected on the canvas: the message is about these. */
  selection: Selection | null;
  onUnpick: (n: number) => void;
  /** The pointer or the focus is on a chip, or on none. */
  onPoint: (n: number | null) => void;
  onSend: (model: string | null, effort: string | null) => void;
  onStop: () => void;
  /** What stands by the plus, such as the project of a new chat. */
  beside?: ReactNode;
  /** The chat is of no project, so there is nothing to change. */
  loose: boolean;
};

// The core's limits (crates/core/src/chat.rs), said before a turn is sent.
const IMAGES_MOST = 8;
const IMAGE_BYTES_MOST = 8 * 1024 * 1024;
const PDF = 'application/pdf';
const PDF_BYTES_MOST = 20 * 1024 * 1024;
const KINDS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', PDF];
const TALLEST = 200;

/** The box is as tall as its text, up to a point. */
function fit(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, TALLEST)}px`;
}
const NONE: string[] = [];

const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The images and PDFs of `list` a message takes, and why another was left out. */
async function taken(list: Iterable<File>) {
  const images: Attached[] = [];
  let why: string | null = null;
  for (const file of list) {
    const most = file.type === PDF ? PDF_BYTES_MOST : IMAGE_BYTES_MOST;
    if (!KINDS.includes(file.type)) why = 'Only PDFs and PNG, JPEG, GIF and WebP images attach.';
    else if (file.size > most) why = `${file.name} is over ${most / 1024 / 1024} MB.`;
    else
      images.push({
        id: crypto.randomUUID(),
        name: file.name,
        media_type: file.type,
        data: await read(file),
      });
  }
  return { images, why };
}

function Slash({
  id,
  matches,
  active,
  onActive,
  onTake,
}: {
  id: string;
  matches: readonly SlashCommand[];
  active: number;
  onActive: (n: number) => void;
  onTake: (name: string) => void;
}) {
  return (
    <div className="slash" id={id} role="listbox" aria-label="Skills and commands">
      {matches.map((command, n) => (
        <button
          key={command.name}
          type="button"
          role="option"
          id={`${id}-${n}`}
          tabIndex={-1}
          aria-selected={n === active}
          className="slash__item"
          ref={n === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onMouseMove={() => onActive(n)}
          onClick={() => onTake(command.name)}
        >
          <span className="slash__name">/{command.name}</span>
          <span className="slash__what">{command.description}</span>
        </button>
      ))}
    </div>
  );
}

function With({
  selected,
  images,
  onUnpick,
  onPoint,
  onRemove,
}: Pick<Props, 'onUnpick' | 'onPoint'> & {
  selected: readonly string[];
  images: readonly Attached[];
  onRemove: (id: string) => void;
}) {
  if (selected.length === 0 && images.length === 0) return null;
  return (
    <ul className="box__with" aria-label="Goes with the message">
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
              setTimeout(refocus);
            }}
            aria-label={`Let go of ${label}`}
          >
            <Close />
          </button>
        </li>
      ))}
      {images.map((image) => (
        <li key={image.id} className={image.media_type === PDF ? 'chip' : 'box__image'}>
          {image.media_type === PDF ? (
            <span>{image.name}</span>
          ) : (
            <img
              src={`data:${image.media_type};base64,${image.data}`}
              alt={image.name}
              width={40}
              height={40}
            />
          )}
          <button
            type="button"
            className={image.media_type === PDF ? undefined : 'box__remove'}
            onClick={() => {
              onRemove(image.id);
              setTimeout(refocus);
            }}
            aria-label={`Remove ${image.name}`}
          >
            <Close />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The model and effort a message goes to, as the draft or the chat has them. */
function useModel(offers: Offers | null, view: View, draft: Draft) {
  const models = offers?.models ?? [];
  const model = draft.model === undefined ? view.model : draft.model;
  const picked = models.find((m) => m.id === model) ?? models.find((m) => m.default) ?? models[0];
  const efforts = picked?.efforts ?? [];
  const wanted = draft.effort === undefined ? view.effort : draft.effort;
  const effort = wanted && efforts.includes(wanted) ? wanted : null;
  return { models, picked, efforts, effort };
}

const titled = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** What the next message goes to, by name: a press lists the other models and efforts. Until Claude Code
 * has said which it offers, it is what the chat last ran on. */
function ModelMenu({
  view,
  model,
  onDraft,
  onPicked,
}: Pick<Props, 'view' | 'onDraft'> & { model: ReturnType<typeof useModel>; onPicked: () => void }) {
  const { models, picked, efforts, effort } = model;
  const runs = picked?.runs ?? picked?.id ?? view.model;
  const runsAt = picked ? (effort ?? picked.effort) : view.effort;
  if (!runs) return null;
  const names = (
    <>
      <span>{runs === 'default' ? (picked?.name ?? 'Default') : modelName(runs)}</span>
      {runsAt && <span className="which__effort">{titled(runsAt)}</span>}
    </>
  );
  if (!picked) return <span className="which--model">{names}</span>;
  const pick = (to: Partial<Draft>) => () => {
    onDraft(() => to);
    onPicked();
  };
  const groups: Group[] = [
    {
      name: 'Model',
      acts: models.map((m) => ({ label: m.name, on: m.id === picked.id, does: pick({ model: m.id }) })),
    },
  ];
  if (efforts.length > 0)
    groups.push({
      name: 'Effort',
      acts: [null, ...efforts].map((e) => ({
        label: e ? titled(e) : 'Default',
        on: e === effort,
        does: pick({ effort: e }),
      })),
    });
  return (
    <Menu label="Model and effort" side="over" align="start" className="which which--model" groups={groups}>
      {names}
    </Menu>
  );
}

export function Composer(props: Props) {
  const { id, offers, view, asked, disabled, elsewhere, draft, onDraft, selection, onUnpick, onPoint } =
    props;
  const { onSend, onStop, beside, loose } = props;
  const { text, images, waits, asked: request } = draft;
  const [note, setNote] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const menu = useId();
  const model = useModel(offers, view, draft);
  const selected = selection?.labels ?? NONE;
  const busy = view.running && !asked;

  // A `/` and a word with no space yet: the project's skills and commands that match.
  const typed = /^\/(\S*)$/.exec(text)?.[1];
  const matches = useMemo(() => {
    if (typed === undefined || !offers) return [];
    const want = typed.toLowerCase();
    return offers.commands.filter((c) => c.name.toLowerCase().includes(want)).slice(0, 50);
  }, [typed, offers]);
  const menuOpen = matches.length > 0 && !dismissed;
  const active = Math.min(chosen, matches.length - 1);

  // Each chat opens ready to type in. A button's request does not: it can come while the person types
  // elsewhere, and their next Return would send it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another chat or request shows
  useEffect(() => {
    const el = area.current;
    if (disabled || !el) return;
    setNote(null);
    if (request) return box.current?.focus({ preventScroll: true });
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [id, disabled, request]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    if (area.current) fit(area.current);
  }, [text]);

  // The same text takes more lines in a narrower box, and a box drawn before its panel has a
  // width would keep the height of one word to a line.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let wide = 0;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === wide) return;
      wide = el.clientWidth;
      fit(el);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const attach = async (list: Iterable<File>) => {
    const { images: next, why } = await taken(list);
    setNote(
      images.length + next.length > IMAGES_MOST ? `A message takes at most ${IMAGES_MOST} files.` : why,
    );
    onDraft((had) => ({ images: [...had.images, ...next].slice(0, IMAGES_MOST) }));
  };
  const write = (to: string) => {
    onDraft(() => ({ text: to }));
    setDismissed(false);
    setChosen(0);
  };
  const take = (name: string) => {
    write(`/${name} `);
    area.current?.focus();
  };

  const canSend = !disabled && !busy && !elsewhere && !waits && (text.trim() !== '' || images.length > 0);
  const send = () => {
    if (!canSend) return;
    setNote(null);
    onSend(model.picked?.id ?? null, model.effort);
  };

  /** Whether the open menu took the key. */
  const inMenu = (key: string) => {
    if (!menuOpen) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[key];
    if (step) setChosen((active + step + matches.length) % matches.length);
    else if (key === 'Enter' || key === 'Tab') take(matches[active].name);
    else if (key === 'Escape') setDismissed(true);
    else return false;
    return true;
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Return while a word is being composed (Japanese, Chinese) picks the word.
    if (event.nativeEvent.isComposing) return;
    if (inMenu(event.key)) event.preventDefault();
    else if (event.key === 'Escape' && view.running) {
      // As the Stop button does.
      event.preventDefault();
      onStop();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    const pasted = [...event.clipboardData.files];
    if (pasted.length === 0) return;
    event.preventDefault();
    void attach(pasted);
  };

  // An image or a PDF dropped anywhere on the chat goes with the message.
  const isHere = useEffectEvent(
    (on: Element | null) => !disabled && Boolean(on && box.current?.closest('.panel')?.contains(on)),
  );
  const onFiles = useEffectEvent(async (paths: string[]) => {
    try {
      await attach(await Promise.all(paths.map(droppedFile)));
      area.current?.focus();
    } catch (why) {
      setNote(words(why));
    }
  });
  useEffect(
    () =>
      onDropped(
        (paths, on) => {
          if (isHere(on)) void onFiles(paths);
        },
        (on) => setDragging(isHere(on)),
      ),
    [],
  );

  const groups: Group[] = [
    {
      acts: [
        { label: 'Attach images or PDFs', does: () => files.current?.click() },
        {
          label: 'Use a skill',
          keys: '/',
          does: () => {
            write('/');
            area.current?.focus();
          },
        },
      ],
    },
  ];
  const status = dragging
    ? 'Drop to attach'
    : waits
      ? 'Goes once the project has started'
      : (note ?? (elsewhere ? 'Claude works in another chat here' : null));

  return (
    <form
      ref={box}
      tabIndex={-1}
      className="box"
      data-dragging={dragging || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {menuOpen && <Slash id={menu} matches={matches} active={active} onActive={setChosen} onTake={take} />}
      <With
        selected={selected}
        images={images}
        onUnpick={onUnpick}
        onPoint={onPoint}
        onRemove={(gone) => onDraft((had) => ({ images: had.images.filter((i) => i.id !== gone) }))}
      />
      <textarea
        ref={area}
        id="ask"
        rows={1}
        value={text}
        readOnly={waits}
        onChange={(event) => write(event.target.value)}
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
            : asked
              ? 'Or say what to do instead'
              : selected.length > 0
                ? 'What should change here?'
                : loose
                  ? 'Ask Claude'
                  : 'Ask for a change'
        }
        role="combobox"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menu : undefined}
        aria-activedescendant={menuOpen ? `${menu}-${active}` : undefined}
        aria-autocomplete="list"
      />
      <input
        ref={files}
        type="file"
        accept={KINDS.join(',')}
        multiple
        hidden
        onChange={(event) => {
          void attach([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      {status && (
        <p className="box__status" role="status">
          {status}
        </p>
      )}
      <div className="box__bar">
        <Menu
          label="Add files or a skill"
          icon={<Plus />}
          side="over"
          align="start"
          groups={disabled ? [] : groups}
        />
        {beside}
        {!disabled && (
          <ModelMenu view={view} model={model} onDraft={onDraft} onPicked={() => area.current?.focus()} />
        )}
        <span className="box__space" />
        {busy ? (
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
          <button key="send" type="submit" className="send" disabled={!canSend} aria-label="Send message">
            <ArrowUp />
          </button>
        )}
      </div>
    </form>
  );
}
