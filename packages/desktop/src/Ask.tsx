// A question before something is taken away: one dialog over the window, with the one answer that goes ahead.

import { useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

type Props = {
  title: string;
  words: string;
  yes: string;
  onYes: () => void;
  onClose: () => void;
};

export function Ask({ title, words, yes, onYes, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => dialog.current?.showModal(), []);
  return createPortal(
    // A key pressed here is the dialog's: the canvas behind it hears none.
    <dialog
      ref={dialog}
      className="ask"
      role="alertdialog"
      aria-labelledby={id}
      aria-describedby={`${id}-words`}
      onClose={onClose}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id={id}>{title}</h2>
      <p id={`${id}-words`}>{words}</p>
      <div className="ask__foot">
        <button type="button" className="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button button--danger" onClick={onYes}>
          {yes}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
