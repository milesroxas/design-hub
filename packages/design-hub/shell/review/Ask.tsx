import { Button } from '@kit/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { trapTab } from '../../kit/ui/layer';
import { signedOut } from './client';
import { type Ask, askFailure, askKey, askWords } from './view';
import './ask.css';

/**
 * A question a person's row asks before it acts, as a dialog over the page:
 * the kit's dialog, drawn here rather than through its OverlayHost. A client
 * host's prototype may mount that host itself on the same @kit/ui, which
 * would draw the question twice, under the review layer and in the
 * prototype's colors; this one portals with the layer's own class (`scope`)
 * and sits above it.
 *
 * Cancel takes focus, never the destructive answer. Escape, a press outside
 * and Cancel close it, except while the answer is on its way: then the answer
 * shows busy and ignores a second press, Cancel is off, and nothing closes it.
 * The keys are heard on the window, before anything behind, so they work
 * wherever focus is (a click on the text drops it to the page). A press
 * outside closes on its click, so on touch the tap never lands on what is
 * under the scrim. A failure is said after the buttons, on the side away
 * from where the dialog is pinned, so the buttons never move, and the
 * question can be answered again.
 */
export function AskDialog<T>({
  ask,
  scope,
  run,
  onDone,
  onClose,
}: {
  ask: Ask;
  /** The class that gives the dialog the surface's tokens: the review layer's, or none on the studio hub. */
  scope?: string;
  run: () => Promise<T>;
  onDone: (value: T) => void;
  onClose: () => void;
}) {
  const words = askWords(ask);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const title = useId();
  // The listener reads these through refs, so it is added once, on open.
  const live = useRef({ busy, onClose });
  live.current = { busy, onClose };
  const close = () => {
    if (!live.current.busy) live.current.onClose();
  };

  useEffect(() => {
    keep.current?.focus();
    document.body.classList.add('has-overlay');
    const root = dialog.current;
    const onKey = (e: KeyboardEvent) => {
      const action = askKey(e.key, Boolean(root?.contains(e.target as Node)));
      if (action === 'pass') return;
      e.stopPropagation();
      if (action === 'close') {
        e.preventDefault();
        if (!live.current.busy) live.current.onClose();
      } else if (action === 'trap' && root) trapTab(e, root);
    };
    // A key on its own controls goes no further than the dialog: J, K or / never reach the page behind.
    const hold = (e: KeyboardEvent) => e.stopPropagation();
    // A press outside closes on its click, and only when it began outside too.
    const back = scrim.current;
    let pressed = false;
    const down = (e: Event) => {
      pressed = e.target === back;
    };
    const up = (e: Event) => {
      if (pressed && e.target === back && !live.current.busy) live.current.onClose();
      pressed = false;
    };
    addEventListener('keydown', onKey, true);
    root?.addEventListener('keydown', hold);
    back?.addEventListener('pointerdown', down);
    back?.addEventListener('click', up);
    return () => {
      removeEventListener('keydown', onKey, true);
      root?.removeEventListener('keydown', hold);
      back?.removeEventListener('pointerdown', down);
      back?.removeEventListener('click', up);
      document.body.classList.remove('has-overlay');
    };
  }, []);

  const yes = () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    run().then(onDone, (error: { status?: number; message?: string }) => {
      setBusy(false);
      if (signedOut(error)) onClose();
      else setFailure(askFailure(error, words.fallback));
    });
  };
  return createPortal(
    <div
      className={scope ? `overlay is-open rv-ask ${scope}` : 'overlay is-open rv-ask'}
      ref={scrim}
      role="presentation"
    >
      <div
        ref={dialog}
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={title}
        aria-describedby={`${title}-body`}
      >
        <div className="dialog-body">
          <h2 id={title} className="dialog-title">
            {words.title}
          </h2>
          {typeof words.body === 'string' ? (
            <p id={`${title}-body`} className="dialog-text">
              {words.body}
            </p>
          ) : (
            <ul id={`${title}-body`} className="dialog-text rv-ask-list">
              {words.body.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="dialog-actions">
          <Button ref={keep} kind="secondary" label={words.dismiss} disabled={busy} onClick={close} />
          <Button kind="primary-error" label={words.confirm} busy={busy} onClick={yes} />
        </div>
        {failure ? (
          <p className="rv-ask-failure" role="alert">
            {failure}
          </p>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
