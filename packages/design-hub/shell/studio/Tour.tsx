// The tour a person sees once, the first time they sign in: a welcome from the
// studio, then four steps that show the hub before they use it (projects,
// milestones, a milestone's home, a prototype with its comments). Each step is
// a headline, a line under it, a picture of the hub and one way on; dots at
// the foot say where you are and go to any step. Esc, Skip or the last step
// ends it, and it never shows again for that person on this browser.
// `?tour` in the address opens it again, for a review.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import type { Me } from '../review/client';
import { HomeShot, MilestonesShot, ProjectsShot, PrototypeShot } from './TourMedia';
import './tour.css';

/** The studio's name and mark. Skill Studio's for now, until a studio sets its own. */
const STUDIO = 'Skill Studio';

type Who = 'studio' | 'client';

type Step = {
  title: string;
  /** What the step says, in the words of the person reading it. */
  line: (who: Who) => string;
  shot: () => React.ReactNode;
};

const STEPS: Step[] = [
  {
    title: 'Every project in one place',
    line: (who) =>
      who === 'client'
        ? 'Each project the studio is working on with you has a space of its own. Open one to see its work.'
        : 'A client’s projects sit together, each in a space of its own. Open one to see its work.',
    shot: () => <ProjectsShot />,
  },
  {
    title: 'Work moves in milestones',
    line: () =>
      'A project moves forward one milestone at a time. Each says where it stands and when it last changed.',
    shot: () => <MilestonesShot />,
  },
  {
    title: 'Each milestone has a home',
    line: () =>
      'Open a milestone to read what it’s testing and find its prototypes. The one marked Main is the one to look at first.',
    shot: () => <HomeShot />,
  },
  {
    title: 'Comment right on the design',
    line: () =>
      'Open a prototype to try it. Pin a comment to any part of it, and everyone sees exactly what you mean.',
    shot: () => <PrototypeShot />,
  },
];

/** The welcome, then each step. */
const COUNT = STEPS.length + 1;

const seenKey = (id: string) => `design-hub:tour:${id}`;

function seen(id: string): boolean {
  try {
    return localStorage.getItem(seenKey(id)) !== null;
  } catch {
    return true;
  }
}

function markSeen(id: string) {
  try {
    localStorage.setItem(seenKey(id), '1');
  } catch {
    // Storage off: the tour shows again next time, which is harmless.
  }
}

const asked = () => new URLSearchParams(location.search).has('tour');

/** Drops `?tour` from the address once the tour ends, so a reload does not bring it back. */
function forgetAsk() {
  const url = new URL(location.href);
  if (!url.searchParams.has('tour')) return;
  url.searchParams.delete('tour');
  history.replaceState(history.state, '', url);
}

/**
 * Whether the tour is open: once a person is known and has not seen it here,
 * or whenever the address asks for it. Closing it marks it seen.
 */
function useTour(me: Me | null | undefined): { open: boolean; close: () => void } {
  const [open, setOpen] = useState(asked);
  const id = me?.id;
  useEffect(() => {
    if (id && !seen(id)) setOpen(true);
  }, [id]);
  const close = () => {
    if (id) markSeen(id);
    forgetAsk();
    setOpen(false);
  };
  return { open, close };
}

/** The tour, open while `useTour` says so, for the person signed in. */
export function FirstTour({ me, who }: { me: Me | null | undefined; who: Who }) {
  const { open, close } = useTour(me);
  return open ? <Tour who={who} onClose={close} /> : null;
}

/** How long the page takes to fade away when the tour ends. */
const LEAVE_MS = 180;

