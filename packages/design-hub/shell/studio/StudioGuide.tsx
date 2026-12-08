// The studio page's Guide: how Design Hub fits together, drawn, and a
// reference a studio person comes back to: a day of work, who can do what,
// what starts where, sharing, where things live and how updates arrive. Its
// words are guide.ts; this draws them. It reads as a walkthrough does
// (../Guide.tsx): the title, then the sections, with On this page in a rail at
// the right that follows the reader, above the text on a narrow screen. The
// detail a first read can skip folds under its section (More). The
// diagrams are plain HTML, so they reflow to one column on a phone and take
// the theme like the rest of the page. Every prompt is a card that copies it.
import { Icon, type IconName } from '@kit/Icon';
import { type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import { ByHand, usePromptCopy } from '../AgentPrompt';
import {
  type Can,
  DAY,
  type FlowStep,
  hostsOf,
  PHRASES,
  PLACES,
  ROLES,
  ROLES_NOTE,
  SECTIONS,
  type SectionId,
  SHARE_FLOW,
  SHARE_RULES,
  STARTS,
  slotsOf,
  UPDATE_LANES,
  UPDATE_PROMPT,
  UPDATE_RULES,
} from './guide';
import '../guide.css';
import './guide.css';

const headingId = (id: SectionId) => `sg-${id}`;

export function StudioGuide({ host }: { host: string }) {
  const hosts = hostsOf(host);
  const current = useCurrentSection();
  return (
    <div className="doc-layout sg">
      <header className="doc-head sg-head">
        <h2 className="doc-title">How Design Hub works</h2>
        <p className="sg-lede">
          Claude builds prototypes on your Mac. You share them to the studio. Clients sign in on their own
          address and comment, and Claude works from what they say.
        </p>
      </header>
      <nav className="doc-toc" aria-label="Contents">
        <p className="doc-toc-label">On this page</p>
        <ol>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${headingId(s.id)}`}
                aria-current={current === headingId(s.id) ? 'location' : undefined}
                onClick={(e) => jump(e, s.id)}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="sg-body">
        <Section id="how">
          <WorkMap hosts={hosts} />
        </Section>

        <Section id="day" lede="Claude runs every command and every git step. You pick, look and decide.">
          <ol className="sg-steps">
            {DAY.map((s, i) => (
              <li key={s.title} className="sg-step">
                <span className="sg-step-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="sg-step-body">
                  <div className="sg-step-head">
                    <h4>{s.title}</h4>
                    <span className="sg-badge">{s.place}</span>
                  </div>
                  <p>{s.body}</p>
                  {s.say ? <PromptCard prompt={s.say} /> : null}
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section
          id="roles"
          lede="The owner runs the studio. Everyone else in it is a member. Clients review."
        >
          <More label="See what each can do">
            <div className="sg-table-wrap">
              <table className="sg-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">What</span>
                    </th>
                    <th scope="col">Owner</th>
                    <th scope="col">Member</th>
                    <th scope="col">Client</th>
                  </tr>
                </thead>
                <tbody>
                  {ROLES.map((r) => (
                    <tr key={r.what}>
                      <th scope="row">{r.what}</th>
                      <Cell can={r.owner} />
                      <Cell can={r.member} />
                      <Cell can={r.client} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="sg-note">{ROLES_NOTE}</p>
          </More>
        </Section>

        <Section
          id="start"
          lede="New project, New client and Work on this each copy a prompt. Paste it into Claude."
        >
          <More label="See the steps">
            <ul className="sg-cards">
              {STARTS.map((s) => (
                <li key={s.title} className="sg-card">
                  <div className="sg-card-head">
                    <h4>{s.title}</h4>
                    <span className="sg-badge">{s.who}</span>
                  </div>
                  <ol className="sg-list">
                    {s.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </li>
              ))}
            </ul>
          </More>
        </Section>

        <Section id="share" lede={`One prompt takes it from your Mac to ${hosts.client}/<project>/.`}>
          <Gate />
          <Rules lines={SHARE_RULES} />
          <More label="See a share step by step">
            <Flow label="A share, step by step" steps={SHARE_FLOW} />
          </More>
        </Section>

        <Section id="where" lede="Your Mac never holds a studio key. Claude works through the studio as you.">
          <More label="See all four">
            <ul className="sg-cards is-two">
              {PLACES.map((p) => (
                <li key={p.title} className="sg-card">
                  <div className="sg-card-head">
                    <h4>{p.title}</h4>
                    <span className="sg-badge">{p.where}</span>
                  </div>
                  <p>{p.holds}</p>
                </li>
              ))}
            </ul>
          </More>
        </Section>

        <Section id="updates" lede="A release reaches projects and the studio site by two roads.">
          <Rules lines={UPDATE_RULES} />
          <More label="See how a release arrives">
            <div className="sg-lanes">
              {UPDATE_LANES.map((lane) => (
                <div key={lane.title} className="sg-lane">
                  <h4>{lane.title}</h4>
                  <Flow label={`How a release reaches ${lane.title.toLowerCase()}`} steps={lane.steps} />
                </div>
              ))}
            </div>
            <div className="sg-lane">
              <h4>The owner updates the studio with</h4>
              <PromptCard prompt={UPDATE_PROMPT} />
            </div>
          </More>
        </Section>

        <Section id="say" lede="Plain words work. Press a card to copy it, then fill in the grey parts.">
          <div className="sg-phrases">
            {PHRASES.map((g) => (
              <section key={g.group} className="sg-phrase-group" aria-label={g.group}>
                <h4>{g.group}</h4>
                <ul>
                  {g.lines.map((line) => (
                    <li key={line}>
                      <PromptCard prompt={line} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

/** A section's heading takes its title from SECTIONS, so On this page and the headings never disagree. */
function Section({ id, lede, children }: { id: SectionId; lede?: string; children: ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)?.title;
  return (
    <section className="sg-section" aria-labelledby={headingId(id)}>
      <h3 id={headingId(id)} tabIndex={-1}>
        {title}
      </h3>
      {lede ? <p className="sg-lede">{lede}</p> : null}
      {children}
    </section>
  );
}

/**
 * Detail a reader can skip on a first read, folded under its section: a
 * native disclosure, so the keyboard, a screen reader and find in page all
 * work, and it opens at once, with no height animation to wait through.
 */
function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="sg-more">
      <summary>
        <Icon name="chevron-right" size={14} />
        {label}
      </summary>
      <div className="sg-more-body">{children}</div>
    </details>
  );
}

/**
 * The heading the reader is in, as the walkthrough works it out: the last
 * one above the top third of the viewport. Captured, so the panel's own
 * scroll counts as well as the page's (under 1024px the page scrolls).
 */
function useCurrentSection(): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const heads = Array.from(document.querySelectorAll<HTMLElement>('.sg-section > h3'));
    if (!heads.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = innerHeight / 3;
      let found: string | null = null;
      for (const h of heads) {
        if (h.getBoundingClientRect().top <= line) found = h.id;
        else break;
      }
      setCurrent(found);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return current;
}

/**
 * A line of On this page: scrolls to its section in the panel that scrolls.
 * The address keeps the Guide's own hash, so a jump never changes the view.
 * Focus follows, for the keyboard; reduced motion jumps at once.
 */
function jump(e: MouseEvent, id: SectionId) {
  e.preventDefault();
  const heading = document.getElementById(headingId(id));
  if (!heading) return;
  const reduce =
    document.documentElement.dataset.motion === 'reduce' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  heading.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  heading.focus({ preventScroll: true });
}

/** How long a card says Copied before it reads as a prompt again. */
const COPIED_MS = 1600;

/**
 * A prompt as a card: the whole card copies it. The parts the reader fills in
 * are marked, and copied as they are, brackets and all, so Claude sees what is
 * missing. Where the clipboard is out of reach the prompt opens in a field to
 * copy by hand, as every prompt on the studio page does.
 */
function PromptCard({ prompt }: { prompt: string }) {
  const [copied, copy] = usePromptCopy(prompt, COPIED_MS);
  if (copied === 'by hand')
    return (
      <div className="sg-prompt-by-hand agent-prompt">
        <ByHand prompt={prompt} />
      </div>
    );
  const done = copied === 'yes';
  return (
    <button
      type="button"
      className="sg-prompt"
      aria-description="Copies it to paste into Claude"
      data-copied={done || undefined}
      onClick={copy}
    >
      <span className="sg-prompt-text">
        {slotsOf(prompt).map((part, i) =>
          part.slot ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string, in order
            <span key={i} className="sg-slot">
              {part.text.slice(1, -1)}
            </span>
          ) : (
            part.text
          ),
        )}
      </span>
      <span className="sg-prompt-act" aria-live="polite">
        <Icon name={done ? 'check' : 'copy-01'} size={14} />
        {done ? 'Copied' : 'Copy'}
      </span>
    </button>
  );
}

/** Short lines on quiet dots. */
function Rules({ lines }: { lines: string[] }) {
  return (
    <ul className="sg-rules">
      {lines.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}

/** A cell of the roles table: a check, a dash, or a short word. Each says itself to a screen reader. */
function Cell({ can }: { can: Can }) {
  if (typeof can === 'string')
    return (
      <td>
        <span className="sg-can is-some">{can}</span>
      </td>
    );
  return (
    <td>
      {can ? (
        <Icon name="check" size={16} className="sg-can is-yes" label="Yes" />
      ) : (
        <span className="sg-can is-no" role="img" aria-label="No" />
      )}
    </td>
  );
}

/** Steps in order, joined by chevrons: across when wide, down on a phone. */
function Flow({ label, steps }: { label: string; steps: FlowStep[] }) {
  return (
    <ol className="sg-flow" aria-label={label}>
      {steps.map((s) => (
        <li key={s.title} className="sg-flow-step">
          <span className="sg-flow-title">{s.title}</span>
          {s.body ? <span className="sg-flow-body">{s.body}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** After a share: a prototype is internal or client-facing, and only the second reaches a client. */
function Gate() {
  return (
    <div className="sg-gate">
      <div className="sg-gate-side is-internal">
        <span className="sg-gate-tag">Internal</span>
        <p>Every prototype starts here. A client can’t open it.</p>
      </div>
      <div className="sg-gate-side">
        <span className="sg-gate-tag">Client-facing</span>
        <p>Its switch is on. The client sees it and can comment.</p>
      </div>
    </div>
  );
}

type MapPlace = { key: string; icon: IconName; title: string; where?: string; body: string };

/** The map: GitHub and your Mac, the studio site, the client; the arrows say what moves between them. */
function WorkMap({ hosts }: { hosts: { studio: string; client: string } }) {
  const nodes: Record<'mac' | 'gh' | 'studio' | 'client', MapPlace> = {
    gh: { key: 'gh', icon: 'file-06', title: 'GitHub', body: 'One repo per project.' },
    mac: {
      key: 'mac',
      icon: 'laptop-01',
      title: 'Your Mac',
      body: 'Claude Code and your copy. You build here.',
    },
    studio: {
      key: 'studio',
      icon: 'grid-01',
      title: 'The studio site',
      where: hosts.studio,
      body: 'Every client, person, comment and share.',
    },
    client: {
      key: 'client',
      icon: 'users-01',
      title: 'The client',
      where: hosts.client,
      body: 'Sees what is client-facing.',
    },
  };
  return (
    <figure className="sg-map">
      <figcaption className="sr-only">
        Your Mac pulls and pushes the project on GitHub, and shares it to the studio site. The client reviews
        it on the studio site, and their comments come back to your Mac.
      </figcaption>
      <MapNode node={nodes.gh} />
      <Link area="l0" ahead="Pull and push" back="" vertical />
      <MapNode node={nodes.mac} />
      <Link area="l1" ahead="Share" back="Comments" />
      <MapNode node={nodes.studio} />
      <Link area="l2" ahead="Review" back="Comments" />
      <MapNode node={nodes.client} />
    </figure>
  );
}

function MapNode({ node }: { node: MapPlace }) {
  return (
    <div className="sg-node" style={{ gridArea: node.key }}>
      <span className="sg-node-icon">
        <Icon name={node.icon} size={16} />
      </span>
      <span className="sg-node-title">{node.title}</span>
      {node.where ? <span className="sg-node-where">{node.where}</span> : null}
      <span className="sg-node-body">{node.body}</span>
    </div>
  );
}

/** An arrow between two places, with what moves along it, and what comes back when anything does. */
function Link({
  area,
  ahead,
  back,
  vertical,
}: {
  area: string;
  ahead: string;
  back: string;
  vertical?: boolean;
}) {
  return (
    <div
      className="sg-link"
      data-vertical={vertical || undefined}
      style={{ gridArea: area }}
      aria-hidden="true"
    >
      <span className="sg-link-line is-ahead">
        <span>{ahead}</span>
      </span>
      {back ? (
        <span className="sg-link-line is-back">
          <span>{back}</span>
        </span>
      ) : null}
    </div>
  );
}
