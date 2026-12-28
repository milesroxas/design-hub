// The prototypes of a client or a project as pictures, under the names one step down.

import type { ReactNode } from 'react';
import type { Framed, Known, Shelf } from './api.ts';
import { Chevron, Folder, More } from './icons.tsx';
import type { Place } from './List.tsx';
import {
  ALL,
  ago,
  byFeature,
  byNeed,
  type Chat,
  clientId,
  clientsOf,
  newest,
  ofClient,
  prototypesOf,
} from './library.ts';
import { Face, Stands } from './Marks.tsx';
import { type Act, Menu } from './Menu.tsx';

type Props = {
  place: Place;
  known: readonly Known[];
  shelves: readonly Shelf[];
  chats: readonly Chat[];
  /** The button that hides the list, or shows it. */
  fold: ReactNode;
  /** Why the last thing asked was not done. */
  failed: string | null;
  onPlace: (to: Place) => void;
  onNew: () => void;
  onPrototype: (folder: string, slug: string) => void;
  /** What else can be done with the project. */
  acts: Act[];
};

function Card({ proto, chats, onOpen }: { proto: Framed; chats: readonly Chat[]; onOpen: () => void }) {
  const [one] = chats.filter((c) => c.about === proto.slug).sort(byNeed);
  return (
    <button type="button" className="card" onClick={onOpen}>
      <span className="card__face">
        <Face of={proto} none={<Folder />} />
      </span>
      <span className="card__title">{proto.title || proto.slug}</span>
      <span className="card__when">{one && ago(one.at)}</span>
      <span className="card__line">
        <span>{one?.title ?? 'No chat yet'}</span>
        {one && <Stands state={one.state} />}
      </span>
    </button>
  );
}

type Part = { id: string; name: string; at: number; to: Place | null; from: [Known, Framed[]][] };

/** What the page is of, in parts: a project's milestones, a client's projects, or every client. */
function partsOf({ place, known, shelves, chats }: Props): Part[] {
  const of = (k: Known): [Known, Framed[]] => [k, prototypesOf(shelves, k.folder)];
  const project = known.find((k) => k.folder === place.project);
  if (project) {
    const groups = byFeature(prototypesOf(shelves, project.folder));
    return groups.map(({ name, prototypes }) => ({
      id: name,
      name: groups.length > 1 ? name : '',
      at: 0,
      to: null,
      from: [[project, prototypes]],
    }));
  }
  const clients = clientsOf(known, chats);
  const parts =
    place.client === ALL && clients.length > 0
      ? clients.map((c) => ({
          id: c.id,
          name: c.name,
          at: newest(ofClient(chats, known, c.id)),
          to: { client: c.id, project: '' },
          from: known.filter((k) => clientId(k) === c.id).map(of),
        }))
      : known
          .filter((k) => place.client === ALL || clientId(k) === place.client)
          .map((k) => ({
            id: k.folder,
            name: k.label,
            at: newest(chats.filter((c) => c.folder === k.folder)),
            to: { client: place.client, project: k.folder },
            from: [of(k)],
          }));
  return parts.sort((a, b) => b.at - a.at);
}

export function Pictures(props: Props) {
  const { place, known, chats, fold, failed, onPlace, onNew, onPrototype, acts } = props;
  const project = known.find((k) => k.folder === place.project);
  const clients = clientsOf(known, chats);
  const client = clients.find((c) => c.id === place.client);
  const parts = partsOf(props);
  const none = parts.every((part) => part.from.every(([, prototypes]) => prototypes.length === 0));
  return (
    <section className="panel" aria-label="Prototypes">
      <header className="bar bar--first" data-tauri-drag-region>
        {fold}
        <h1 className="bar__title crumbs" data-tauri-drag-region>
          {client && project ? (
            <>
              <button type="button" onClick={() => onPlace({ client: client.id, project: '' })}>
                {client.name}
              </button>
              <span aria-hidden="true">/</span>
              {project.label}
            </>
          ) : (
            (project?.label ?? client?.name ?? (clients.length > 0 ? 'All clients' : 'All projects'))
          )}
        </h1>
        {project && acts.length > 0 && <Menu label="More" icon={<More />} groups={[{ acts }]} />}
        <button type="button" className="button" onClick={onNew}>
          New chat
        </button>
      </header>
      {failed && (
        <p className="chat__failed pictures__said" role="alert">
          {failed}
        </p>
      )}
      <div className="pictures" key={`${place.client}/${place.project}`}>
        <div className="pictures__in">
          {none && (
            <p className="pictures__none">No prototypes yet. Ask Claude for one, and it shows here.</p>
          )}
          {parts.map(
            (part) =>
              (part.to || part.from.some(([, prototypes]) => prototypes.length > 0)) &&
              !none && (
                <section key={part.id}>
                  {part.name && (
                    <h2>
                      {part.to ? (
                        <button type="button" onClick={() => part.to && onPlace(part.to)}>
                          {part.name}
                          <Chevron />
                        </button>
                      ) : (
                        part.name
                      )}
                    </h2>
                  )}
                  <div className="cards">
                    {part.from.flatMap(([k, prototypes]) => {
                      const mine = chats.filter((c) => c.folder === k.folder);
                      return prototypes.map((p) => (
                        <Card
                          key={`${k.folder}/${p.slug}`}
                          proto={p}
                          chats={mine}
                          onOpen={() => onPrototype(k.folder, p.slug)}
                        />
                      ));
                    })}
                  </div>
                </section>
              ),
          )}
        </div>
      </div>
    </section>
  );
}
