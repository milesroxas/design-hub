// The list at the window's left: whose work it is, that client's projects, and every chat. It is the
// window's own paper, and its first line is level with the Mac's window buttons.

import { memo } from 'react';
import { version } from '../package.json';
import type { Known, Shelf } from './api.ts';
import { Chevron, Folder, Grid, NewChat, Search, Sliders } from './icons.tsx';
import {
  ALL,
  ago,
  byNeed,
  type Chat,
  type Client,
  clientId,
  clientsOf,
  grouped,
  ofClient,
  placeOf,
  projectsOf,
  prototypeOf,
} from './library.ts';
import { Face, Stands } from './Marks.tsx';
import { type Act, Menu } from './Menu.tsx';

/** What a page of pictures is of: every client, one client, or one project by its folder. */
export type Place = { client: string; project: string };

/** The app's own pages. */
export type Page = 'settings' | 'news';

type Shown = {
  known: readonly Known[];
  shelves: readonly Shelf[];
  chats: readonly Chat[];
  /** The open chat, or none while a page of pictures is open. */
  current: string | null;
  client: string;
  /** The app's page that is open. */
  page: Page | null;
  onPage: (page: Page) => void;
  onChat: (chat: Chat) => void;
  onFind: () => void;
  onNew: () => void;
};

/** A client's latest work, small, so the menu shows whose list each one is before the name is read. */
function Mark({ known, shelves, chats, client }: Pick<Shown, 'known' | 'shelves' | 'chats' | 'client'>) {
  const last = [...ofClient(chats, known, client)].sort((a, b) => b.at - a.at);
  const shown =
    client === ALL
      ? undefined
      : last.map((c) => prototypeOf(shelves, c.folder, c.about)).find((p) => p?.face);
  return (
    <span className="client__mark">
      <Face of={shown} none={<Grid />} />
    </span>
  );
}

const SettingsButton = ({ page, onPage }: Pick<Shown, 'page' | 'onPage'>) => (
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
);

/** The client the list is narrowed to. Picking one goes on where the person left it. */
function Switch({
  known,
  shelves,
  chats,
  client,
  clients,
  onClient,
  onFolder,
}: Pick<Shown, 'known' | 'shelves' | 'chats' | 'client'> & {
  clients: Client[];
  onClient: (id: string) => void;
  onFolder: () => void;
}) {
  const act = ({ id, name }: Client): Act => {
    const count = id === ALL ? 0 : ofClient(chats, known, id).filter((c) => c.state === 'waiting').length;
    return {
      label: name,
      mark: <Mark known={known} shelves={shelves} chats={chats} client={id} />,
      on: client === id,
      note: count > 0 ? `${count} ${count === 1 ? 'needs' : 'need'} you` : undefined,
      does: () => onClient(id),
    };
  };
  const all = { id: ALL, name: clients.length > 0 ? 'All clients' : 'All projects' };
  return (
    <Menu
      label="Client"
      align="start"
      select
      className="client"
      groups={[
        { acts: [act(all)] },
        ...(clients.length > 0 ? [{ name: 'Clients', acts: clients.map(act) }] : []),
        { acts: [{ label: 'Open a folder…', does: onFolder }] },
      ]}
    >
      <span className="client__name">
        <span className="sr-only">Client: </span>
        {(clients.find((c) => c.id === client) ?? all).name}
      </span>
      <Chevron />
    </Menu>
  );
}

/** A small picture of the work: the eye knows the client before it reads the name. */
const Thumb = ({ shelves, chat }: { shelves: readonly Shelf[]; chat: Chat }) => (
  <span className="thumb">
    <Face of={prototypeOf(shelves, chat.folder, chat.about)} none={<Folder />} />
  </span>
);

/** With more projects than this, the list lets the person fold them away. */
const FEW = 2;

