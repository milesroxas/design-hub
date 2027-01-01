// The chat panel: its name over where it is, what was said, what Claude asks, and the message box.

import { useCallback } from 'react';
import { type Claude, call, type Known, type Offers, type View } from './api.ts';
import { ClaudeGate } from './ClaudeGate.tsx';
import { Composer } from './Composer.tsx';
import { useRefocus } from './focus.ts';
import { Chevron, Close, More, Panel } from './icons.tsx';
import {
  allowedWhere,
  askOf,
  clientId,
  clientsOf,
  isStudio,
  LOOSE,
  placeOf,
  questionsOf,
  UNNAMED,
} from './library.ts';
import { type Act, type Group, Menu } from './Menu.tsx';
import { setOpen } from './panels.tsx';
import { Questions } from './Questions.tsx';
import { type Refusal, Refused } from './Refused.tsx';
import { Asks, Talk } from './Talk.tsx';
import type { Draft } from './useDrafts.ts';
import type { Picks } from './Work.tsx';

type Props = {
  /** Null until its project says which chat it is. */
  id: string | null;
  folder: string;
  view: View;
  /** It is still being read: what it holds is not known. */
  unread: boolean;
  known: readonly Known[];
  /** The name of the prototype it is about. */
  about: string | null;
  claude: Claude | null;
  offers: Offers | null;
  /** The work beside it: its name, whether it shows, and whether there is none to show. */
  work: { title: string; shown: boolean; none: boolean };
  picks: Picks | null;
  draft: Draft;
  elsewhere: boolean;
  failed: string | null;
  refused: Refusal | null;
  onClaude: () => Promise<unknown>;
  onDraft: (to: (had: Draft) => Partial<Draft>) => void;
  /** Do this to the chat once its project runs, and say why when it was not done. */
  run: (does: (chat: string) => Promise<unknown>) => void;
  onSend: (model: string | null, effort: string | null) => void;
  /** The other chats about the same work. */
  others: Act[];
  onPlace: () => void;
  onProject: (folder: string) => void;
  /** Start over in a chat of no project. */
  onLoose: () => void;
  onAbout: () => void;
  onShow: () => void;
  onAgain: () => void;
  onUpgrade: () => void;
};

/** The project of a new chat, under its client's name, or none. */
function ProjectMenu({
  known,
  folder,
  onProject,
  onLoose,
}: Pick<Props, 'known' | 'folder' | 'onProject' | 'onLoose'>) {
  const clients = clientsOf(known, []);
  const pick = (label: string, on: boolean, goes: () => void): Act => ({
    label,
    on,
    does: () => {
      goes();
      // The next thing is the message, so the cursor goes back to it.
      document.getElementById('ask')?.focus();
    },
  });
  const act = (k: Known) => pick(k.label, k.folder === folder, () => onProject(k.folder));
  const projects: Group[] =
    clients.length === 0
      ? [{ acts: known.map(act) }]
      : clients.map((c) => ({
          name: c.name,
          acts: known.filter((k) => clientId(k) === c.id).map(act),
        }));
  const groups = [{ acts: [pick(LOOSE, isStudio(folder), onLoose)] }, ...projects];
  return (
    <Menu label="Project" side="over" align="start" className="which" groups={groups}>
      <span>{placeOf(known, folder)}</span>
      <Chevron />
    </Menu>
  );
}

const hide = () => setOpen('chat', false);

