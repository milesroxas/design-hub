// The tour's pictures of the hub (Tour.tsx): each a small copy of a real page,
// drawn at 800 by 500 and scaled to the card that frames it, so the type stays
// sharp at any size and both themes come free from the hub's tokens. The
// content is made up and general. They are pictures, not controls: inert,
// hidden from assistive tech, and named once for it by the frame. This file
// holds the parts both tours draw with and a client's pictures; the studio's
// are in TourStudio.tsx.
import { Icon, type IconName } from '@kit/Icon';
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

/** The studio's name, as the pictures show it beside a studio member's (Tour.tsx provides it). */
export const StudioName = createContext('Your studio');
/** The studio's name inside a picture. */
export const useStudioName = () => useContext(StudioName);

/** The width each picture is drawn at, before it is scaled to its frame. */
const W = 800;
/** The app's sidebar, which a picture of the app drops in a frame narrower than NARROW (tour.css, data-narrow). */
const RAIL = 184;
const NARROW = 480;

/**
 * The card the pictures sit in. It stays on screen from step to step while the picture in it changes, and gives
 * the picture its scale: `--s` for the whole 800px drawing, `--s-crop` for one that drops the app's sidebar on a phone.
 */
export function Frame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setWidth(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = { '--s': width / W, '--s-crop': width / (W - RAIL) } as CSSProperties;
  return (
    <div className="tour-media" ref={frame} style={scale} data-narrow={width < NARROW || undefined}>
      {children}
    </div>
  );
}

/**
 * A picture of the hub, named once for assistive tech and hidden from it inside. `app`: a page with the app's
 * sidebar, which a phone's narrow frame leaves out. A picture with a dialog over the page keeps the whole drawing,
 * so the dialog stays whole.
 */
export function Shot({
  label,
  app = false,
  children,
}: {
  label: string;
  app?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="tm-shot" role="img" aria-label={label}>
      <div className="tm-stage" data-app={app || undefined} inert aria-hidden="true">
        {children}
      </div>
    </div>
  );
}

/* ── The app around each page ─────────────────────────── */

export type RailItem = { label: string; icon: IconName };

/** The sidebar: a way back, Search, the page's views (the first is current, with its jumps), and who is signed in. */
export function Rail({
  back,
  items,
  jumps,
  me,
}: {
  back?: string;
  items: RailItem[];
  jumps?: string[];
  me: [name: string, team: string];
}) {
  const [current, ...rest] = items;
  return (
    <div className="tm-rail">
      {back ? (
        <span className="tm-rail-link tm-back">
          <Icon name="arrow-left" size={16} />
          {back}
        </span>
      ) : null}
      <span className="tm-search">
        <Icon name="search-md" size={14} />
        Search
      </span>
      <span className="tm-rail-link" data-current>
        <Icon name={current.icon} size={16} />
        {current.label}
      </span>
      {jumps ? (
        <span className="tm-rail-sub">
          {jumps.map((j) => (
            <span key={j}>{j}</span>
          ))}
        </span>
      ) : null}
      {rest.map((v) => (
        <span key={v.label} className="tm-rail-link">
          <Icon name={v.icon} size={16} />
          {v.label}
        </span>
      ))}
      <span className="tm-me">
        <b>{me[0]}</b>
        <span>{me[1]}</span>
      </span>
    </div>
  );
}

/** A client's person, signed in on their hub. */
const CLIENT_ME: [string, string] = ['Alex Rivera', 'Northwind'];

export function App({ rail, bar, children }: { rail: ReactNode; bar: ReactNode; children: ReactNode }) {
  return (
    <div className="tm-app">
      {rail}
      <div className="tm-panel">
        <div className="tm-bar">{bar}</div>
        <div className="tm-body">{children}</div>
      </div>
    </div>
  );
}

