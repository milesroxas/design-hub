// The tour a person sees once, the first time they sign in: a welcome from the
// studio, then steps that show the hub before they use it. A client's walk
// through their projects, milestones, a milestone's home and commenting on a
// prototype; a studio member's through the clients, a client's home, what a
// client sees, internal review and Work on this. Each step is a headline, a
// line under it, a picture of the hub and one way on; dots at the foot say
// where you are and go to any step. Esc, Skip or the last step ends it, and it
// never shows again for that person on this browser. `?tour` in the address
// opens it again, for a review; `?tour=client` or `?tour=studio` picks the role.
import { Icon } from '@kit/Icon';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Me } from '../review/client';
import { Frame, HomeShot, MilestonesShot, ProjectsShot, PrototypeShot, StudioName } from './TourMedia';
import { AudienceShot, ClientHomeShot, ClientsShot, TeamShot, WorkShot } from './TourStudio';
import './tour.css';

type Who = 'studio' | 'client';

type Step = { title: string; line: string; shot: () => React.ReactNode };

const STEPS: Record<Who, Step[]> = {
  client: [
    {
      title: 'Every project in one place',
      line: 'Each project we’re working on together has its own space. Open one to see its work.',
      shot: () => <ProjectsShot />,
    },
    {
      title: 'Work moves in milestones',
      line: 'A project moves forward one milestone at a time. Each says where it stands and when it last changed.',
      shot: () => <MilestonesShot />,
    },
    {
      title: 'Each milestone has a home',
      line: 'Open a milestone to see what we’re testing and the prototypes for it. Start with the one marked Main.',
      shot: () => <HomeShot />,
    },
    {
      title: 'Comment right on the design',
      line: 'Open a prototype to try it. Pin a comment to any part of it, and we’ll see exactly what you mean.',
      shot: () => <PrototypeShot />,
    },
  ],
  studio: [
    {
      title: 'Every client, every project',
      line: 'Each client is listed with its address, and its projects under it with who shared them last.',
      shot: () => <ClientsShot />,
    },
    {
      title: 'Each client has a home',
      line: 'Open a client to see its projects, the people who can sign in, and the address they use.',
      shot: () => <ClientHomeShot />,
    },
    {
      title: 'You decide what clients see',
      line: 'Every prototype starts Internal. Switch it to Client‑facing when it’s ready, and only then does the client see it.',
      shot: () => <AudienceShot />,
    },
    {
      title: 'Review as a team',
      line: 'Comments marked Internal stay inside the studio. The client sees only the client-facing ones.',
      shot: () => <TeamShot />,
    },
    {
      title: 'Pick up the work in Claude Code',
      line: 'Work on this copies a prompt. Paste it into Claude Code and the project opens on your Mac, ready to change.',
      shot: () => <WorkShot />,
    },
  ],
};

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
function useTour(me: Me | null | undefined): { open: boolean; seen: () => void; close: () => void } {
  const [open, setOpen] = useState(asked);
  const id = me?.id;
  useEffect(() => {
    if (id && !seen(id)) setOpen(true);
  }, [id]);
  // Marked at once, apart from the close: the guide's link may leave the page before the tour has faded.
  const seenNow = () => {
    if (id) markSeen(id);
    forgetAsk();
  };
  const close = () => {
    seenNow();
    setOpen(false);
  };
  return { open, seen: seenNow, close };
}

/** The tour, open while `useTour` says so, for the person signed in. */
export function FirstTour({
  me,
  who,
  studio,
  guide,
}: {
  me: Me | null | undefined;
  who: Who;
  studio: string | null;
  /** Where the studio's Guide opens from this page, offered on a studio tour's last step: none for a Client. */
  guide: string | null;
}) {
  const { open, seen, close } = useTour(me);
  const as = askedAs() ?? who;
  return open ? (
    <Tour who={as} studio={studio} guide={as === 'studio' ? guide : null} onSeen={seen} onClose={close} />
  ) : null;
}

/** `?tour=client` or `?tour=studio` shows that role's tour whoever is signed in, so Studio can review a client's. */
function askedAs(): Who | null {
  const as = new URLSearchParams(location.search).get('tour');
  return as === 'client' || as === 'studio' ? as : null;
}

/** How long the page takes to fade away when the tour ends. */
const LEAVE_MS = 180;
/** How long a step's words and picture take to fade before the next step's come in (tour.css, the same 120ms). */
const OUT_MS = 120;

type TourProps = {
  who: Who;
  /** The studio's name, as the server reads it from its owner; null from a site older than that. */
  studio: string | null;
  /** The Guide's address, offered beside Done on the last step; null offers none. */
  guide: string | null;
  /** Marks the tour seen at once, before a link away ends the page. */
  onSeen: () => void;
  onClose: () => void;
};