function Head({ view, known, folder, about, work, others, onPlace, onAbout, onShow }: Props) {
  useRefocus(work.shown, 'beside');
  const place = placeOf(known, folder);
  const client = known.find((k) => k.folder === folder)?.client;
  const open = (
    <button type="button" onClick={onPlace} aria-label={`Open ${place}`}>
      {place}
    </button>
  );
  // A chat with nothing said in it has no name yet, so its project stands there. One of no client's has only
  // its folder's name, which says nothing under a title: the list and the menu have it.
  const named = view.title !== UNNAMED;
  const loose = named && !client && !work.none;
  return (
    <header className="bar" data-tauri-drag-region>
      <div className="named" data-tauri-drag-region>
        <h1 data-tauri-drag-region>{named ? view.title : work.none ? UNNAMED : open}</h1>
        {named && client && open}
      </div>
      {(about || work.shown || loose || others.length > 0) && (
        <Menu
          label="More"
          icon={<More />}
          groups={[
            {
              acts: [
                ...(loose ? [{ label: `Open ${place}`, does: onPlace }] : []),
                ...(about ? [{ label: `New chat about ${about}`, does: onAbout }] : []),
                ...(work.shown ? [{ label: 'Hide the chat', note: '⌘J', does: hide }] : []),
              ],
            },
            ...(others.length > 0 ? [{ name: 'Other chats', acts: others }] : []),
          ].filter((group) => group.acts.length > 0)}
        />
      )}
      {work.shown ? (
        <button
          type="button"
          className="icon-button"
          onClick={hide}
          aria-label="Hide the chat"
          aria-keyshortcuts="Meta+J"
          data-tip="Hide the chat (⌘J)"
          data-tip-align="end"
        >
          <Close />
        </button>
      ) : work.none ? null : (
        <button
          type="button"
          className="icon-button"
          data-focus="beside"
          onClick={onShow}
          aria-label={`Show ${work.title}`}
          data-tip={`Show ${work.title}`}
          data-tip-align="end"
        >
          <Panel />
        </button>
      )}
    </header>
  );
}

const isReady = (claude: Claude | null) => Boolean(claude?.installed && (claude.signed_in || claude.has_key));

export function Chat(props: Props) {
  const {
    id,
    folder,
    view,
    unread,
    known,
    about,
    claude,
    offers,
    work,
    picks,
    draft,
    elsewhere,
    failed,
    refused,
  } = props;
  const { onClaude, onDraft, run, onSend, onProject, onLoose, onAgain, onUpgrade } = props;
  const empty = view.items.length === 0 && !unread;
  const ask = view.running ? askOf(view.items) : null;
  // The same ones each time, so a long chat is not drawn again for every letter typed.
  const onRevert = useCallback((turn: number) => run((chat) => call('chat_revert', { chat, turn })), [run]);
  const onOpen = useCallback(
    (row: string, n: number, reveal: boolean) =>
      run((chat) => call('open_file', { chat, id: row, n, reveal })),
    [run],
  );
  const gate = claude && !isReady(claude);
  return (
    <section className="panel" aria-label="Chat">
      <Head {...props} />
      {gate ? (
        <div className="talk">
          <div className="talk__in">
            <ClaudeGate claude={claude} onCheck={onClaude} />
          </div>
        </div>
      ) : (
        <Talk
          id={id ?? folder}
          view={view}
          unread={unread}
          showCost={Boolean(claude?.has_key || (claude?.auth && claude.auth !== 'claude.ai'))}
          onRevert={onRevert}
          onOpen={onOpen}
          about={about}
          place={work.none ? null : placeOf(known, folder)}
        />
      )}
      <div className="foot">
        {refused && <Refused refused={refused} onAgain={onAgain} onUpgrade={onUpgrade} />}
        {failed && (
          <p className="chat__failed" role="alert">
            {failed}
          </p>
        )}
        {/* One thing to do at a time: Claude is asked for first, or the project. */}
        {ask &&
          !gate &&
          !refused &&
          (questionsOf(ask).length > 0 ? (
            <Questions
              key={ask.id}
              ask={ask}
              onAnswer={(answers) =>
                run((chat) =>
                  call('chat_answer', {
                    chat,
                    id: ask.id,
                    allow: answers !== null,
                    answers: answers ?? undefined,
                  }),
                )
              }
            />
          ) : (
            <Asks
              key={ask.id}
              ask={ask}
              where={allowedWhere(folder)}
              onAnswer={(one, allow, always) =>
                run((chat) => call('chat_answer', { chat, id: one, allow, always }))
              }
            />
          ))}
        <Composer
          id={id ?? folder}
          offers={offers}
          view={view}
          asked={ask !== null}
          disabled={!isReady(claude)}
          loose={work.none}
          elsewhere={elsewhere}
          draft={draft}
          onDraft={onDraft}
          selection={picks?.selection ?? null}
          onUnpick={(n) => picks?.unpick(n)}
          onPoint={(n) => picks?.point(n)}
          onSend={onSend}
          onStop={() => run((chat) => call('chat_stop', { chat }))}
          beside={
            empty &&
            !about && <ProjectMenu known={known} folder={folder} onProject={onProject} onLoose={onLoose} />
          }
        />
      </div>
    </section>
  );
}
