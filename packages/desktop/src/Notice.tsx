// One thing to know, over the window's corner, until it is closed.

import { Close } from './icons.tsx';

export function Notice({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="update" role="alert">
      <div className="update__row">
        <p className="update__says">{text}</p>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <Close />
        </button>
      </div>
    </div>
  );
}