function Tour({ who, studio, guide, onSeen, onClose }: TourProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const steps = STEPS[who];
  // The welcome, then each step.
  const count = steps.length + 1;
  // The step on screen, and the one it is going to: they differ while the old step fades, and the dots and the
  // keys already speak of the new one.
  const [at, setAt] = useState(0);
  const [to, setTo] = useState(0);
  const swap = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(swap.current), []);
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
  // The old step fades out, then the new one comes in. A move back before the swap fades the old step back in.
  const go = (n: number, fromDot = false) => {
    if (n < 0 || n >= count || n === to) return;
    setLead(!fromDot);
    setTo(n);
    clearTimeout(swap.current);
    swap.current = window.setTimeout(() => setAt(n), OUT_MS);
  };
  const next = () => (to === count - 1 ? end() : go(to + 1));

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Arrows move between steps, unless a dot has the focus: there they already move along the dots.
    if (e.target instanceof HTMLElement && e.target.closest('.tour-dots')) return;
    if (e.key === 'Enter' && e.target === e.currentTarget) {
      // Taken here, so the button the next step focuses does not take this Enter too.
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowRight') go(to + 1);
    else if (e.key === 'ArrowLeft') go(to - 1);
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
        {to < count - 1 ? (
          <button type="button" className="tour-skip" onClick={end}>
            Skip
          </button>
        ) : null}
      </div>
      <div className="tour-slide" data-out={outOf(at, to)}>
        {at === 0 ? (
          <Welcome who={who} lead={lead} onNext={next} />
        ) : (
          <StudioName.Provider value={studio ?? 'Your studio'}>
            <StepBody
              at={at}
              steps={steps}
              last={to === count - 1}
              lead={lead}
              onNext={next}
              guide={guide}
              onGuide={() => {
                onSeen();
                end();
              }}
            />
          </StudioName.Provider>
        )}
      </div>
      <Dots at={to} count={count} go={go} />
    </dialog>
  );
}

/** What fades while a step leaves: nothing, the step's words, or all of it when the welcome comes or goes. */
const outOf = (at: number, to: number) => (at === to ? undefined : at === 0 || to === 0 ? 'all' : 'step');

/** How long two pictures overlap while the new one fades in over the old (tour.css, .tour-shot). */
const CROSS_MS = 260;

/** The step the picture is leaving, kept under the new one until it has faded in. */
function useUnder(at: number): number | null {
  const [under, setUnder] = useState<number | null>(null);
  const last = useRef(at);
  useLayoutEffect(() => {
    if (last.current === at) return;
    setUnder(last.current);
    last.current = at;
    const t = setTimeout(() => setUnder(null), CROSS_MS);
    return () => clearTimeout(t);
  }, [at]);
  return under;
}

type Body = { who: Who; lead: boolean; onNext: () => void };

/* The step's button points at the step's words, so a screen reader that lands on it reads what the step says. */

function Welcome({ who, lead, onNext }: Body) {
  return (
    <div className="tour-welcome">
      <StudioMark />
      <h1 id="tour-title" className="tour-hello">
        Welcome to Design Hub
      </h1>
      <p id="tour-line" className="tour-line">
        {who === 'client'
          ? 'This is where we share our design work with you. Follow each project as it takes shape, and tell us what you think right on the design.'
          : 'Everything we make for our clients lives here. Share each piece when it’s ready, and get their feedback right on the work.'}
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

/**
 * The steps after the welcome share one body: the frame of the picture and the button stay put from step to step,
 * and only the words and the picture in the frame change, keyed by the step so each comes in again. The words sit in
 * a live region, since the focus stays on the button and would not read them.
 */
function StepBody({
  at,
  steps,
  last,
  lead,
  onNext,
  guide,
  onGuide,
}: Omit<Body, 'who'> & {
  at: number;
  steps: Step[];
  last: boolean;
  guide: string | null;
  onGuide: () => void;
}) {
  const step = steps[at - 1];
  const under = useUnder(at);
  return (
    <div className="tour-step" data-guide={guide ? true : undefined}>
      <div className="tour-words" aria-live="polite">
        <div key={at} className="tour-words-in">
          <h1 id="tour-title" className="tour-title">
            {step.title}
          </h1>
          <p id="tour-line" className="tour-line">
            {step.line}
          </p>
        </div>
      </div>
      <Frame>
        {under ? (
          <div key={`under-${under}`} className="tour-shot" data-under>
            {steps[under - 1].shot()}
          </div>
        ) : null}
        <div key={at} className="tour-shot">
          {step.shot()}
        </div>
      </Frame>
      <div className="tour-actions">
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
        {/* A tour that offers the Guide keeps its row on every step, so the last step's link moves nothing. */}
        {guide && last ? (
          <a className="tour-next tour-guide" href={guide} onClick={onGuide}>
            Open the guide
            <Icon name="arrow-right" size={16} />
          </a>
        ) : guide ? (
          <span className="tour-guide-room" aria-hidden="true" />
        ) : null}
      </div>
    </div>
  );
}

/** Where you are, and a way to any step. Arrow keys move along them, as in a tab list. */
function Dots({ at, count, go }: { at: number; count: number; go: (to: number, fromDot: boolean) => void }) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = Math.min(count - 1, Math.max(0, at + step));
    go(to, true);
    e.currentTarget.querySelectorAll('button')[to]?.focus();
  };
  return (
    <nav className="tour-dots" aria-label="Tour steps" onKeyDown={onKeyDown}>
      {Array.from({ length: count }, (_, i) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed, their place is their name
          key={i}
          type="button"
          className="tour-dot"
          aria-label={`Step ${i + 1} of ${count}`}
          aria-current={i === at ? 'step' : undefined}
          tabIndex={i === at ? 0 : -1}
          onClick={() => go(i, true)}
        />
      ))}
    </nav>
  );
}

/** Skill Studio's mark on its tile, as its app icon draws it, until a studio can set its own. Decoration: the heading beside it names Design Hub. */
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