export const List = memo(function List({
  place,
  folded,
  onFold,
  onClient,
  onPlace,
  onFolder,
  ...shown
}: Shown & {
  place: Place | null;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onClient: (id: string) => void;
  onPlace: (to: Place) => void;
  onFolder: () => void;
}) {
  const { known, shelves, chats, current, client, page, onPage, onChat, onFind, onNew } = shown;
  const clients = clientsOf(known, chats);
  const projects = projectsOf(known, chats, client);
  const folds = projects.length > FEW;
  const labelOf = (folder: string) => known.find((k) => k.folder === folder)?.label;
  return (
    <nav className="side" aria-label="Chats">
      {/* Beside the Mac's own buttons, so the list starts one row down and not three. */}
      <div className="side__acts" data-tauri-drag-region>
        <button
          type="button"
          className="icon-button"
          onClick={onNew}
          disabled={known.length === 0}
          aria-label="New chat"
          data-tip="New chat"
          data-tip-align="end"
        >
          <NewChat />
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={onFind}
          aria-label="Search"
          aria-keyshortcuts="Meta+K"
          data-tip="Search (⌘K)"
          data-tip-align="end"
        >
          <Search />
        </button>
      </div>
      <Switch
        known={known}
        shelves={shelves}
        chats={chats}
        client={client}
        clients={clients}
        onClient={onClient}
        onFolder={onFolder}
      />
      <div className="side__scroll">
        {projects.length > 0 && (
          <section>
            <h2>
              {folds ? (
                <button
                  type="button"
                  className="fold"
                  aria-expanded={!folded}
                  onClick={() => onFold(!folded)}
                >
                  Projects
                  <Chevron />
                  {folded && <span className="fold__count">{projects.length}</span>}
                </button>
              ) : (
                'Projects'
              )}
            </h2>
            {(folds && folded ? [] : projects).map((p) => (
              <button
                key={p.folder}
                type="button"
                className="side__row"
                aria-current={place?.project === p.folder ? 'page' : undefined}
                onClick={() => onPlace({ client: clients.length > 0 ? clientId(p) : ALL, project: p.folder })}
              >
                <Folder />
                <span>{p.label}</span>
                {client === ALL && p.client && <span className="side__note">{p.client}</span>}
              </button>
            ))}
          </section>
        )}
        {grouped(ofClient(chats, known, client)).map((group) => (
          <section key={group.name}>
            <h2>{group.name}</h2>
            {group.chats.map((c) => (
              <button
                key={c.id}
                type="button"
                className="row"
                aria-current={c.id === current ? 'page' : undefined}
                onClick={() => onChat(c)}
              >
                <Thumb shelves={shelves} chat={c} />
                <span className="row__title">{c.title}</span>
                <span className="row__note">
                  {client === ALL
                    ? placeOf(known, c.folder)
                    : [labelOf(c.folder), prototypeOf(shelves, c.folder, c.about)?.title]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
                <span className="row__when">
                  {/* The heading over it says that a chat needs the person. */}
                  {(c.state === 'working' || c.state === 'done') && <Stands state={c.state} />}
                  {c.state !== 'done' && ago(c.at)}
                </span>
              </button>
            ))}
          </section>
        ))}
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
        <SettingsButton page={page} onPage={onPage} />
      </div>
    </nav>
  );
});

/** What is left of the list once it is folded: its buttons, and the chats as their pictures. */
export function ListStrip(shown: Shown) {
  const { known, shelves, chats, current, client, page, onPage, onChat, onFind, onNew } = shown;
  const sorted = [...ofClient(chats, known, client)].sort((a, b) =>
    a.state === 'waiting' || b.state === 'waiting' ? byNeed(a, b) : b.at - a.at,
  );
  return (
    <nav className="strip" aria-label="Chats" data-tauri-drag-region>
      <button
        type="button"
        className="icon-button"
        onClick={onNew}
        disabled={known.length === 0}
        aria-label="New chat"
      >
        <NewChat />
      </button>
      <button type="button" className="icon-button" onClick={onFind} aria-label="Search">
        <Search />
      </button>
      <div className="strip__chats">
        {sorted.map((c) => (
          <button
            key={c.id}
            type="button"
            className="strip__chat"
            aria-label={`${c.title}, ${placeOf(known, c.folder)}`}
            aria-current={c.id === current ? 'page' : undefined}
            onClick={() => onChat(c)}
          >
            <Thumb shelves={shelves} chat={c} />
            {c.state !== 'quiet' && <i data-state={c.state} />}
          </button>
        ))}
      </div>
      <SettingsButton page={page} onPage={onPage} />
    </nav>
  );
}
