// The Controls tab: the active artboard's own controls, drawn here so they never cover the
// prototype and work whatever the canvas's tool is. A page reports what each one is and takes
// what the person sets; it says the new value back.

import {
  type CSSProperties,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Dial, PageState } from '../contract.ts';
import { Chevron, Close } from '../icons.tsx';
import { Pick, Swatch } from '../Pick.tsx';
import { dialsAsk } from '../screen.ts';
import type { Stage } from '../useStage.ts';
import {
  changeOf,
  curveIn,
  fitted,
  isTransition,
  nameOf,
  numberIn,
  partsOf,
  TRANSITIONS,
  type Transition,
} from './dials.ts';

type SetDial = (path: string, value: unknown) => void;
type One = { dial: Dial; value: unknown; moved: boolean; onSet: (value: unknown) => void };

/** The id of the hint of the control being drawn, for what sets it. */
const HintId = createContext<string | undefined>(undefined);

/** Text that is a value once it reads as one: on Return, or when the field is left. */
function Typed({
  label,
  value,
  reads,
  onSet,
  onStep,
}: {
  label: string;
  value: string;
  /** What the text is as a value, or null for none. */
  reads: (text: string) => unknown;
  onSet: (value: unknown) => void;
  onStep?: (by: number) => void;
}) {
  const hint = useContext(HintId);
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && reads(text) === null;
  const done = () => {
    if (text !== null && !bad && text !== value) onSet(reads(text));
    setText(null);
  };
  return (
    <input
      className="value"
      type="text"
      aria-label={label}
      aria-describedby={hint}
      aria-invalid={bad || undefined}
      value={text ?? value}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={done}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done();
        else if (event.key === 'Escape') {
          event.stopPropagation();
          setText(null);
        } else if (onStep && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          setText(null);
          onStep((event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1));
        }
      }}
    />
  );
}

type NumberProps = {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onSet: (value: number) => void;
};

function NumberField({ label, value, onSet, ...range }: NumberProps) {
  const set = (to: number) => onSet(fitted(to, range));
  return (
    <div className="field__value">
      <Typed
        label={label}
        value={String(value)}
        reads={numberIn}
        onSet={(to) => set(to as number)}
        onStep={(by) => set(value + by * (range.step ?? 1))}
      />
    </div>
  );
}

function Slider(props: NumberProps) {
  const { label, value, min = 0, max = 100, step = 1, onSet } = props;
  const hint = useContext(HintId);
  const share = max > min ? (value - min) / (max - min) : 0;
  return (
    <div className="dial__slide">
      <input
        type="range"
        className="slider"
        aria-label={label}
        aria-describedby={hint}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--share': Math.min(1, Math.max(0, share)) } as CSSProperties}
        onChange={(event) => onSet(event.target.valueAsNumber)}
      />
      <NumberField {...props} label={`${label}, as a number`} />
    </div>
  );
}

