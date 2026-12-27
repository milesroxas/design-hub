// A question before something that takes more than an undo: one dialog, with
// the one answer that goes ahead. It stays open with the reason when that fails.
import { Button } from '@kit/ui';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import type { DeckDone } from '../../../core/desktop';

type Props = {
  title: string;
  words?: ReactNode;
  /** Something to fill in: its words are what `onYes` gets. */
  field?: { label: string; value: string };
  yes: string;
  danger?: boolean;
  onYes: (value: string) => Promise<DeckDone>;
  onClose: () => void;
  children?: ReactNode;
};

export function Ask({ title, words, field, yes, danger, onYes, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [value, setValue] = useState(field?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useLayoutEffect(() => dialog.current?.showModal(), []);
  const go = async () => {
    setBusy(true);
    setFailed(null);
    const done = await onYes(value);
    setBusy(false);
    if (done.ok) onClose();
    else setFailed([done.error, done.fix].filter(Boolean).join(' '));
  };
  return (
    <dialog ref={dialog} className="ed-ask sys" aria-labelledby={id} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <h2 id={id}>{title}</h2>
        {words ? <p>{words}</p> : null}
        {field ? (
          <label className="ed-field">
            {field.label}
            <input
              className="input"
              value={value}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
        ) : null}
        {children}
        {failed ? (
          <p className="ed-failed" role="alert">
            {failed}
          </p>
        ) : null}
        <div className="ed-ask-foot">
          <Button label="Cancel" onClick={() => dialog.current?.close()} />
          <Button type="submit" kind={danger ? 'secondary-error' : 'primary'} label={yes} disabled={busy} />
        </div>
      </form>
    </dialog>
  );
}
