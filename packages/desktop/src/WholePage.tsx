// The whole page of an artboard, as a picture over the canvas: to look at and scroll, never to
// select in. The artboard under it stays the live page.

import { useEffect, useRef } from 'react';
import { Close } from './icons.tsx';
import type { Picture } from './usePicture.ts';

type Props = {
  picture: Picture;
  title: string;
  /** The page changed since it was taken. */
  old: boolean;
  onAgain: () => void;
  onClose: () => void;
};

const px = (n: number) => n.toLocaleString('en-US');

/** How the picture is not the page, when it is not. */
function apart(picture: Picture, old: boolean): string {
  if (picture.is !== 'here') return '';
  return [
    ...(picture.page ? [`The first ${px(picture.height)}px of ${px(picture.page)}px.`] : []),
    ...(picture.unkept ? ['Without the changes you had not kept.'] : []),
    ...(old ? ['The page changed since.'] : []),
  ].join(' ');
}

export function WholePage({ picture, title, old, onAgain, onClose }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;

  useEffect(() => {
    const before = document.activeElement;
    body.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      // One that something else took, as the composer does to stop a turn, is spent.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      closing.current();
    };
    addEventListener('keydown', key);
    return () => {
      removeEventListener('keydown', key);
      // The person may have gone on to another part of the window by themselves.
      if (document.activeElement !== document.body) return;
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const again = () => {
    // The button that was pressed goes.
    body.current?.focus({ preventScroll: true });
    onAgain();
  };
  const note = apart(picture, old);
  return (
    <section className="whole" aria-label={`Whole page of ${title}`} aria-busy={picture.is === 'coming'}>
      <header className="whole__head">
        <h2>Whole page</h2>
        {picture.is === 'here' && (
          <span className="whole__size">
            {picture.width} × {picture.height}
          </span>
        )}
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Close the picture"
          data-tip="Close (Esc)"
          data-tip-align="end"
        >
          <Close />
        </button>
      </header>
      {note && (
        <p className="whole__note">
          {note}{' '}
          {old && (
            <button type="button" className="link-button link-button--strong" onClick={again}>
              Take it again
            </button>
          )}
        </p>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls the picture */}
      <div ref={body} className="whole__body" tabIndex={0}>
        {picture.is === 'here' ? (
          <img
            src={picture.src}
            width={picture.width}
            height={picture.height}
            alt={`${title}, from its top to its end`}
          />
        ) : (
          <div className="whole__wait" role="status">
            {picture.is === 'coming' ? (
              <p>Taking a picture of the whole page…</p>
            ) : (
              <>
                <h3>The picture was not taken</h3>
                <p>{picture.why}</p>
                <button type="button" className="button button--small" onClick={again}>
                  Try again
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
