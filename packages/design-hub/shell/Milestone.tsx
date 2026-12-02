// A milestone's home, over the index: what the milestone is for, its Main,
// and every exploration by where it stands. The index lists only what is
// live; the rest is here. One bar holds every control but the primary, which
// sits alone in the foot.
import { Button } from '@kit/ui';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import { TRACK_LABEL, type Track } from '../core/project';
import { fmtShort, type Milestone, statusLabel, waits } from './milestones';
import type { Entry } from './registry';

type HomeProps = {
  m: Milestone<Entry>;
  /** Studio's own view: statuses in the studio's words, and the archive. */
  studio: boolean;
  guide?: string;
  hrefOf: (e: Entry) => string;
  onOpen: (e: Entry) => void;
  /** Studio's switch for one prototype, at the end of its row; nothing outside Studio's view. */
  audience: (e: Entry) => ReactNode;
};

export function MilestoneHome({ m, studio, guide, hrefOf, onOpen, audience }: HomeProps) {
  const groups = [
    { title: 'Main', list: m.main ? [m.main] : [] },
    { title: 'Explorations', list: m.explorations },
    { title: 'Presented', list: m.presented },
    { title: 'Archived', list: studio ? m.archived : [] },
  ].filter((g) => g.list.length);
  return (
    <>
      <div className="ix-modal-body">
        <article className="ix-read" aria-labelledby="ix-peek-title">
          <h2 id="ix-peek-title" className="ix-read-title">
            {m.title}
          </h2>
          {m.summary ? <p className="ix-read-summary">{m.summary}</p> : null}
          {m.question ? (
            <section className="ix-read-question" aria-labelledby="ix-question-label">
              <h3 id="ix-question-label">The question</h3>
              <p>{m.question}</p>
            </section>
          ) : null}
          {groups.map((g) => (
            <section key={g.title} className="ix-home-group" aria-labelledby={`ix-home-${g.title}`}>
              <h3 id={`ix-home-${g.title}`}>{g.title}</h3>
              <ul>
                {g.list.map((e) => (
                  <li key={e.slug} className="ix-home-row">
                    <a className="ix-home-link" href={hrefOf(e)} onClick={() => onOpen(e)}>
                      <span className="ix-home-title">{e.title}</span>
                      {waits(e.status) && e !== m.main ? (
                        <span className="ix-status" data-status={e.status}>
                          {statusLabel(e.status, studio)}
                        </span>
                      ) : null}
                    </a>
                    {audience(e)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </article>
        <Facts m={m} studio={studio} />
      </div>
      <footer className="ix-modal-foot">
        {guide ? (
          <a className="btn btn-tertiary btn-sm ix-foot-guide" href={guide}>
            Guide
          </a>
        ) : null}
        {m.main ? (
          <a
            className="btn btn-primary btn-sm ix-open"
            href={hrefOf(m.main)}
            onClick={() => m.main && onOpen(m.main)}
          >
            Open Main
            <span className="ix-kbd-on" aria-hidden="true">
              ↵
            </span>
          </a>
        ) : (
          <p className="ix-foot-note">No Main yet</p>
        )}
      </footer>
    </>
  );
}

function Facts({ m, studio }: { m: Milestone; studio: boolean }) {
  return (
    <dl className="ix-facts" aria-label="Details">
      <div>
        <dt>Status</dt>
        <dd>
          <span className="ix-status" data-status={m.status}>
            {statusLabel(m.status, studio)}
          </span>
        </dd>
      </div>
      {m.track ? (
        <div>
          <dt>Track</dt>
          <dd>{TRACK_LABEL[m.track as Track] ?? m.track}</dd>
        </div>
      ) : null}
      {m.updated ? (
        <div>
          <dt>Updated</dt>
          <dd>
            <time className="tabular" dateTime={m.updated}>
              {fmtShort(m.updated)}
            </time>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

const FOCUSABLE = 'button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])';

/** Tab stays inside the dialog: past the last control it wraps to the first, and back. */
function trapTab(e: KeyboardEvent, dialog: HTMLElement) {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const head = items[0];
  const end = items.at(-1);
  const at = document.activeElement;
  if (e.shiftKey && (at === head || at === dialog)) {
    e.preventDefault();
    end?.focus();
  } else if (!e.shiftKey && at === end) {
    e.preventDefault();
    head?.focus();
  }
}

type Action = 'close' | 'primary' | 'next' | 'previous' | 'tab';
const KEYS: Record<string, Action> = { Escape: 'close', Tab: 'tab', j: 'next', k: 'previous' };
const OWN_KEYS: Record<string, Action> = { ArrowDown: 'next', ArrowUp: 'previous', Enter: 'primary' };

/** The key a press means in the dialog: J and K step from anywhere in it, the arrows and Enter only from the dialog itself. */
function actionOf(e: KeyboardEvent, own: boolean): Action | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  return KEYS[e.key] ?? (own ? OWN_KEYS[e.key] : null) ?? null;
}

/** Over the list: a centered dialog. Escape or a press on the backdrop closes it; J and K step to the next milestone. */
export function CenterPeek({
  open,
  instant,
  order,
  id,
  full,
  onFull,
  onStep,
  onPrimary,
  onClose,
  children,
}: {
  open: boolean;
  /** Opened by keyboard: no motion. */
  instant: boolean;
  /** The milestones the index lists, in its order: what Previous and Next step through. */
  order: string[];
  id?: string;
  full: boolean;
  onFull: () => void;
  onStep: (id: string) => void;
  onPrimary: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  // A press that starts and ends on the backdrop closes; a touch scroll cancels the press, so it does not.
  const downOnBackdrop = useRef(false);
  const at = id ? order.indexOf(id) : -1;
  const step = (d: number) => {
    const next = at < 0 ? undefined : order[at + d];
    if (next) onStep(next);
  };

  // Focus lands in the dialog when it opens, and stays there when a step takes the focused control away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the dialog and its milestone only
  useEffect(() => {
    if (open && !dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [open, id]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const action = actionOf(e, e.target === dialog.current);
    if (!action || document.querySelector('.menu')) return;
    if (action === 'tab') return dialog.current && trapTab(e, dialog.current);
    e.preventDefault();
    if (action === 'close') onClose();
    else if (action === 'primary') onPrimary();
    else step(action === 'next' ? 1 : -1);
  };

  return (
    <div
      className="ix-overlay"
      data-open={open || undefined}
      data-instant={instant || undefined}
      data-full={full || undefined}
      inert={!open || undefined}
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        ref={dialog}
        className="ix-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ix-peek-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <PeekBar
          first={at <= 0}
          last={at < 0 || at >= order.length - 1}
          full={full}
          onStep={step}
          onFull={onFull}
          onClose={onClose}
        />
        {children}
      </div>
    </div>
  );
}

/** The dialog's one bar: where you are, and every control but the primary. */
function PeekBar({
  first,
  last,
  full,
  onStep,
  onFull,
  onClose,
}: {
  first: boolean;
  last: boolean;
  full: boolean;
  onStep: (by: number) => void;
  onFull: () => void;
  onClose: () => void;
}) {
  return (
    <div className="ix-modal-bar">
      <span className="ix-crumb">Milestone</span>
      <div className="ix-modal-tools">
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-down"
          iconSize={16}
          className="ix-step-up"
          aria-label="Previous milestone"
          title="Previous (K)"
          aria-disabled={first || undefined}
          onClick={() => onStep(-1)}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="chevron-down"
          iconSize={16}
          aria-label="Next milestone"
          title="Next (J)"
          aria-disabled={last || undefined}
          onClick={() => onStep(1)}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="expand-01"
          iconSize={16}
          aria-label="Full page"
          title="Full page"
          aria-pressed={full}
          onClick={onFull}
        />
        <Button
          kind="tertiary"
          size="sm"
          icon="x-close"
          iconSize={16}
          className="ix-modal-close"
          aria-label="Close"
          title="Close (Esc)"
          onClick={onClose}
        />
      </div>
    </div>
  );
}
