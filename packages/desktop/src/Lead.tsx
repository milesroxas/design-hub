// The window's own buttons, beside the Mac's: the project list, a new chat and search. They stand in one
// place whether the list shows or not, in the list's first line while it is open and in a row over every
// panel once it is not.

import { useRefocus } from './focus.ts';
import { NewChat, Search, Side } from './icons.tsx';
import { setOpen } from './panels.tsx';

export function Lead({
  list,
  held,
  needs,
  onNew,
  onFind,
}: {
  list: boolean;
  /** The list is closed to make room, and cannot open now. */
  held: boolean;
  /** A chat the person does not look at waits on them. */
  needs: boolean;
  /** Nothing without a project. */
  onNew: (() => void) | undefined;
  onFind: () => void;
}) {
  useRefocus(list, 'list');
  const does = `${list ? 'Hide' : 'Show'} the project list`;
  const mark = needs && !list;
  return (
    <div className="lead" role="toolbar" aria-label="Window">
      <button
        type="button"
        className="icon-button"
        data-focus="list"
        onClick={() => setOpen('list', !list)}
        disabled={held}
        aria-label={mark ? `${does}. A chat needs you` : does}
        aria-expanded={list}
        aria-keyshortcuts="Meta+B"
        data-tip={held ? 'Close the properties to show the project list' : `${does} (⌘B)`}
        data-tip-align="start"
      >
        <Side list={list} />
        {mark && <i className="needs" />}
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={onNew}
        disabled={!onNew}
        aria-label="New chat"
        data-tip="New chat"
        data-tip-align="start"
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
        data-tip-align="start"
      >
        <Search />
      </button>
    </div>
  );
}
