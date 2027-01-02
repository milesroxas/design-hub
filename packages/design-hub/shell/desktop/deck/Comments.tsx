// The comments on this deck, on the slide being edited: the same pins, bar and
// cards as on any prototype's page (shell/review). In a project linked to a
// studio they are the studio's, so a client's are here too; otherwise this
// Mac's own. Only the button is the editor's, in its bar.
import { Button } from '@kit/ui';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { findPart } from '../../../core/deck-edit';
import type { Comment } from '../../../core/review/model';
import { type Carry, setCarry } from '../../review/carry';
import { type LaunchProps, Review } from '../../review/Review';
import { askApp } from './app';
import type { Editor } from './useEditor';

const carry: Carry = (prototype, request) => askApp({ do: 'review', prototype, request });
/** Takes the comments to the studio, through the app; this Mac's own are its dev server's to keep. */
export const fromStudio = (studio: boolean) => setCarry(studio ? carry : null);

/** The part and the slide a comment was pinned to: its own id is the last in its path. */
function whereOf({ deck }: Editor, { anchor }: Comment) {
  const part = anchor?.target?.match(/#s-([a-z0-9-]+)(?!.*#s-)/)?.[1];
  const found = part ? findPart(deck, part) : null;
  const slide = found?.slide ?? deck.slides.find(({ id }) => anchor?.url.endsWith(`#/${id}`));
  return [
    `the presentation \`${anchor?.prototype}\``,
    slide && `slide \`${slide.id}\``,
    found && `element \`${found.part.id}\``,
  ]
    .filter(Boolean)
    .join(', ');
}

const askClaude = (editor: Editor, root: Comment) =>
  askApp({
    do: 'say',
    text: `Work on this comment on ${whereOf(editor, root)}, from ${root.author.name}: “${root.body}” (comment id \`${root.id}\`). Tell me when it is done, and leave resolving it to me.`,
  });

type LaunchIn = LaunchProps & { slot: HTMLElement; onMode: (commenting: boolean) => void };

function Launch({ slot, commenting, openCount, onToggle, onMode }: LaunchIn) {
  useEffect(() => onMode(commenting), [commenting, onMode]);
  return createPortal(
    <Button
      kind="tertiary"
      size="sm"
      // The card of a comment with no pin sits by it, as by the round button elsewhere.
      className="rv-launch-own"
      icon="message-text-square-01"
      iconSize={16}
      label={openCount ? String(openCount) : undefined}
      aria-label={openCount ? `Comments, ${openCount} open` : 'Comments'}
      title="Comments"
      aria-pressed={commenting}
      onClick={onToggle}
    />,
    slot,
  );
}

type CommentsProps = {
  editor: Editor;
  feature: string;
  /** Where its button goes, once the bar is drawn. */
  slot: HTMLElement | null;
  onMode: (commenting: boolean) => void;
};

export const Comments = ({ editor, feature, slot, onMode }: CommentsProps) =>
  slot && (
    <Review
      prototype={editor.prototype}
      feature={feature}
      states={[]}
      launch={(props) => <Launch {...props} slot={slot} onMode={onMode} />}
      onAsk={(root) => void askClaude(editor, root)}
    />
  );
