// The studio tour's pictures (Tour.tsx): the studio hub's clients, a client's
// home, a milestone's audience switches, a review in internal comments, and a
// project's Work on this. Drawn with TourMedia.tsx's parts, the same way.
import { Icon } from '@kit/Icon';
import {
  App,
  Commented,
  MilestoneHome,
  Modal,
  Primary,
  Rail,
  Shot,
  StatusOf,
  useStudioName,
} from './TourMedia';

/** A studio member, signed in on the studio hub, beside the studio's own name. */
const useStudioMe = (): [string, string] => ['Jordan Park', useStudioName()];

type Client = { name: string; host: string; projects: { name: string; note: string }[] };

const CLIENTS: Client[] = [
  {
    name: 'Northwind Health',
    host: 'northwind.example.com',
    projects: [
      { name: 'Patient portal', note: 'Shared by Dana Lee, 2 days ago' },
      { name: 'Marketing site', note: 'Shared by Jordan Park, today' },
      { name: 'Brand refresh', note: 'Not shared yet' },
    ],
  },
  {
    name: 'Acme Freight',
    host: 'acme.example.com',
    projects: [{ name: 'Driver app', note: 'Shared by Dana Lee, 19 days ago' }],
  },
  { name: 'Harbor Bank', host: 'harbor.example.com', projects: [] },
];

/** The studio hub: every client, its address, and its projects hung under it. */
function ClientsApp() {
  const me = useStudioMe();
  return (
    <App
      rail={
        <Rail
          items={[
            { label: 'Clients', icon: 'briefcase-01' },
            { label: 'Team', icon: 'users-01' },
            { label: 'Guide', icon: 'help-circle' },
          ]}
          jumps={CLIENTS.map((c) => c.name)}
          me={me}
        />
      }
      bar={
        <>
          <b>Clients</b>
          <span className="tm-primary tm-new">
            <Icon name="plus" size={14} />
            New client
          </span>
        </>
      }
    >
      <div className="tm-groups">
        {CLIENTS.map((c) => (
          <div key={c.name} className="tm-group">
            <span className="tm-ms tm-client" data-folded={c.projects.length ? undefined : true}>
              <Icon name="chevron-down" size={14} />
              <b>{c.name}</b>
              <span className="tm-host">{c.host}</span>
            </span>
            {c.projects.map((p) => (
              <span key={p.name} className="tm-child tm-client">
                <span>{p.name}</span>
                <span className="tm-note">{p.note}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </App>
  );
}

export function ClientsShot() {
  return (
    <Shot
      app
      label="The studio hub's Clients page: each client with its address, and its projects under it with who shared them."
    >
      <ClientsApp />
    </Shot>
  );
}

const PEOPLE = [
  { name: 'Alex Rivera', email: 'alex@northwind.example', until: 'Until 11 Mar' },
  { name: 'Sam Ortiz', email: 'sam@northwind.example', until: 'Until 2 Apr' },
];

export function ClientHomeShot() {
  const [client] = CLIENTS;
  return (
    <Shot label="A client's home: its projects as tiles, the people who can sign in, and its address.">
      <ClientsApp />
      <Modal
        crumb="Client"
        facts={[
          [
            'Address',
            <span key="a" className="tm-mono">
              {client.host}
            </span>,
          ],
          ['Status', <StatusOf key="s" status="decided" label="Open" />],
        ]}
        foot={
          <>
            <span />
            <Primary label="Open hub" />
          </>
        }
      >
        <b className="tm-read-title">{client.name}</b>
        <span className="tm-label">Projects</span>
        <span className="tm-tiles">
          {client.projects.slice(0, 2).map((p) => (
            <span key={p.name} className="tm-tile">
              <b>{p.name}</b>
              <span>
                {p.note.replace(/^Shared by [^,]+, /, 'Shared ')}
                <Icon name="arrow-right" size={14} />
              </span>
            </span>
          ))}
        </span>
        <span className="tm-label">People</span>
        {PEOPLE.map((p) => (
          <span key={p.name} className="tm-person">
            <b>{p.name}</b>
            <span>{p.email}</span>
            <span>{p.until}</span>
          </span>
        ))}
      </Modal>
    </Shot>
  );
}

export function AudienceShot() {
  const me = useStudioMe();
  return (
    <Shot label="A milestone's home in the studio's view: Main is Client-facing, and the newer take is still Internal.">
      <MilestoneHome studio me={me} />
    </Shot>
  );
}

export function TeamShot() {
  return (
    <Shot label="A prototype with an internal comment open: an amber pin and an Internal thread between two studio members.">
      <Commented
        internal
        messages={[
          {
            initials: 'JP',
            name: 'Jordan Park',
            when: '5m',
            text: 'The cards sit 4px off the grid. Fix before we show Northwind?',
            studio: true,
          },
          {
            initials: 'DL',
            name: 'Dana Lee',
            when: 'now',
            text: 'On it. Fixed in the next version.',
            studio: true,
          },
        ]}
      />
    </Shot>
  );
}

const PROTOTYPES = [
  {
    name: 'Welcome flow',
    line: 'Three steps, one question each.',
    milestone: 'Onboarding',
    status: 'exploring',
  },
  {
    name: 'Payment step',
    line: 'Card, wallet and invoice in one form.',
    milestone: 'Checkout',
    status: 'review',
  },
  { name: 'Profile', line: 'Every setting on one page.', milestone: 'Account settings', status: 'decided' },
] as const;

export function WorkShot() {
  return (
    <Shot label="A project's home in the studio hub, with Work on this, which copies a prompt for Claude Code.">
      <ClientsApp />
      <Modal
        crumb="Project"
        facts={[
          ['Client', 'Northwind Health'],
          ['Shared by', 'Dana Lee, 2 days ago'],
          [
            'Address',
            <span key="a" className="tm-mono">
              northwind.example.com/patient-portal/
            </span>,
          ],
        ]}
        foot={
          <>
            <span className="tm-hint">Copies a prompt to paste into Claude Code</span>
            <span className="tm-foot-actions">
              <span className="tm-secondary">Open</span>
              <span className="tm-primary">
                <Icon name="copy-01" size={14} />
                Work on this
              </span>
            </span>
          </>
        }
      >
        <b className="tm-read-title">Patient portal</b>
        <span className="tm-label">Prototypes</span>
        {PROTOTYPES.map((p) => (
          <span key={p.name} className="tm-proto-row">
            <b>{p.name}</b>
            <span className="tm-mp-line">{p.line}</span>
            <span>{p.milestone}</span>
            <StatusOf status={p.status} />
          </span>
        ))}
      </Modal>
    </Shot>
  );
}
