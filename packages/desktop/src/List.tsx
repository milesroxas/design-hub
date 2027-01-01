// The list at the window's left, as the work is: one studio or what is in none, its clients, their
// projects, and each project's prototypes and presentations. A chat shows here only when it is about
// none of them. It is the window's own paper, and its first line is level with the title of the panel
// beside it.

import { memo } from 'react';
import { version } from '../package.json';
import { call, type Known, type Shelf, type Studio } from './api.ts';
import { Chevron, Sliders } from './icons.tsx';
import {
  ago,
  byNeed,
  type Chat,
  firstOf,
  type Here,
  LEFT,
  listOf,
  looseChats,
  OTHERS,
  pageOf,
  shelfOf,
  studioOf,
  type Work,
  workOf,
} from './library.ts';
import { Sign, Stands } from './Marks.tsx';
import { type Group, Menu } from './Menu.tsx';
import type { Doable } from './steps.ts';
import type { Tree } from './useTree.ts';

/** What a page of pictures is of: every client, one client, or one project by its folder. */
export type Place = { client: string; project: string };

/** The app's own pages. */
export type Page = 'settings' | 'news';

type Props = {
  known: readonly Known[];
  studios: readonly Studio[];
  shelves: readonly Shelf[];
  chats: readonly Chat[];
  tree: Tree;
  /** The open chat, or null while a page is open. */
  here: Here | null;
  place: Place | null;
  /** The app's page that is open. */
  page: Page | null;
  /** How many studios and projects are on an older Design Hub. */
  behind: number;
  /** What the studio can make or bring here, or null with no studio. */
  adds: Group[] | null;
  onPage: (page: Page) => void;
  onChat: (chat: Chat) => void;
  onPlace: (to: Place) => void;
  onPrototype: (folder: string, slug: string) => void;
  onFolder: () => void;
};

const openPage = ({ host }: Studio) => void call('open_studio', { host }).catch(() => null);