function TransitionFields({
  value,
  label,
  onSet,
}: {
  value: Transition;
  label: string;
  onSet: One['onSet'];
}) {
  const hint = useContext(HintId);
  return (
    <div className="fields">
      <div className="field" data-wide>
        <Pick
          compact
          describedBy={hint}
          label={`${label}, kind`}
          value={value.type}
          options={[
            { value: 'easing', label: 'Easing' },
            { value: 'spring', label: 'Spring' },
          ]}
          onPick={(kind) => kind !== value.type && onSet(TRANSITIONS[kind as Transition['type']])}
        />
      </div>
      {partsOf(value).map(({ key, label: part, unit, value: now, ...range }) => (
        <div className="field" key={key}>
          <span className="field__name">{unit ? `${part} (${unit})` : part}</span>
          <NumberField
            {...range}
            label={`${label}, ${part.toLowerCase()}`}
            value={now}
            onSet={(to) => onSet({ ...value, [key]: to })}
          />
        </div>
      ))}
      {value.ease && (
        <div className="field" data-wide>
          <span className="field__name">Curve</span>
          <div className="field__value">
            <Typed
              label={`${label}, curve`}
              value={value.ease.join(', ')}
              reads={curveIn}
              onSet={(ease) => onSet({ ...value, ease })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** What sets one dial, by its type. */
function Setter({ dial, value, onSet }: One): ReactNode {
  const hint = useContext(HintId);
  const { label, min, max, step, options, axes } = dial;
  if (dial.type === 'slider') return <Slider {...{ label, min, max, step, onSet }} value={Number(value)} />;
  if (dial.type === 'pad' && axes) {
    const at = value as { x: number; y: number };
    return (['x', 'y'] as const).map((axis) => (
      <div className="field" key={axis}>
        <span className="field__name">{axes[axis].label}</span>
        <Slider
          {...axes[axis]}
          label={`${label}, ${axes[axis].label}`}
          value={at[axis]}
          onSet={(to) => onSet({ ...at, [axis]: to })}
        />
      </div>
    ));
  }
  if (dial.type === 'transition' && isTransition(value))
    return <TransitionFields value={value} label={label} onSet={onSet} />;
  if (options && options.length > 0)
    return (
      <Pick compact describedBy={hint} label={label} options={options} value={String(value)} onPick={onSet} />
    );
  const color = dial.type === 'color';
  return (
    <div className="field__value">
      {color && <Swatch color={String(value)} />}
      <Typed
        label={label}
        value={String(value ?? '')}
        reads={(text) => (color && !CSS.supports('color', text.trim()) ? null : text)}
        onSet={onSet}
      />
    </div>
  );
}

function Named({ dial, moved }: { dial: Dial; moved: boolean }) {
  return (
    <span className="field__name" data-hint={dial.hint} data-moved={moved || undefined}>
      {dial.label}
    </span>
  );
}

/** A dial's row, and its hint for a screen reader. */
function DialRow(props: One & { onPress: () => void }) {
  const id = useId();
  const { hint } = props.dial;
  return (
    <HintId value={hint ? id : undefined}>
      <DialLine {...props} />
      {hint && (
        <span id={id} hidden>
          {hint}
        </span>
      )}
    </HintId>
  );
}

function DialLine(props: One & { onPress: () => void }) {
  const { dial, value, moved, onSet, onPress } = props;
  const hint = useContext(HintId);
  if (dial.type === 'action')
    return (
      <span className="dial__press" data-hint={dial.hint}>
        <button type="button" className="button button--small" aria-describedby={hint} onClick={onPress}>
          {dial.label}
        </button>
      </span>
    );
  if (dial.type === 'toggle')
    return (
      <div className="dial__toggle">
        <Named dial={dial} moved={moved} />
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={value === true}
          aria-label={dial.label}
          aria-describedby={hint}
          onClick={() => onSet(value !== true)}
        />
      </div>
    );
  return (
    <div className="field">
      <Named dial={dial} moved={moved} />
      <Setter {...props} />
    </div>
  );
}

/** The sections a person folded away, by artboard, panel and path. They stay so under another tab. */
export type Folds = { folded: ReadonlySet<string>; onFold: (key: string) => void };

type GroupProps = {
  /** What the keys of the folders in it start with. */
  at: string;
  folds: Folds;
  dials: readonly Dial[];
  values: Record<string, unknown>;
  moved: ReadonlySet<string>;
  onSet: SetDial;
  onPress: (path: string) => void;
};

function Rows({ dials, ...rest }: GroupProps) {
  const { at, folds, values, moved, onSet, onPress } = rest;
  return dials.map((dial) =>
    dial.dials ? (
      <Fold key={dial.path} name={dial.label} at={`${at}/${dial.path}`} folds={folds} inside>
        <Rows dials={dial.dials} {...rest} />
      </Fold>
    ) : (
      <DialRow
        key={dial.path}
        dial={dial}
        value={values[dial.path]}
        moved={moved.has(dial.path)}
        onSet={(value) => onSet(dial.path, value)}
        onPress={() => onPress(dial.path)}
      />
    ),
  );
}

function Fold({
  name,
  at,
  folds,
  inside,
  children,
}: {
  name: string;
  at: string;
  folds: Folds;
  inside?: boolean;
  children: ReactNode;
}) {
  const open = !folds.folded.has(at);
  const Head = inside ? 'h4' : 'h3';
  return (
    <section className={inside ? 'fold' : 'fold rail__section'}>
      <Head>
        <button type="button" className="fold__head" aria-expanded={open} onClick={() => folds.onFold(at)}>
          <Chevron />
          {name}
        </button>
      </Head>
      {open && <div className="fold__rows">{children}</div>}
    </section>
  );
}

type Props = { slug: string; id: string; page: PageState | undefined; stage: Stage };

export function Controls({ id, page, stage, folds }: Props & { folds: Folds }) {
  if (!page) return <p className="rail__empty">The page is loading.</p>;
  const { panels } = page;
  const some = Object.keys(page.dials).length > 0;
  if (!panels && some)
    return (
      <p className="rail__empty">
        This project’s Design Hub is too old to show its controls here. Ask Claude to update it.
      </p>
    );
  if (!panels?.length)
    return (
      <p className="rail__empty">
        {some
          ? 'This project has its own copy of the kit’s dials, too old to show here. The hub’s page still has them.'
          : 'This prototype has no controls. Ask Claude to add one for anything you want to tune.'}
      </p>
    );
  return panels.map(({ name, dials }) => (
    <Fold key={`${id}/${name}`} name={name} at={`${id}/${name}`} folds={folds}>
      <Rows
        at={`${id}/${name}`}
        folds={folds}
        dials={dials}
        values={page.dials[name] ?? {}}
        moved={new Set(page.moved.filter((m) => m.panel === name).map((m) => m.name))}
        onSet={(path, value) => stage.setDial(id, name, path, value)}
        onPress={(path) => stage.pressDial(id, name, path)}
      />
    </Fold>
  ));
}

/** What the person moved from what the prototype opens with, and the way to make it the default. */
export function MovedDials({ slug, id, page, stage, running }: Props & { running: boolean }) {
  const moved = page?.moved ?? [];
  const count = moved.length;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const root = useRef<HTMLElement>(null);
  /** The row whose button a key just pressed: it is gone once the page answers. */
  const pressed = useRef<number | null>(null);

  // The foot takes room from the controls, and must not take the one in use.
  const shown = count > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the foot changes its height
  useEffect(() => {
    const on = document.activeElement;
    if (on?.closest('.rail__scroll')) on.scrollIntoView({ block: 'nearest' });
  }, [shown, open]);

  // The keyboard goes on from where it was, not from the top of the window.
  useEffect(() => {
    if (pressed.current === null) return;
    const undos = root.current?.querySelectorAll<HTMLElement>('.changes__list button') ?? [];
    const next = undos[Math.min(pressed.current, count - 1)] ?? document.getElementById('tab-controls');
    pressed.current = null;
    next?.focus();
  }, [count]);
  const byKey = (event: MouseEvent, row: number) => {
    pressed.current = event.detail === 0 ? row : null;
  };

  if (!page || !shown) return null;
  return (
    <section className="changes" aria-label="Controls moved" ref={root}>
      <button
        type="button"
        className="fold__head"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Chevron />
        {count === 1 ? '1 control moved' : `${count} controls moved`}
      </button>
      {open && (
        <ul className="changes__list" id={listId}>
          {moved.map((one, n) => {
            const dials = page.panels?.find((p) => p.name === one.panel)?.dials ?? [];
            const name = nameOf(dials, one.name) ?? one.name;
            const { from, to } = changeOf(one.initial, one.value);
            return (
              <li key={`${one.panel}/${one.name}`}>
                <p className="changes__what">
                  {name} <s>{from}</s> {to}
                </p>
                <button
                  type="button"
                  className="icon-button"
                  onClick={(event) => {
                    byKey(event, n);
                    stage.setDial(id, one.panel, one.name, one.initial);
                  }}
                  aria-label={`Undo ${name}`}
                >
                  <Close />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {stage.failed && stage.drafts.length === 0 && (
        <p className="changes__failed" role="alert">
          {stage.failed}
        </p>
      )}
      {running && <p className="rail__note">Claude is working. Keep these when it is done.</p>}
      <div className="changes__buttons">
        <button
          type="button"
          className="button button--small"
          onClick={(event) => {
            byKey(event, 0);
            stage.resetDials(id);
          }}
        >
          Reset
        </button>
        <button
          type="button"
          className="button button--small button--primary"
          disabled={running || stage.keeping}
          onClick={() => stage.ask(dialsAsk(slug, moved))}
        >
          Ask Claude to keep
        </button>
      </div>
    </section>
  );
}