function Tour({ who, onClose }: { who: Who; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  // Which way the last move went, so the next step comes in from that side.
  const [dir, setDir] = useState<1 | -1>(1);
  // Whether the new step's button takes the focus: yes after Continue or an arrow, no when a dot moved it, so the
  // focus stays on the dots.
  const [lead, setLead] = useState(true);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    d.showModal();
    // The page holds the focus at first, not Skip, which the dialog would pick, nor a ringed button: Enter still starts.
    d.focus();
  }, []);

  const end = () => {
    if (leaving) return;
    setLeaving(true);
    const reduce = document.documentElement.dataset.motion === 'reduce';
    setTimeout(onClose, reduce ? 0 : LEAVE_MS);
  };
  const go = (to: number, fromDot = false) => {
    if (to < 0 || to >= COUNT || to === at) return;
    setDir(to > at ? 1 : -1);
    setLead(!fromDot);
    setAt(to);
  };
  const next = () => (at === COUNT - 1 ? end() : go(at + 1));

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Arrows move between steps, unless a dot has the focus: there they already move along the dots.
    if (e.target instanceof HTMLElement && e.target.closest('.tour-dots')) return;
    if (e.key === 'Enter' && e.target === e.currentTarget) {
      // Taken here, so the button the next step focuses does not take this Enter too.
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
  };

  return (
    <dialog
      ref={dialog}
      className="tour"
      tabIndex={-1}
      aria-labelledby="tour-title"
      data-leaving={leaving || undefined}
      onCancel={(e) => {
        e.preventDefault();
        end();
      }}
      onKeyDown={onKeyDown}
    >
      <div className="tour-top">
        {at < COUNT - 1 ? (
          <button type="button" className="tour-skip" onClick={end}>
            Skip
          </button>
        ) : null}
      </div>
      <div className="tour-slide" key={at} style={{ '--dir': dir } as CSSProperties}>
        {at === 0 ? (
          <Welcome who={who} lead={lead} onNext={next} />
        ) : (
          <StepBody step={STEPS[at - 1]} who={who} last={at === COUNT - 1} lead={lead} onNext={next} />
        )}
      </div>
      <Dots at={at} go={go} />
    </dialog>
  );
}

type Body = { who: Who; lead: boolean; onNext: () => void };

/* The step's button points at the step's words, so a screen reader that lands on it reads what the step says. */

function Welcome({ who, lead, onNext }: Body) {
  return (
    <div className="tour-welcome">
      <StudioMark />
      <h1 id="tour-title" className="tour-hello">
        Welcome to {STUDIO}
      </h1>
      <p id="tour-line" className="tour-line">
        {who === 'client'
          ? `${STUDIO} shares its design work with you here. Follow each project as it takes shape, and say what you think right on the design.`
          : `This is where ${STUDIO}’s work lives: every client, every project, and the conversation around each design.`}
      </p>
      <button
        type="button"
        className="tour-start"
        onClick={onNext}
        // biome-ignore lint/a11y/noAutofocus: the dialog's one action takes the focus, so Enter starts the tour
        autoFocus={lead}
        aria-describedby="tour-line"
      >
        Get started
      </button>
    </div>
  );
}

function StepBody({ step, who, last, lead, onNext }: Body & { step: Step; last: boolean }) {
  return (
    <div className="tour-step">
      <div className="tour-words">
        <h1 id="tour-title" className="tour-title">
          {step.title}
        </h1>
        <p id="tour-line" className="tour-line">
          {step.line(who)}
        </p>
      </div>
      {step.shot()}
      <button
        type="button"
        className="tour-next"
        onClick={onNext}
        // biome-ignore lint/a11y/noAutofocus: each step's one way on takes the focus, so Enter keeps going
        autoFocus={lead}
        aria-describedby="tour-title tour-line"
      >
        {last ? 'Done' : 'Continue'}
      </button>
    </div>
  );
}

/** Where you are, and a way to any step. Arrow keys move along them, as in a tab list. */
function Dots({ at, go }: { at: number; go: (to: number, fromDot: boolean) => void }) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = Math.min(COUNT - 1, Math.max(0, at + step));
    go(to, true);
    e.currentTarget.querySelectorAll('button')[to]?.focus();
  };
  return (
    <nav className="tour-dots" aria-label="Tour steps" onKeyDown={onKeyDown}>
      {Array.from({ length: COUNT }, (_, i) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed, their place is their name
          key={i}
          type="button"
          className="tour-dot"
          aria-label={`Step ${i + 1} of ${COUNT}`}
          aria-current={i === at ? 'step' : undefined}
          tabIndex={i === at ? 0 : -1}
          onClick={() => go(i, true)}
        />
      ))}
    </nav>
  );
}

/** Skill Studio's mark on its tile, as its app icon draws it. Decoration: the heading beside it names the studio. */
function StudioMark() {
  return (
    <span className="tour-mark" aria-hidden="true">
      <svg viewBox="0 0 184 152" width="52" height="43" aria-hidden="true">
        <path d="M 0 56 H 64 C 104 56 104 0 144 0 H 184 V 32 H 144 C 104 32 104 88 64 88 H 0 Z" />
        <path d="M 0 120 H 64 C 104 120 104 64 144 64 H 184 V 96 H 144 C 104 96 104 152 64 152 H 0 Z" />
      </svg>
    </span>
  );
}