/** The studio's clients that have a project on this Mac. */
export function clientsIn(known: readonly Known[], studio: Studio) {
  const all = new Map(
    known.flatMap(({ link, client }) =>
      link?.id === studio.id ? [[link.client, client ?? link.client] as const] : [],
    ),
  );
  return [...all].map(([client, name]) => ({ client, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The ways a project of the studio gets to this Mac. */
export function addsTo(
  studio: Studio,
  clients: { client: string }[],
  at: Known | undefined,
  ask: (ask: Doable) => void,
): Group[] {
  const mine = clients.find(({ client }) => at?.link?.id === studio.id && client === at.link.client);
  const client = (mine ?? clients[0])?.client;
  return [
    {
      name: 'Make',
      acts: [
        {
          label: 'New project…',
          off: !client,
          note: client ? undefined : 'Needs a client first',
          does: () => client && ask({ do: 'new-project', studio: studio.host, client }),
        },
        ...(studio.owned
          ? [{ label: 'New client…', does: () => ask({ do: 'new-client', studio: studio.host }) }]
          : []),
      ],
    },
    {
      name: 'Bring to this Mac',
      acts: [
        // Its page lists them all, and Work on this there comes back to the app.
        { label: 'A project from the studio…', does: () => openPage(studio) },
      ],
    },
  ];
}

/** Whose work the list is, and the way to another studio's. */
function Whose({ known, studios, chats, tree }: Props) {
  const { studio, left, pick } = tree;
  if (studios.length === 0) return <h2 className="side__name">Projects</h2>;
  const waits = known.filter((k) => chats.some((c) => c.state === 'waiting' && c.folder === k.folder));
  const elsewhere = waits.some((k) => studioOf(k, studios) !== studio);
  /** A studio, or what is in none. */
  const to = (one?: Studio) => {
    const { id, name } = one ?? LEFT;
    const mine = waits.filter((k) => studioOf(k, studios) === one).map((k) => k.folder);
    const count = chats.filter((c) => c.state === 'waiting' && mine.includes(c.folder)).length;
    return {
      label: name,
      on: one === studio,
      note: count > 0 ? `${count} ${count === 1 ? 'needs' : 'need'} you` : undefined,
      does: () => pick(id),
    };
  };
  return (
    <Menu
      label="Studio"
      align="start"
      className="client"
      groups={[
        ...(studios.length > 1 || left ? [{ name: 'Studios', acts: studios.map(to) }] : []),
        ...(left ? [{ acts: [to()] }] : []),
        ...(studio
          ? [
              {
                acts: [
                  { label: 'Open the studio page', note: 'In your browser', does: () => openPage(studio) },
                ],
              },
            ]
          : []),
      ]}
    >
      <span className="client__name">
        {studio && <span className="sr-only">Studio: </span>}
        {(studio ?? LEFT).name}
      </span>
      {elsewhere && (
        <>
          <span className="sr-only">. Claude needs you in another part of the list</span>
          <Sign state="waiting" />
        </>
      )}
      <Chevron />
    </Menu>
  );
}

/** What is in a project, or the chats that are in none: the first few, then the rest when asked. */
function Lines({
  id,
  all,
  tree,
  onLine,
  nested = false,
}: {
  id: string;
  all: Work[];
  tree: Tree;
  onLine: (to: Work['to']) => void;
  nested?: boolean;
}) {
  const first = firstOf(all);
  const whole = tree.whole[id] ?? false;
  return (
    <ul className="side__work" data-nested={nested || undefined}>
      {(whole ? all : first).map((w) => (
        <li key={w.id}>
          <button
            type="button"
            className="side__row"
            aria-current={w.on ? 'page' : undefined}
            onClick={() => onLine(w.to)}
          >
            <span>{w.title}</span>
            {w.state !== 'quiet' && <Stands state={w.state} />}
            {w.state === 'quiet' && w.at > 0 && <span className="side__note">{ago(w.at)}</span>}
          </button>
        </li>
      ))}
      {first.length < all.length && (
        <li>
          <button
            type="button"
            className="side__row side__more"
            aria-expanded={whole}
            onClick={() => tree.unfold(id, !whole)}
          >
            {whole ? 'Show fewer' : `Show ${all.length - first.length} more`}
          </button>
        </li>
      )}
    </ul>
  );
}

function Project({ of, other, ...props }: Props & { of: Known; other: boolean }) {
  const { known, shelves, chats, tree, here, place, onPlace, onChat, onPrototype } = props;
  const { folder, label } = of;
  const open = tree.open[folder] ?? false;
  const inside = here?.folder === folder;
  const [worst] = open ? [] : chats.filter((c) => c.folder === folder).sort(byNeed);
  const work = open ? workOf(shelfOf(shelves, folder), chats, here) : [];
  return (
    <li>
      <div className="side__project" data-on={place?.project === folder || (inside && !open) || undefined}>
        <button
          type="button"
          className="side__fold"
          aria-expanded={open}
          aria-label={`What is in ${label}`}
          onClick={() => tree.fold(folder, !open)}
        >
          <Chevron />
        </button>
        <button
          type="button"
          className="side__row"
          aria-current={place?.project === folder ? 'page' : inside && !open ? 'true' : undefined}
          onClick={() => onPlace(pageOf(known, of))}
        >
          <span>{label}</span>
          {other && of.client && <span className="side__note">{of.client}</span>}
          {worst && <Stands state={worst.state} />}
        </button>
      </div>
      {open && work.length === 0 && <p className="side__none">No prototypes yet</p>}
      {open && work.length > 0 && (
        <Lines
          id={folder}
          all={work}
          tree={tree}
          nested
          onLine={(to) => ('chat' in to ? onChat(to.chat) : onPrototype(folder, to.slug))}
        />
      )}
    </li>
  );
}

export const List = memo(function List(props: Props) {
  const { known, studios, chats, tree, here, page, behind, adds, onPage, onChat, onFolder } = props;
  const loose = looseChats(chats, here);
  const folder = { label: 'A folder on this Mac…', does: onFolder };
  const bring = adds?.at(-1);
  const groups: Group[] =
    adds && bring
      ? [...adds.slice(0, -1), { ...bring, acts: [...bring.acts, folder] }]
      : [{ name: 'Bring to this Mac', acts: [folder] }];
  return (
    <nav className="side" aria-label="Projects">
      <div className="side__top">
        <Whose {...props} />
        <Menu label="Add" className="button" groups={groups}>
          Add
        </Menu>
      </div>
      <div className="side__scroll">
        {listOf(known, chats, studios, tree.studio).map((group) => (
          <section key={group.id}>
            {/* With no studio and no client, the name over the list is theirs. */}
            {(tree.studio || group.name !== 'Projects') && <h2>{group.name}</h2>}
            <ul>
              {group.projects.map((p) => (
                <Project key={p.folder} {...props} of={p} other={group.id === OTHERS.id} />
              ))}
            </ul>
          </section>
        ))}
        {loose.length > 0 && (
          <section>
            <h2>Chats</h2>
            <Lines id="chats" all={loose} tree={tree} onLine={(to) => 'chat' in to && onChat(to.chat)} />
          </section>
        )}
      </div>
      <div className="side__foot">
        <button
          type="button"
          className="side__version"
          onClick={() => onPage('news')}
          aria-label={`What’s new, version ${version}`}
          aria-current={page === 'news' ? 'page' : undefined}
        >
          v{version}
        </button>
        {behind > 0 && page !== 'settings' && (
          <button type="button" className="side__version side__behind" onClick={() => onPage('settings')}>
            {behind} {behind === 1 ? 'update' : 'updates'}
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          onClick={() => onPage('settings')}
          aria-label="Settings"
          aria-keyshortcuts="Meta+,"
          aria-current={page === 'settings' ? 'page' : undefined}
        >
          <Sliders />
        </button>
      </div>
    </nav>
  );
});