/** A dialog over the page (the hub's peek): its bar, a reading column and a column of facts, and its foot. */
export function Modal({
  crumb,
  facts,
  foot,
  children,
}: {
  crumb: string;
  facts: [string, ReactNode][];
  foot: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div className="tm-scrim" />
      <div className="tm-modal">
        <div className="tm-modal-bar">
          <span className="tm-crumb">{crumb}</span>
          <span className="tm-modal-tools">
            <Icon name="chevron-down" size={16} className="tm-up" />
            <Icon name="chevron-down" size={16} />
            <Icon name="expand-01" size={16} />
            <Icon name="x-close" size={16} />
          </span>
        </div>
        <div className="tm-modal-body">
          <div className="tm-read">{children}</div>
          <dl className="tm-facts">
            {facts.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="tm-modal-foot">{foot}</div>
      </div>
    </>
  );
}

/** A primary button in a foot, with Return beside its label. */
export const Primary = ({ label }: { label: string }) => (
  <span className="tm-primary">
    {label} <kbd>↵</kbd>
  </span>
);

/* ── Projects ─────────────────────────────────────────── */

const PROJECTS = [
  'Mobile app',
  'Marketing site',
  'Brand refresh',
  'Help center',
  'Investor deck',
  'Design system',
];

export function ProjectsShot() {
  return (
    <Shot app label="The hub's Projects page: a card for each project, its name under a small pile of pages.">
      <App
        rail={<Rail items={[{ label: 'Projects', icon: 'grid-01' }]} me={CLIENT_ME} />}
        bar={<b>Projects</b>}
      >
        <ul className="hub-pile-grid tm-piles">
          {PROJECTS.map((name) => (
            <li key={name}>
              <span className="hub-card hub-pile">
                <span className="hub-pile-tray">
                  <span className="hub-sheet" data-j={2} />
                  <span className="hub-sheet" data-j={1} />
                  <span className="hub-sheet" data-j={0}>
                    <i className="tm-sk" />
                    <i className="tm-sk" />
                    <i className="tm-sk" />
                  </span>
                </span>
                <span className="hub-pile-foot">
                  <span className="hub-pile-name">{name}</span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      </App>
    </Shot>
  );
}

/* ── Milestones ───────────────────────────────────────── */

type Status = 'exploring' | 'review' | 'decided';
const STATUS: Record<Status, string> = { exploring: 'Exploring', review: 'In review', decided: 'Decided' };

type Ms = { title: string; status: Status; date: string; rows: { title: string; note?: string }[] };

const MILESTONES: Ms[] = [
  {
    title: 'Onboarding',
    status: 'exploring',
    date: '2 Dec',
    rows: [{ title: 'Welcome flow', note: 'Main' }, { title: 'Welcome flow, shorter' }, { title: 'Guide' }],
  },
  {
    title: 'Checkout',
    status: 'review',
    date: '28 Nov',
    rows: [{ title: 'Payment step', note: 'Main' }, { title: 'Guide' }],
  },
  { title: 'Account settings', status: 'decided', date: '14 Nov', rows: [] },
];

/** A status with its dot; `label` gives the dot other words (a client's Open). */
export function StatusOf({ status, label }: { status: Status; label?: string }) {
  return (
    <span className="tm-status" data-status={status}>
      {label ?? STATUS[status]}
    </span>
  );
}

/** A project's Milestones page. Studio's shows the way back to every client, and Client view in its bar. */
function MilestonesApp({ me = CLIENT_ME, studio = false }: { me?: [string, string]; studio?: boolean }) {
  return (
    <App
      rail={
        <Rail
          back={studio ? 'Clients' : 'Projects'}
          items={[{ label: 'Milestones', icon: 'target-04' }]}
          jumps={MILESTONES.map((m) => m.title)}
          me={me}
        />
      }
      bar={
        <>
          <b>Milestones</b>
          <span className="tm-tools">
            <span>
              <Icon name="filter-lines" size={14} />
              Filter
            </span>
            <span>
              <Icon name="sliders-04" size={14} />
              Display
            </span>
            {studio ? (
              <span>
                <Icon name="briefcase-01" size={14} />
                Client view
              </span>
            ) : null}
          </span>
        </>
      }
    >
      <div className="tm-groups">
        {MILESTONES.map((m) => (
          <div key={m.title} className="tm-group">
            <span className="tm-ms" data-folded={m.rows.length ? undefined : true}>
              <Icon name="chevron-down" size={14} />
              <b>{m.title}</b>
              <StatusOf status={m.status} />
              <span className="tm-date">{m.date}</span>
            </span>
            {m.rows.map((r) => (
              <span key={r.title} className="tm-child">
                <span>{r.title}</span>
                <span className="tm-note">{r.note}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </App>
  );
}

export function MilestonesShot() {
  return (
    <Shot
      app
      label="A project's Milestones page: each milestone with where it stands and its date, its prototypes listed under it."
    >
      <MilestonesApp />
    </Shot>
  );
}

/* ── A milestone's home ───────────────────────────────── */

/** Studio's switch at the end of a prototype's row: Internal wears amber, Client-facing is on. */
function Audience({ client }: { client: boolean }) {
  return (
    <span className="tm-audience">
      {client ? (
        <span className="tm-aud-word">Client-facing</span>
      ) : (
        <span className="tm-internal">Internal</span>
      )}
      <span className="tm-switch" data-on={client || undefined} />
    </span>
  );
}

/**
 * A milestone's home over its list. `studio` is Studio's view of it: each prototype ends on its audience switch,
 * Main already shown to the client and the newer take still Internal.
 */
export function MilestoneHome({ studio = false, me }: { studio?: boolean; me?: [string, string] }) {
  return (
    <>
      <MilestonesApp studio={studio} me={me} />
      <Modal
        crumb="Milestone"
        facts={[
          ['Status', <StatusOf key="s" status="exploring" />],
          ['Track', 'Product'],
          ['Updated', '2 Dec'],
        ]}
        foot={
          <>
            <span>Guide</span>
            <Primary label="Open Main" />
          </>
        }
      >
        <b className="tm-read-title">Onboarding</b>
        <p>A first run that shows a new person what the app does before it asks them for anything.</p>
        <span className="tm-label">What we're testing</span>
        <p>Can someone reach their first result in under a minute, without help?</p>
        <hr />
        <b className="tm-mp-title">Prototypes</b>
        <span className="tm-mp tm-mp-row">
          <span>
            <span className="tm-eyebrow">Main</span>
            <b>Welcome flow</b>
            <span className="tm-mp-line">
              Three steps, one question each, and a finish that shows the result.
            </span>
          </span>
          {studio ? <Audience client /> : null}
        </span>
        <span className="tm-mp tm-mp-row">
          <span>
            <b>Welcome flow, shorter</b>
            <span className="tm-mp-line">The same flow in two steps.</span>
          </span>
          {studio ? <Audience client={false} /> : <StatusOf status="exploring" />}
        </span>
      </Modal>
    </>
  );
}

export function HomeShot() {
  return (
    <Shot label="A milestone's home, open over the list: what it's testing, its prototypes with Main first, and Open Main.">
      <MilestoneHome />
    </Shot>
  );
}

/* ── A prototype, with comments ───────────────────────── */

/** A prototype as its bare frame: grey blocks where its content goes, so the comments on it are what reads. */
function Skeleton() {
  return (
    <div className="tm-proto">
      <div className="tm-proto-nav">
        <i className="tm-sk tm-sk-logo" />
        <span>
          <i className="tm-sk" />
          <i className="tm-sk" />
          <i className="tm-sk" />
        </span>
      </div>
      <div className="tm-proto-hero">
        <i className="tm-sk tm-sk-h" />
        <i className="tm-sk tm-sk-h tm-sk-short" />
        <i className="tm-sk tm-sk-p" />
        <i className="tm-sk tm-sk-p tm-sk-short" />
        <i className="tm-sk tm-sk-btn" />
      </div>
      <div className="tm-proto-cards">
        {[0, 1, 2].map((i) => (
          <span key={i} className="tm-proto-card" data-i={i}>
            <i className="tm-sk tm-sk-img" />
            <i className="tm-sk tm-sk-p" />
            <i className="tm-sk tm-sk-p tm-sk-short" />
          </span>
        ))}
      </div>
    </div>
  );
}

export type Message = { initials: string; name: string; when: string; text: string; studio?: boolean };

/**
 * A prototype in comment mode: the open thread's pin on the middle card and its card beside it, a resolved pin on
 * the heading, the comment bar and the comment button. `internal`: the open thread is Studio's own, in amber.
 */
export function Commented({ internal = false, messages }: { internal?: boolean; messages: Message[] }) {
  return (
    <>
      <Skeleton />
      <span className="tm-pin tm-pin-1" data-internal={internal || undefined}>
        1
      </span>
      <span className="tm-pin tm-pin-2" data-resolved>
        <Icon name="check" size={12} />
      </span>
      <div className="tm-card">
        <div className="tm-card-head">
          <span className="tm-no" data-internal={internal || undefined}>
            1
          </span>
          <b>Comment</b>
          <span className="tm-aud" data-internal={internal || undefined}>
            {internal ? 'Internal' : 'Client-facing'}
          </span>
          <span className="tm-resolve">
            <Icon name="check" size={14} />
            Resolve
          </span>
        </div>
        <div className="tm-card-body">
          {messages.map((m) => (
            <div key={m.name} className="tm-msg">
              <span className="tm-avatar" data-studio={m.studio || undefined}>
                {m.initials}
              </span>
              <span>
                <span className="tm-msg-head">
                  <b>{m.name}</b>
                  <span>{m.when}</span>
                </span>
                <span className="tm-text">{m.text}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="tm-card-foot">
          <span className="tm-field">Reply</span>
        </div>
      </div>
      <div className="tm-rv-bar">
        <span className="tm-toggle">
          <span data-on>
            <Icon name="target-04" size={14} />
            Pin
          </span>
          <span>
            <Icon name="file-06" size={14} />
            Page
          </span>
        </span>
        <i className="tm-rule" />
        <Icon name="chevron-left" size={14} className="tm-dim" />
        <span className="tm-count">1 open</span>
        <Icon name="chevron-right" size={14} className="tm-dim" />
        <i className="tm-rule" />
        <Icon name="dots-horizontal" size={14} className="tm-dim" />
        <Icon name="x-close" size={14} className="tm-dim" />
      </div>
      <span className="tm-launch">
        <Icon name="message-text-square-01" size={18} />
      </span>
    </>
  );
}

export function PrototypeShot() {
  return (
    <Shot label="A prototype with comments on: a numbered pin on the design, its thread open beside it, and the comment bar below.">
      <Commented
        messages={[
          {
            initials: 'AR',
            name: 'Alex Rivera',
            when: '2m',
            text: 'Could this heading fit on one line on a phone?',
          },
          {
            initials: 'DL',
            name: 'Dana Lee',
            when: 'now',
            text: 'Yes. Trying a shorter line in the next version.',
            studio: true,
          },
        ]}
      />
    </Shot>
  );
}
