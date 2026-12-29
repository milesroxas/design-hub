// A page of the project in a frame, and the cover over it until it is whole: its last picture out of
// focus, that it is loading, and a way on when it does not come. Nothing of a page shows half drawn.

import { type CSSProperties, useEffect, useState } from 'react';
import type { Framed } from './api.ts';
import { Face } from './Marks.tsx';
import { type Arrival, useArrival } from './useArrival.ts';
import type { Bridge } from './useBridge.ts';

/** A wait this soon after another is the same one to the person: a project that starts, then its page. */
const SAME_MS = 500;
/** One pass of the bar, as `.wait__bar` has it. */
const PASS_MS = 1400;
let waits = 0;
let waited = Number.NEGATIVE_INFINITY;

/** That something loads. It shows after a moment, so what is quick never flashes it. */
export function Wait({ children }: { children: string }) {
  const [began] = useState(() => performance.now());
  const [goesOn] = useState(() => waits > 0 || began - waited < SAME_MS);
  useEffect(() => {
    waits += 1;
    return () => {
      waits -= 1;
      waited = performance.now();
    };
  }, []);
  return (
    <div className="wait" role="status" data-on={goesOn || undefined}>
      <p>{children}</p>
      {/* In step with the one before it. */}
      <div className="wait__bar" style={{ '--at': `${-(began % PASS_MS)}ms` } as CSSProperties} />
    </div>
  );
}

/** Over a page that is not there yet, and gone with a fade once it is. */
export function Cover({
  arrival,
  title,
  onReload,
  of,
}: {
  arrival: Arrival;
  title: string;
  onReload: () => void;
  of?: Framed;
}) {
  return (
    <div className="cover" data-gone={arrival === 'here' || undefined}>
      <Face of={of} className="cover__face" />
      {arrival === 'coming' && <Wait>{`Loading ${title}`}</Wait>}
      {arrival === 'late' && (
        <div className="stage__silent" role="alert">
          <h2>{title} is not loading</h2>
          <p>It is taking longer than it should. It shows here if it still comes, or you can reload it.</p>
          <button type="button" className="button" onClick={onReload}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

type Props = {
  bridge: Bridge;
  id: string;
  /** Names the load: another one is a new frame. */
  load: string;
  src: string;
  title: string;
  hidden: boolean;
  onReload: () => void;
  /** The prototype whose last picture stands in. */
  of?: Framed;
  attach?: (frame: HTMLIFrameElement | null) => void;
};

export function PageFrame({ bridge, id, load, src, title, hidden, onReload, of, attach }: Props) {
  const arrival = useArrival(bridge, id, load);
  return (
    <div className="stage__page" data-hidden={hidden || undefined}>
      <iframe
        key={load}
        ref={attach ?? bridge.attach(id)}
        className="stage__frame"
        src={src}
        title={title}
        // What is covered takes no key.
        inert={arrival !== 'here'}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
      <Cover key={`cover ${load}`} arrival={arrival} title={title} onReload={onReload} of={of} />
    </div>
  );
}
