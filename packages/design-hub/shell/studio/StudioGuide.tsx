// The studio page's Guide: how Design Hub fits together, drawn, and a
// reference a studio person comes back to: a day of work, who can do what,
// what starts where, sharing, where things live and how updates arrive. Its
// words are guide.ts; this draws them. The diagrams are plain HTML, so they
// reflow to one column on a phone and take the theme like the rest of the page.
import { Icon, type IconName } from '@kit/Icon';
import type { ReactNode } from 'react';
import {
  type Can,
  DAY,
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
  UPDATE_LANES,
  UPDATE_RULES,
} from './guide';
import './guide.css';

export function StudioGuide({ host }: { host: string }) {
  const hosts = hostsOf(host);
  return (
    <article className="sg" aria-labelledby="sg-title">
      <header className="sg-intro">
        <h2 id="sg-title">How Design Hub works</h2>
        <p>
          Claude builds prototypes on your Mac. You share them to the studio, where each client signs in on
          their own address and leaves comments. Their comments come back to Claude. This page is the map, and
          what to do each day.
        </p>
        <nav className="sg-toc" aria-label="On this page">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className="sg-toc-link" onClick={() => jump(s.id)}>
              {s.title}
            </button>
          ))}
        </nav>
      </header>

      <Section id="how">
        <WorkMap hosts={hosts} />
      </Section>

      <Section
        id="day"
        lede="From the studio page to the client’s comments and back. Claude runs every command and every git step."
      >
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
                {s.say ? <Say>{s.say}</Say> : null}
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        id="roles"
        lede="The owner runs the studio. Everyone else in it is a member. Clients only review."
      >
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
      </Section>

      <Section
        id="start"
        lede="Projects and clients start with a button that copies a prompt for Claude. A new Mac joins on its first Work on this."
      >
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
      </Section>

      <Section
        id="share"
        lede={`Say “Share this with the client.” Claude takes it from your Mac to ${hosts.client}/<project>/.`}
      >
        <Flow label="A share, step by step" steps={SHARE_FLOW} />
        <Gate />
        <ul className="sg-rules">
          {SHARE_RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </Section>

      <Section
        id="where"
        lede="Four places. Your Mac never holds a studio key: it works through the studio as you."
      >
        <ul className="sg-cards is-two">
          {PLACES.map((p) => (
            <li key={p.title} className="sg-card">
              <div className="sg-card-head">
                <h4>{p.title}</h4>
                <span className="sg-badge">{p.where}</span>
              </div>
              <p>{p.holds}</p>
              <p className="sg-card-who">{p.who}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="updates" lede="A release reaches projects and the studio site by two roads.">
        <div className="sg-lanes">
          {UPDATE_LANES.map((lane) => (
            <div key={lane.title} className="sg-lane">
              <h4>{lane.title}</h4>
              <Flow label={`How a release reaches ${lane.title.toLowerCase()}`} steps={lane.steps} />
            </div>
          ))}
        </div>
        <ul className="sg-rules">
          {UPDATE_RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </Section>

      <Section id="say" lede="Plain words work. These are the ones people use most.">
        <div className="sg-phrases">
          {PHRASES.map((g) => (
            <section key={g.group} className="sg-phrase-group" aria-label={g.group}>
              <h4>{g.group}</h4>
              <ul>
                {g.lines.map((line) => (
                  <li key={line}>
                    <Say>{line}</Say>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Section>
    </article>
  );
}

/** A section's heading takes its id's title from SECTIONS, so the jumps and the headings never disagree. */
function Section({ id, lede, children }: { id: SectionId; lede?: string; children: ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)?.title;
  return (
    <section id={`sg-${id}`} className="sg-section" aria-labelledby={`sg-${id}-title`}>
      <h3 id={`sg-${id}-title`}>{title}</h3>
      {lede ? <p className="sg-lede">{lede}</p> : null}
      {children}
    </section>
  );
}

/**
 * A jump to a section, in the panel that scrolls. The address keeps the
 * Guide's own hash, so a jump never changes the view. Focus follows, for the
 * keyboard; reduced motion jumps at once.
 */
function jump(id: SectionId) {
  const heading = document.getElementById(`sg-${id}-title`);
  if (!heading) return;
  const reduce =
    document.documentElement.dataset.motion === 'reduce' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  heading.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

/** Something to say to Claude, set as a quote. */
function Say({ children }: { children: string }) {
  return (
    <p className="sg-say">
      <Icon name="message-text-square-01" size={14} />
      <q>{children}</q>
    </p>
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

/** Steps in order, joined by arrows: across when wide, down on a phone. */
function Flow({ label, steps }: { label: string; steps: { title: string; body: string }[] }) {
  return (
    <ol className="sg-flow" aria-label={label}>
      {steps.map((s) => (
        <li key={s.title} className="sg-flow-step">
          <span className="sg-flow-title">{s.title}</span>
          <span className="sg-flow-body">{s.body}</span>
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
        <p>Where every prototype starts. Only the studio can open it: the site refuses it to a client.</p>
      </div>
      <div className="sg-gate-side">
        <span className="sg-gate-tag">Client-facing</span>
        <p>Turned on by its switch on the shared site. The client sees it and comments.</p>
      </div>
    </div>
  );
}

type MapPlace = { key: string; icon: IconName; title: string; where?: string; body: string };

/** The map: GitHub and your Mac, the studio site, the client; the arrows say what moves between them. */
function WorkMap({ hosts }: { hosts: { studio: string; client: string } }) {
  const nodes: Record<'mac' | 'gh' | 'studio' | 'client', MapPlace> = {
    mac: {
      key: 'mac',
      icon: 'laptop-01',
      title: 'Your Mac',
      body: 'Claude Code and a copy of the project. You build and look here.',
    },
    gh: {
      key: 'gh',
      icon: 'file-06',
      title: 'GitHub',
      body: 'One repo per project. Claude keeps your copy and everyone else’s in step.',
    },
    studio: {
      key: 'studio',
      icon: 'grid-01',
      title: 'The studio site',
      where: hosts.studio,
      body: 'Your team signs in here. It holds every client, its people, comments and shared work.',
    },
    client: {
      key: 'client',
      icon: 'users-01',
      title: 'The client',
      where: hosts.client,
      body: 'Signs in on their own address. Sees only what is client-facing and comments on it.',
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
