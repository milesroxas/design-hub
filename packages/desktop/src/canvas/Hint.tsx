// Said the first time a person opens the canvas in a project: what they change here changes the
// prototype, and how to try something without that.

import { useState } from 'react';

const KEY = 'design-hub:canvas-hint';

/** The folders of the projects whose canvas said it already. */
function seen(): string[] {
  try {
    const had = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(had) ? had : [];
  } catch {
    return [];
  }
}

export function Hint({ folder, onDuplicate }: { folder: string; onDuplicate: () => void }) {
  const [shown, setShown] = useState(() => !seen().includes(folder));
  if (!shown) return null;
  const close = () => {
    setShown(false);
    try {
      localStorage.setItem(KEY, JSON.stringify([...seen(), folder]));
    } catch {
      // Not kept: it is said again the next time.
    }
  };
  return (
    <div className="canvas__notice canvas__hint" role="status">
      <p>
        <strong>Want to try an idea?</strong> Duplicate the page to make a concept, a copy you can change
        freely. Your original won’t change unless you replace it.
      </p>
      <button
        type="button"
        className="button button--primary"
        onClick={() => {
          close();
          onDuplicate();
        }}
      >
        Duplicate
      </button>
      <button type="button" className="button" onClick={close}>
        Got it
      </button>
    </div>
  );
}
