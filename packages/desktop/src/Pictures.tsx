// A client's projects, or every client's, as pictures of their prototypes; or one project's own page.

import type { Framed, Known, Shelf } from './api.ts';
import { Chevron, More } from './icons.tsx';
import type { Place } from './List.tsx';
import { ALL, type Chat, clientId, clientsOf, newest, ofClient, prototypesOf, shelfOf } from './library.ts';
import { type Group, Menu } from './Menu.tsx';
import { Card, Part, ProjectPage } from './ProjectPage.tsx';

type Props = {
  place: Place;
  known: readonly Known[];
  shelves: readonly Shelf[];
  chats: readonly Chat[];
  /** Why the last thing asked was not done. */
  failed: string | null;
  onPlace: (to: Place) => void;
  onNew: () => void;
  onPrototype: (folder: string, slug: string) => void;
  onGuide: (folder: string, guide: string, slug: string) => void;
  /** What else can be done with the project. */
  acts: Group[];
};

type Of = { id: string; name: string; at: number; to: Place; from: [Known, Framed[]][] };

/** A client's projects, or every client, the one with the newest chat first. */
function partsOf({ place, known, shelves, chats }: Props): Of[] {
  const of = (k: Known): [Known, Framed[]] => [k, prototypesOf(shelves, k.folder)];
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

function Section({ part: { name, to, from }, chats, onPlace, onPrototype }: { part: Of } & Props) {
  const cards = from.flatMap(([k, prototypes]) => {
    const mine = chats.filter((c) => c.folder === k.folder);
    return prototypes.map((p) => (
      <Card
        key={`${k.folder}/${p.slug}`}
        proto={p}
        chats={mine}
        onOpen={() => onPrototype(k.folder, p.slug)}
      />
    ));
  });
  return (
    <Part
      count={cards.length}
      head={
        <h2>
          <button type="button" onClick={() => onPlace(to)}>
            <span>{name}</span>
            <Chevron />
          </button>
        </h2>
      }
    >
      {cards.length > 0 ? cards : <p className="card__line">No prototypes yet</p>}
    </Part>
  );
}

export function Pictures(props: Props) {
  const { place, known, shelves, chats, failed, onPlace, onNew, onPrototype, onGuide, acts } = props;
  const project = known.find((k) => k.folder === place.project);
  const clients = clientsOf(known, chats);
  const client = clients.find((c) => c.id === place.client);
  const parts = partsOf(props);
  const none = parts.every((part) => part.from.every(([, prototypes]) => prototypes.length === 0));
  return (
    <section className="panel" aria-label="Prototypes">
      <header className="bar" data-tauri-drag-region>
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
        {project && acts.length > 0 && <Menu label="More" icon={<More />} groups={acts} />}
        <button type="button" className="button" onClick={onNew}>
          New chat
        </button>
      </header>
      {failed && (
        <p className="chat__failed pictures__said" role="alert">
          {failed}
        </p>
      )}
      {project ? (
        <ProjectPage
          key={project.folder}
          shelf={shelfOf(shelves, project.folder)}
          chats={chats}
          onPrototype={(slug) => onPrototype(project.folder, slug)}
          onGuide={(guide, slug) => onGuide(project.folder, guide, slug)}
        />
      ) : (
        <div className="pictures" key={place.client}>
          <div className="pictures__in">
            {none && (
              <p className="pictures__none">No prototypes yet. Ask Claude for one, and it shows here.</p>
            )}
            {!none && parts.map((part) => <Section key={part.id} part={part} {...props} />)}
          </div>
        </div>
      )}
    </section>
  );
}
